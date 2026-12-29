import { type ChildProcess, execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { type CanUseTool, forkSession, type Options, type PermissionResult, type PermissionUpdate, query, type Query, type SDKMessage, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import type {
  ChatAchado,
  ChatAlteracoes,
  ChatAparte,
  ChatCapacidades,
  ChatCommit,
  ChatCommitFeito,
  ChatEstado,
  ChatEvento,
  ChatFerramenta,
  ChatFila,
  ChatMensagem,
  ChatMudancas,
  ChatPergunta,
  ChatPrefs,
  ChatRegra,
  ChatResposta,
  ChatTarefa,
  ChatWs,
  OficinaRepo,
  Question,
  User,
} from '@studio/shared'
import { configDir, daPessoa, doAssistente, dosResultados, lerSessao, sessionPath, type Bloco, type Sessao } from './chat-historico.ts'
import { claudeEnv } from './connections.ts'
import { CONTAINERS } from './containers.ts'
import * as g from './git.ts'
import { HttpError } from './http-error.ts'
import { checkImages, imageBlocks } from './images.ts'
import * as oficina from './oficina.ts'
import * as temas from './terminal-sessions.ts'
import { claudeBin, terminalEnv, trustFolder } from './terminals.ts'

const exec = promisify(execFile)

// Oficina em modo chat: o mesmo Claude Code do terminal, com o processo vivo entre as mensagens.
// O histórico é o arquivo da sessão; aqui fica só o que está acontecendo.
type Aberta = { ask: ChatPergunta; responder: (r: PermissionResult) => void; input: Record<string, unknown>; sugestoes: PermissionUpdate[] }
type Viva = {
  q: Query
  cwd: string
  eventos: ChatEvento[]
  vistos: Set<string>
  parcial: string
  pensando: string
  // Ferramenta que o Claude ainda está escrevendo: o JSON chega aos pedaços.
  passo: { name: string; json: string } | null
  trabalhando: string | null
  resumindo: boolean
  perguntas: Map<string, Aberta>
  fila: ChatFila[]
  tarefas: ChatTarefa[]
  sugestao: string | null
  prefs: ChatPrefs
  contexto: number | null
  comando: ChildProcess | null
  // Fora dos abertos, mas com o processo ainda de pé para a próxima mensagem sair rápido.
  guardada: boolean
  enviar: (m: SDKUserMessage) => void
  fim: Promise<void>
  ocioso?: NodeJS.Timeout
}

const PARADA = 30 * 60_000
const ANEXOS = path.join(os.tmpdir(), 'studio-anexos')
const PADRAO: ChatPrefs = { modo: 'acceptEdits', modelo: null, esforco: null }
const EDITORAS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])

const vivas = new Map<string, Viva>()
const abrindo = new Map<string, Promise<Viva>>()
const ouvintes = new Map<string, Set<(m: ChatWs) => void>>()
// Telas fora do app do Mac com o tema à vista: só elas dispensam o aviso no celular.
const olhando = new Map<string, Set<object>>()
export function olhar(id: string, tela: object, sim: boolean) {
  const set = olhando.get(id) ?? new Set()
  if (sim) olhando.set(id, set.add(tela))
  else if (set.delete(tela) && !set.size) olhando.delete(id)
}
// Sobrevive ao processo parado: o tema segue nos abertos enquanto houver o que revisar.
const mudancas = new Map<string, ChatMudancas>()

const agora = () => new Date().toISOString()
const emitir = (id: string, m: ChatWs) => ouvintes.get(id)?.forEach((fn) => fn(m))

export const aberto = (id: string) => {
  const v = vivas.get(id)
  return (!!v && !v.guardada) || mudancas.has(id)
}
export const resumo = (id: string) => ({ trabalhando: vivas.get(id)?.trabalhando ?? null, mudancas: mudancas.get(id) ?? null })

function estadoDe(user: User, id: string): ChatEstado {
  const v = vivas.get(id)
  const ctx = v ? null : oficina.context(user, id)
  return {
    vivo: !!v,
    terminal: temas.emTerminal(id),
    trabalhando: v?.trabalhando ?? null,
    resumindo: v?.resumindo ?? false,
    perguntas: v ? [...v.perguntas.values()].map((p) => p.ask) : [],
    fila: v?.fila ?? [],
    prefs: v?.prefs ?? null,
    contexto: v?.contexto ?? (ctx && Math.min(100, Math.round((ctx.used / ctx.window) * 100))),
    mudancas: mudancas.get(id) ?? null,
    tarefas: v?.tarefas ?? [],
    sugestao: v?.sugestao ?? null,
  }
}

function lerHistorico(user: User, id: string): Sessao {
  const { sessionId, env } = temas.terminalContext(user, id)
  const file = sessionId && sessionPath(sessionId, env)
  return file ? lerSessao(file) : { eventos: [], titulo: null, antes: new Map() }
}

const eventosDe = (user: User, id: string) => vivas.get(id)?.eventos ?? lerHistorico(user, id).eventos

// Manda o fim da conversa; o começo vem quando a pessoa pedir.
const ULTIMAS = 8
export function assinar(user: User, id: string, fn: (m: ChatWs) => void) {
  const eventos = eventosDe(user, id)
  const daPessoa = eventos.flatMap((e, i) => (e.type === 'user' ? [i] : []))
  const corte = daPessoa.length > ULTIMAS ? daPessoa.at(-ULTIMAS)! : 0
  fn({ kind: 'historico', eventos: eventos.slice(corte), anteriores: Math.max(0, daPessoa.length - ULTIMAS) })
  fn({ kind: 'estado', estado: estadoDe(user, id) })
  fn(parcialDe(id))
  const set = ouvintes.get(id) ?? new Set()
  ouvintes.set(id, set.add(fn))
  if (!vivas.get(id)?.perguntas.size && !temas.emTerminal(id)) temas.responder(id)
  return () => {
    set.delete(fn)
    if (!set.size && ouvintes.get(id) === set) ouvintes.delete(id)
  }
}

export const historico = (user: User, id: string) => eventosDe(user, id)

function opcoes(cwd: string, env: Record<string, string>): Options {
  return {
    cwd,
    env,
    // O claude instalado, o mesmo do terminal: o que vem no SDK é mais antigo e não tem os modelos novos.
    pathToClaudeCodeExecutable: claudeBin(env),
    extraArgs: { chrome: null, 'replay-user-messages': null, 'thinking-display': 'summarized' },
  }
}

function filaDeEntrada() {
  const espera: SDKUserMessage[] = []
  let acordar = () => {}
  return {
    por(m: SDKUserMessage) {
      espera.push(m)
      acordar()
    },
    async *[Symbol.asyncIterator]() {
      for (;;) {
        while (espera.length) yield espera.shift()!
        await new Promise<void>((r) => (acordar = r))
      }
    },
  }
}

async function abrir(user: User, id: string, prefs: ChatPrefs): Promise<Viva> {
  const viva = vivas.get(id)
  if (viva) return viva
  const ja = abrindo.get(id)
  if (ja) return ja
  const p = iniciar(user, id, prefs).finally(() => abrindo.delete(id))
  abrindo.set(id, p)
  return p
}

async function iniciar(user: User, id: string, prefs: ChatPrefs): Promise<Viva> {
  if (CONTAINERS) throw new HttpError(409, 'A Oficina ainda não roda no modo com containers')
  if (temas.emTerminal(id)) throw new HttpError(409, 'Este tema está aberto no terminal')
  const { cwd, env: login, sessionId, retomar, instrucoes } = await temas.prepararSessao(user, id)
  const env = terminalEnv(login)
  trustFolder(cwd, env)
  const eventos = retomar ? lerHistorico(user, id).eventos : []
  const entrada = filaDeEntrada()
  fs.mkdirSync(ANEXOS, { recursive: true })

  const v = { cwd, eventos, vistos: new Set(eventos.map((e) => e.id)), parcial: '', pensando: '', passo: null, trabalhando: null, resumindo: false, perguntas: new Map(), fila: [], tarefas: [], sugestao: null, prefs, contexto: null, comando: null, guardada: false, enviar: entrada.por } as unknown as Viva
  v.q = query({
    prompt: entrada,
    options: {
      ...opcoes(cwd, env),
      ...(retomar ? { resume: sessionId } : { sessionId }),
      additionalDirectories: [ANEXOS],
      permissionMode: prefs.modo,
      ...(prefs.modelo && { model: prefs.modelo }),
      ...(prefs.esforco && { effort: prefs.esforco as Options['effort'] }),
      includePartialMessages: true,
      promptSuggestions: lerJson(path.join(configDir(env), 'settings.json')).promptSuggestionEnabled !== false,
      enableFileCheckpointing: true,
      systemPrompt: { type: 'preset', preset: 'claude_code', ...(instrucoes && { append: instrucoes }) },
      canUseTool: (tool, input, o) => perguntar(user, id, v, tool, input, o),
    },
  })
  vivas.set(id, v)
  temas.reabrir(id)
  let sessao = sessionId
  v.fim = (async () => {
    let erro: string | null = null
    try {
      for await (const m of v.q) {
        // /clear troca a sessão por dentro.
        if (m.type === 'system' && m.subtype === 'init' && m.session_id !== sessao) temas.gravarSessao(id, (sessao = m.session_id))
        tratar(user, id, v, m)
      }
    } catch (e) {
      erro = e instanceof Error ? e.message : String(e)
    }
    clearTimeout(v.ocioso)
    if (v.comando) matar(v.comando)
    if (vivas.get(id) !== v) return
    if (erro) registrar(id, v, { id: randomUUID(), at: agora(), type: 'aviso', text: `O Claude parou: ${erro}`, error: true })
    vivas.delete(id)
    emitir(id, parcialDe(id))
    emitir(id, { kind: 'estado', estado: estadoDe(user, id) })
  })()
  return v
}

function registrar(id: string, v: Viva, ...eventos: ChatEvento[]) {
  for (const evento of eventos) {
    if (v.vistos.has(evento.id)) continue
    v.vistos.add(evento.id)
    v.eventos.push(evento)
    emitir(id, { kind: 'evento', evento })
  }
}

const mudou = (user: User, id: string) => emitir(id, { kind: 'estado', estado: estadoDe(user, id) })

function descansar(id: string, v: Viva) {
  clearTimeout(v.ocioso)
  v.ocioso = setTimeout(() => {
    if (v.tarefas.length) descansar(id, v)
    else if (!v.trabalhando && !v.perguntas.size) void encerrar(id, true)
  }, PARADA)
  v.ocioso.unref()
}

const CAMPOS = /"(command|description|file_path|notebook_path|pattern|path|url|query|skill)"\s*:\s*"((?:[^"\\]|\\.)*)/g
function parcialDe(id: string): ChatWs {
  const v = vivas.get(id)
  if (!v) return { kind: 'parcial', text: '', pensando: '', passo: null }
  const input: Record<string, string> = {}
  for (const [, k, valor] of v.passo?.json.matchAll(CAMPOS) ?? []) {
    try {
      input[k] ??= JSON.parse(`"${valor}"`).slice(0, 300)
    } catch {
      // Cortado no meio de um \u: o próximo pedaço completa.
    }
  }
  const passo = v.passo && { name: v.passo.name, input, linhas: v.passo.json.split('\\n').length }
  return { kind: 'parcial', text: v.parcial, pensando: v.pensando, passo }
}

let atraso: NodeJS.Timeout | null = null
const comParcial = new Set<string>()
function mandarParcial(id: string) {
  comParcial.add(id)
  atraso ??= setTimeout(() => {
    atraso = null
    for (const x of comParcial) emitir(x, parcialDe(x))
    comParcial.clear()
  }, 60)
}

function tratar(user: User, id: string, v: Viva, m: SDKMessage) {
  // O que acontece dentro de um subagente aparece só como o passo que o chamou.
  if ('parent_tool_use_id' in m && m.parent_tool_use_id) return
  if (m.type === 'stream_event') {
    const e = m.event
    if (e.type === 'message_start') {
      // Tarefa em segundo plano que termina faz o Claude voltar a falar sem mensagem da pessoa.
      const mudaram = !v.trabalhando || v.sugestao
      v.trabalhando ??= agora()
      v.sugestao = null
      return void (mudaram && mudou(user, id))
    }
    if (e.type === 'content_block_start') {
      v.parcial = v.pensando = ''
      v.passo = e.content_block.type === 'tool_use' ? { name: e.content_block.name, json: '' } : null
    } else if (e.type === 'content_block_delta') {
      if (e.delta.type === 'text_delta') v.parcial += e.delta.text
      else if (e.delta.type === 'thinking_delta') v.pensando += e.delta.thinking
      else if (e.delta.type === 'input_json_delta' && v.passo) v.passo.json += e.delta.partial_json
      else return
    } else return
    mandarParcial(id)
    return
  }
  if (m.type === 'assistant') {
    registrar(id, v, ...doAssistente(m.uuid, agora(), m.message.content))
    if (m.message.content.some((b) => b.type === 'text')) v.parcial = ''
    v.pensando = ''
    v.passo = null
    mandarParcial(id)
    return
  }
  if (m.type === 'prompt_suggestion') {
    if (v.trabalhando) return
    v.sugestao = m.suggestion
    return mudou(user, id)
  }
  if (m.type === 'user') {
    const conteudo = m.message.content
    if ('isReplay' in m && m.isReplay) {
      // A mensagem saiu da fila e o Claude começou a tratar.
      const i = v.fila.findIndex((f) => f.id === m.uuid)
      if (i < 0) return
      const [f] = v.fila.splice(i, 1)
      registrar(id, v, { id: f.id, at: agora(), type: 'user', text: f.text, ...(f.images.length && { images: f.images }) })
      return mudou(user, id)
    }
    const resultados = dosResultados(m.uuid ?? randomUUID(), agora(), conteudo, m.tool_use_result)
    if (resultados.length) registrar(id, v, ...resultados)
    else if (JSON.stringify(conteudo).includes('[Request interrupted')) registrar(id, v, ...daPessoa(m.uuid ?? randomUUID(), agora(), conteudo))
    return
  }
  if (m.type === 'system') {
    if (m.subtype === 'status') {
      v.resumindo = m.status === 'compacting'
      if (m.status) v.trabalhando ??= agora()
      if (m.permissionMode) v.prefs = { ...v.prefs, modo: m.permissionMode as ChatPrefs['modo'] }
      mudou(user, id)
    } else if (m.subtype === 'background_tasks_changed') {
      const antes = new Map(v.tarefas.map((t) => [t.id, t]))
      v.tarefas = m.tasks.filter((t) => !t.ambient).map((t) => antes.get(t.task_id) ?? { id: t.task_id, descricao: t.description, comando: t.task_type === 'local_bash', desde: agora() })
      mudou(user, id)
    } else if (m.subtype === 'compact_boundary') registrar(id, v, { id: m.uuid, at: agora(), type: 'aviso', text: 'O começo da conversa foi resumido para liberar contexto.' })
    else if (m.subtype === 'local_command_output' && m.content.trim()) registrar(id, v, { id: m.uuid, at: agora(), type: 'saida', text: m.content })
    return
  }
  if (m.type === 'result') void terminou(user, id, v, m)
}

async function terminou(user: User, id: string, v: Viva, m: Extract<SDKMessage, { type: 'result' }>) {
  v.trabalhando = v.fila.length ? agora() : null
  v.resumindo = false
  v.pensando = ''
  v.passo = null
  mandarParcial(id)
  // Interromper também termina em "erro", com um diagnóstico interno do Claude Code.
  const erros = m.subtype === 'success' || m.stop_reason === null ? [] : (m.errors ?? []).filter((e) => !e.startsWith('[ede_diagnostic]'))
  if (erros.length) registrar(id, v, { id: m.uuid, at: agora(), type: 'aviso', text: erros.join('\n'), error: true })
  mudou(user, id)
  descansar(id, v)
  temas.tocar(id)
  if (!v.trabalhando && m.num_turns > 0) {
    if (!ouvintes.get(id)?.size) temas.avisar(id, 'fim', 'Claude terminou')
    else if (!olhando.get(id)?.size) temas.avisarCelular(id, 'Claude terminou')
  }
  const { sessionId, env } = temas.terminalContext(user, id)
  const [uso] = await Promise.all([
    v.q.getContextUsage().catch(() => null),
    contar(user, id, v).catch(() => {}),
  ])
  if (uso) v.contexto = Math.round(uso.percentage)
  const file = sessionId && sessionPath(sessionId, env)
  const titulo = file && lerSessao(file).titulo
  if (titulo && titulo !== temas.titulo(id)) temas.gravarTitulo(id, titulo)
  if (vivas.get(id) === v) mudou(user, id)
}

const cortar = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s)

const DETALHE = ['command', 'file_path', 'notebook_path', 'url', 'query', 'pattern', 'path', 'description']
function detalheDe(input: Record<string, unknown>) {
  for (const k of DETALHE) if (typeof input[k] === 'string') return input[k] as string
  return Object.keys(input).length ? JSON.stringify(input, null, 2).slice(0, 4000) : ''
}

function perguntar(user: User, id: string, v: Viva, tool: string, input: Record<string, unknown>, o: Parameters<CanUseTool>[2]): Promise<PermissionResult> {
  const sugestoes = o.suppressAlwaysAllowRule ? [] : (o.suggestions ?? [])
  const ask: ChatPergunta =
    tool === 'AskUserQuestion'
      ? { id: o.toolUseID, kind: 'question', questions: ((input.questions ?? []) as Question[]).map((q) => ({ ...q, multiSelect: !!q.multiSelect })) }
      : tool === 'ExitPlanMode'
        ? { id: o.toolUseID, kind: 'plan', plan: String(input.plan ?? '') }
        : { id: o.toolUseID, kind: 'permission', tool, title: o.title ?? o.description ?? '', detail: detalheDe(input), sempre: !sugestoes.length ? null : sugestoes.some((s) => 'destination' in s && s.destination !== 'session') ? 'projeto' : 'tema' }
  return new Promise((resolve) => {
    const responder = (r: PermissionResult) => {
      if (!v.perguntas.delete(ask.id)) return
      resolve(r)
      mudou(user, id)
    }
    v.perguntas.set(ask.id, { ask, responder, input, sugestoes })
    o.signal.addEventListener('abort', () => responder({ behavior: 'deny', message: 'Interrompido.' }), { once: true })
    temas.avisar(id, 'permissao', ask.kind === 'question' ? cortar(ask.questions[0]?.question ?? 'Claude tem uma pergunta', 120) : ask.kind === 'plan' ? 'Claude terminou o plano' : `Claude quer usar ${tool}${ask.detail ? `: ${cortar(ask.detail.split('\n')[0], 80)}` : ''}`)
    mudou(user, id)
  })
}

export function responder(id: string, pergunta: string, r: ChatResposta) {
  const v = vivas.get(id)
  const p = v?.perguntas.get(pergunta)
  if (!v || !p) throw new HttpError(409, 'Essa pergunta já foi respondida')
  if (v.perguntas.size === 1) temas.responder(id)
  if (!r.allow) {
    const texto = r.text?.trim()
    return p.responder({ behavior: 'deny', message: texto ? `A pessoa não aceitou e respondeu: ${texto}` : 'A pessoa recusou. Pare e espere o que ela disser.', ...(!texto && { interrupt: true }) })
  }
  p.responder({
    behavior: 'allow',
    updatedInput: r.answers ? { ...p.input, answers: r.answers } : p.input,
    // Plano aprovado: segue aceitando as edições, como a primeira opção do terminal.
    ...(p.ask.kind === 'plan' ? { updatedPermissions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }] } : r.sempre && { updatedPermissions: p.sugestoes }),
  })
}

export async function enviar(user: User, id: string, m: ChatMensagem) {
  const text = m.text?.trim() ?? ''
  const images = checkImages(m.images)
  if (!text && !images.length) throw new HttpError(400, 'Escreva a mensagem')
  temas.terminalKey(user, id)
  const v = await abrir(user, id, m.prefs ?? PADRAO)
  clearTimeout(v.ocioso)
  v.guardada = false
  v.sugestao = null
  temas.responder(id)
  temas.tocar(id)
  if (!temas.titulo(id)) temas.gravarTitulo(id, cortar(text.split('\n')[0] || 'Imagem', 60))
  if (text.startsWith('!')) return void rodar(user, id, v, text.slice(1).trim())
  const uuid = randomUUID()
  if (v.trabalhando) v.fila.push({ id: uuid, text, images })
  else {
    registrar(id, v, { id: uuid, at: agora(), type: 'user', text, ...(images.length && { images }) })
    v.trabalhando = agora()
  }
  v.enviar(mensagem(uuid, images.length ? [...imageBlocks(images), ...(text ? [{ type: 'text' as const, text }] : [])] : text))
  mudou(user, id)
}

const mensagem = (uuid: string, content: SDKUserMessage['message']['content'], extra: Partial<SDKUserMessage> = {}): SDKUserMessage => ({
  type: 'user',
  uuid: uuid as SDKUserMessage['uuid'],
  message: { role: 'user', content },
  parent_tool_use_id: null,
  origin: { kind: 'human' },
  ...extra,
})

// O "!" do terminal: roda na pasta do tema e deixa a saída na conversa para o Claude ler depois.
async function rodar(user: User, id: string, v: Viva, comando: string) {
  if (!comando) return
  if (v.comando) throw new HttpError(409, 'Já tem um comando rodando')
  const uuid = randomUUID()
  registrar(id, v, { id: uuid, at: agora(), type: 'user', text: `!${comando}` })
  const antes = v.trabalhando
  v.trabalhando ??= agora()
  mudou(user, id)
  const child = spawn(process.env.SHELL ?? '/bin/zsh', ['-lc', comando], { cwd: v.cwd, env: terminalEnv(claudeEnv(user)), stdio: ['ignore', 'pipe', 'pipe'], detached: true })
  v.comando = child
  const saida = { stdout: '', stderr: '' }
  for (const k of ['stdout', 'stderr'] as const) child[k]!.on('data', (d: Buffer) => (saida[k] = (saida[k] + d).slice(-30_000)))
  const codigo = await new Promise<number | null>((r) => child.on('close', r).on('error', () => r(null)))
  v.comando = null
  if (codigo !== 0) saida.stderr += `${saida.stderr && '\n'}(saiu com ${codigo ?? 'interrupção'})`
  const marcado = `<bash-input>${comando}</bash-input><bash-stdout>${saida.stdout}</bash-stdout><bash-stderr>${saida.stderr}</bash-stderr>`
  registrar(id, v, ...daPessoa(uuid, agora(), marcado).slice(1))
  if (!antes) v.trabalhando = null
  v.enviar(mensagem(uuid, marcado, { shouldQuery: false }))
  mudou(user, id)
}

// O comando tem grupo próprio: mata também o que ele abriu.
function matar(c: ChildProcess) {
  try {
    process.kill(-c.pid!, 'SIGTERM')
  } catch {
    // Já saiu.
  }
}

export async function parar(id: string) {
  const v = vivas.get(id)
  if (!v) return
  if (v.comando) return matar(v.comando)
  await v.q.interrupt().catch(() => {})
}

const PARALELAS = new Set(['Bash', 'Agent', 'Task'])
function rodando(v: Viva) {
  const prontas = new Set(v.eventos.flatMap((e) => (e.type === 'tool_result' ? [e.tool] : [])))
  const inicio = v.eventos.findLastIndex((e) => e.type === 'user')
  return v.eventos.slice(inicio + 1).flatMap((e) => (e.type === 'tool' && !prontas.has(e.tool) ? [e] : []))
}

// O ⌃B do terminal: o comando continua rodando e o Claude segue a conversa.
// Nos primeiros segundos o Claude Code ainda não aceita; se o comando acabar na espera, dá no mesmo.
export async function segundoPlano(id: string): Promise<boolean> {
  const v = vivas.get(id)
  if (!v || !rodando(v).length) return false
  for (const limite = Date.now() + 5000; Date.now() < limite; await new Promise((r) => setTimeout(r, 300))) {
    const atuais = rodando(v)
    if (!atuais.length) return true
    if (v.perguntas.size || !atuais.every((e) => PARALELAS.has(e.name))) return false
    const foram = await Promise.all(atuais.map((e) => v.q.backgroundTasks(e.tool).catch(() => false)))
    if (foram.every(Boolean)) return true
  }
  return false
}

// "Enviar agora": o que dá para seguir em segundo plano segue; o resto é interrompido.
export async function enviarJa(id: string) {
  if (!vivas.get(id)?.fila.length) return
  if (!(await segundoPlano(id))) await parar(id)
}

// Estes o SDK já faz, mas ainda não declara nos tipos.
type Extras = { cancelAsyncMessage: (uuid: string) => Promise<boolean>; askSideQuestion: (q: string, o: { history: { question: string; response: string }[] }) => Promise<{ response: string } | null> }

export async function tirarDaFila(user: User, id: string, mensagemId: string): Promise<ChatFila> {
  const v = vivas.get(id)
  const f = v?.fila.find((x) => x.id === mensagemId)
  if (!v || !f || !(await (v.q as unknown as Extras).cancelAsyncMessage(mensagemId))) throw new HttpError(409, 'O Claude já começou a ler essa mensagem')
  v.fila = v.fila.filter((x) => x.id !== mensagemId)
  mudou(user, id)
  return f
}

// Pergunta que enxerga a conversa mas não entra nela.
export async function aparte(user: User, id: string, pergunta: string, antes: ChatAparte[]): Promise<ChatAparte> {
  if (!pergunta?.trim()) throw new HttpError(400, 'Escreva a pergunta')
  temas.terminalKey(user, id)
  const v = await abrir(user, id, PADRAO)
  if (!v.trabalhando) descansar(id, v)
  const r = await (v.q as unknown as Extras).askSideQuestion(pergunta, { history: antes.map((a) => ({ question: a.pergunta, response: a.resposta })) })
  if (!r) throw new HttpError(409, 'Mande a primeira mensagem do tema antes de perguntar à parte')
  return { pergunta, resposta: r.response }
}

export async function pararTarefa(id: string, tarefa: string) {
  await vivas.get(id)?.q.stopTask(tarefa)
}

export function saidaDaTarefa(id: string, tarefa: string): { text: string } {
  const v = vivas.get(id)
  if (!v?.tarefas.some((t) => t.id === tarefa)) throw new HttpError(404, 'Essa tarefa já terminou')
  for (const e of v.eventos) {
    const file = e.type === 'tool_result' && e.output.match(/written to: (\S+\.output)/)?.[1]
    if (file && path.basename(file) === `${tarefa}.output` && fs.existsSync(file)) return { text: fs.readFileSync(file, 'utf8').slice(-20_000) }
  }
  return { text: '' }
}

export async function ajustar(user: User, id: string, prefs: ChatPrefs) {
  const v = vivas.get(id)
  if (!v) return
  if (prefs.modo !== v.prefs.modo) await v.q.setPermissionMode(prefs.modo)
  if (prefs.modelo !== v.prefs.modelo) await v.q.setModel(prefs.modelo ?? undefined)
  if (prefs.esforco !== v.prefs.esforco) await v.q.applyFlagSettings({ effortLevel: prefs.esforco as Options['effort'] & string })
  v.prefs = prefs
  mudou(user, id)
}

export async function encerrar(id: string, porOcio = false) {
  if (!porOcio) mudancas.delete(id)
  const v = vivas.get(id)
  if (!v) return
  vivas.delete(id)
  clearTimeout(v.ocioso)
  for (const p of v.perguntas.values()) p.responder({ behavior: 'deny', message: 'O tema foi fechado.', interrupt: true })
  if (v.comando) matar(v.comando)
  if (v.trabalhando) await Promise.race([v.q.interrupt().catch(() => {}), new Promise((r) => setTimeout(r, 3000))])
  v.q.close()
  await v.fim
}

// Novo tema: o que terminou sai dos abertos; o que ainda trabalha ou espera a pessoa continua.
export function guardar(id: string) {
  const v = vivas.get(id)
  if (v && !v.trabalhando && !v.perguntas.size && !v.tarefas.length) v.guardada = true
}

const texto = (e: ChatEvento) => (e.type === 'user' || e.type === 'text' ? e.text : '')

// Volta a conversa (e os arquivos, se pedido) para antes de uma mensagem. A sessão antiga continua no disco.
export async function voltar(user: User, id: string, mensagemId: string, arquivos: boolean): Promise<{ text: string }> {
  const { root, sessionId, env } = temas.terminalContext(user, id)
  const alvo = eventosDe(user, id).find((e) => e.id === mensagemId && e.type === 'user')
  if (!alvo || !sessionId) throw new HttpError(404, 'Mensagem não encontrada')
  if (arquivos) {
    const v = await abrir(user, id, PADRAO)
    if (v.trabalhando) await v.q.interrupt().catch(() => {})
    const r = await v.q.rewindFiles(mensagemId).catch((e: Error) => ({ canRewind: false, error: e.message }))
    if (!r.canRewind) throw new HttpError(409, `Não deu para voltar os arquivos: ${r.error ?? 'sem registro nesse ponto'}`)
  }
  await encerrar(id)
  temas.gravarSessao(id, await bifurcar(root, sessionId, env, mensagemId))
  emitir(id, { kind: 'historico', eventos: eventosDe(user, id), anteriores: 0 })
  mudou(user, id)
  return { text: texto(alvo) }
}

async function bifurcar(dir: string, sessionId: string, env: Record<string, string> | undefined, antesDe?: string) {
  const file = sessionPath(sessionId, env)
  if (!file) return randomUUID()
  if (env?.CLAUDE_CONFIG_DIR) throw new HttpError(409, 'Só dá para copiar a conversa com o login do Claude desta máquina')
  const upToMessageId = antesDe && lerSessao(file).antes.get(antesDe)
  // Voltar antes da primeira mensagem é começar do zero.
  if (antesDe && upToMessageId === undefined) throw new HttpError(409, 'Dá para voltar só até mensagens que começaram uma resposta')
  if (antesDe && !upToMessageId) return randomUUID()
  return (await forkSession(sessionId, { dir, ...(upToMessageId && { upToMessageId }) })).sessionId
}

export async function outroTema(user: User, id: string): Promise<{ id: string }> {
  const { root, sessionId, env } = temas.terminalContext(user, id)
  const nova = sessionId ? await bifurcar(root, sessionId, env) : randomUUID()
  const criado = await temas.createTerminal(user, { folder: root })
  temas.gravarSessao(criado.id, nova)
  temas.gravarTitulo(criado.id, cortar(`${temas.titulo(id) ?? 'Tema'} (2)`, 80))
  return criado
}

// Repos com arquivos que as ferramentas de edição deste tema tocaram e ainda têm mudança no git.
function editados(eventos: ChatEvento[]) {
  const falhou = new Set(eventos.flatMap((e) => (e.type === 'tool_result' && e.error ? [e.tool] : [])))
  return new Set(eventos.flatMap((e) => (e.type === 'tool' && EDITORAS.has(e.name) && !falhou.has(e.tool) ? [String(e.input.file_path ?? e.input.notebook_path ?? '')] : [])).filter(Boolean))
}

const real = (p: string) => {
  try {
    return path.join(fs.realpathSync(path.dirname(p)), path.basename(p))
  } catch {
    return p
  }
}

async function doTema(root: string, eventos: ChatEvento[]): Promise<OficinaRepo[]> {
  const meus = [...editados(eventos)].map(real)
  if (!meus.length) return []
  const out = await Promise.all(
    oficina.repos(root).map(async (dir): Promise<OficinaRepo | null> => {
      const base = fs.realpathSync(dir) + path.sep
      const aqui = new Set(meus.filter((f) => f.startsWith(base)).map((f) => f.slice(base.length)))
      if (!aqui.size) return null
      const files = (await g.worktreeDiff(dir, 'HEAD').catch(() => [])).filter((f) => aqui.has(f.path))
      return files.length ? { name: path.basename(dir), branch: (await g.currentBranch(dir))?.trim() || null, files } : null
    }),
  )
  return out.filter((r) => r !== null)
}

async function contar(user: User, id: string, v: Viva) {
  const files = (await doTema(temas.terminalContext(user, id).root, v.eventos)).flatMap((r) => r.files)
  if (files.length) mudancas.set(id, { arquivos: files.length, mais: files.reduce((n, f) => n + f.additions, 0), menos: files.reduce((n, f) => n + f.deletions, 0) })
  else mudancas.delete(id)
}

export async function alteracoes(user: User, id: string, todas: boolean): Promise<ChatAlteracoes> {
  const { root } = temas.terminalContext(user, id)
  if (todas) return { repos: (await oficina.changes(user, id)).filter((r) => r.files.length), outros: 0 }
  const [repos, geral] = await Promise.all([doTema(root, eventosDe(user, id)), oficina.changesSummary(user, id)])
  return { repos, outros: geral.reduce((n, r) => n + r.files, 0) - repos.reduce((n, r) => n + r.files.length, 0) }
}

export async function commit(user: User, id: string, c: ChatCommit): Promise<ChatCommitFeito[]> {
  const { root } = temas.terminalContext(user, id)
  const mensagem = c.mensagem?.trim()
  if (!mensagem) throw new HttpError(400, 'Escreva a mensagem do commit')
  const porRepo = new Map<string, string[]>()
  for (const a of c.arquivos ?? []) porRepo.set(a.repo, [...(porRepo.get(a.repo) ?? []), a.path])
  if (!porRepo.size) throw new HttpError(400, 'Nenhum arquivo para o commit')
  const dirs = new Map(oficina.repos(root).map((d) => [path.basename(d), d]))
  const feitos: ChatCommitFeito[] = []
  for (const [repo, paths] of porRepo) {
    const dir = dirs.get(repo)
    if (!dir) throw new HttpError(404, `Repositório não encontrado: ${repo}`)
    const feito: ChatCommitFeito = { repo, sha: null, enviado: false }
    feitos.push(feito)
    try {
      // Só os arquivos escolhidos: o que já estava preparado no índice continua fora deste commit.
      await g.git(dir, ['add', '-A', '--', ...paths])
      await g.git(dir, ['commit', '-m', mensagem, '--', ...paths])
      feito.sha = (await g.git(dir, ['rev-parse', '--short', 'HEAD'])).trim()
      if (c.push) {
        const temDestino = await g.git(dir, ['rev-parse', '--abbrev-ref', '@{u}']).then(() => true, () => false)
        await g.git(dir, temDestino ? ['push'] : ['push', '-u', 'origin', 'HEAD'])
        feito.enviado = true
      }
    } catch (e) {
      feito.error = e instanceof Error ? e.message : 'Falhou'
    }
  }
  const v = vivas.get(id)
  if (v) {
    await contar(user, id, v)
    for (const f of feitos) if (f.sha) registrar(id, v, { id: randomUUID(), at: agora(), type: 'aviso', text: `Commit ${f.sha} no ${f.repo}${f.enviado ? ', enviado' : ''}.` })
    if (c.push && feitos.every((f) => f.enviado)) guardar(id)
  } else mudancas.delete(id)
  mudou(user, id)
  return feitos
}

// Sem conversa aberta, uma sessão sem mensagem responde quais comandos, modelos e ferramentas existem na pasta.
type Sonda = { q: Query; timer: NodeJS.Timeout }
const sondas = new Map<string, Sonda>()
function sondar(user: User, folder: string): Query {
  const chave = `${user.id}:${folder}`
  const atual = sondas.get(chave)
  const env = terminalEnv(claudeEnv(user))
  const s = atual ?? { q: query({ prompt: filaDeEntrada(), options: { ...opcoes(folder, env), persistSession: false, systemPrompt: { type: 'preset', preset: 'claude_code' } } }), timer: undefined as unknown as NodeJS.Timeout }
  clearTimeout(s.timer)
  s.timer = setTimeout(() => {
    sondas.delete(chave)
    s.q.close()
  }, 60_000)
  s.timer.unref()
  sondas.set(chave, s)
  return s.q
}

function projeto(user: User, folder: string) {
  if (!temas.listTerminals(user).projects.some((p) => p.folder === folder)) throw new HttpError(404, 'Projeto não encontrado')
  return folder
}

const lerJson = (file: string) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>
  } catch {
    return {}
  }
}

const capacidadesDe = new Map<string, { at: number; valor: Promise<ChatCapacidades> }>()
export function capacidades(user: User, pasta: string): Promise<ChatCapacidades> {
  const folder = projeto(user, pasta)
  const chave = `${user.id}:${folder}`
  const guardado = capacidadesDe.get(chave)
  if (guardado && Date.now() - guardado.at < 10 * 60_000) return guardado.valor
  const valor = (async () => {
    const init = await sondar(user, folder).initializationResult()
    const s = lerJson(path.join(configDir(claudeEnv(user)), 'settings.json')) as { model?: string; effortLevel?: string; modelSettings?: Record<string, { effortLevel?: string }> }
    const modelos = init.models.map((m) => ({ value: m.value, label: nomeDoModelo(m.resolvedModel ?? m.value) ?? m.displayName, esforcos: m.supportedEffortLevels ?? [], real: m.resolvedModel }))
    const atual = modelos.find((m) => m.value === (s.model ?? 'default')) ?? modelos[0]
    // "default" repete um dos outros; na lista ele só duplicaria o nome.
    const lista = modelos.filter((m, i) => modelos.findIndex((x) => x.label === m.label) === i)
    return {
      comandos: init.commands.map((c) => ({ name: c.name, description: c.description, hint: c.argumentHint })),
      modelos: lista.map(({ value, label, esforcos }) => ({ value, label, esforcos })),
      modelo: atual?.label ?? 'Claude',
      esforco: (atual?.real && s.modelSettings?.[atual.real]?.effortLevel) ?? s.effortLevel ?? null,
    }
  })()
  capacidadesDe.set(chave, { at: Date.now(), valor })
  valor.catch(() => capacidadesDe.delete(chave))
  return valor
}

function nomeDoModelo(id: string) {
  const m = id.match(/^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?!\d)/)
  return m ? `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ''}` : null
}

const sessaoPara = (user: User, folder: string, id?: string) => (id && vivas.get(id)?.q) || sondar(user, projeto(user, folder))

export async function ferramentas(user: User, folder: string, id?: string): Promise<ChatFerramenta[]> {
  const lista = await sessaoPara(user, folder, id).mcpServerStatus()
  return lista.map((s) => ({ name: s.name, status: s.status, ferramentas: s.tools?.length ?? 0, escopo: s.scope ?? null, ...(s.error && { error: cortar(s.error, 200) }) }))
}

// Abre o login no navegador da pessoa; o comando termina quando ela conclui.
export async function conectarFerramenta(user: User, folder: string, nome: string, id?: string) {
  const q = sessaoPara(user, folder, id)
  const s = (await q.mcpServerStatus()).find((x) => x.name === nome)
  if (!s) throw new HttpError(404, 'Ferramenta não encontrada')
  if (s.status === 'needs-auth') {
    const env = terminalEnv(claudeEnv(user))
    await exec(claudeBin(env), ['mcp', 'login', nome], { cwd: projeto(user, folder), env, timeout: 5 * 60_000 }).catch((e: { stderr?: string; stdout?: string; message: string }) => {
      throw new HttpError(502, cortar((e.stderr || e.stdout || e.message).trim(), 300))
    })
  }
  const atual = sessaoPara(user, folder, id)
  await atual.reconnectMcpServer(nome).catch((e: Error) => {
    throw new HttpError(502, cortar(e.message, 300))
  })
}

const REGRAS = (user: User, folder: string) => ({
  global: path.join(configDir(claudeEnv(user)), 'settings.json'),
  projeto: path.join(folder, '.claude/settings.json'),
  local: path.join(folder, '.claude/settings.local.json'),
})
type Permissoes = { permissions?: Partial<Record<ChatRegra['tipo'], string[]>> }

export function regras(user: User, pasta: string): ChatRegra[] {
  return Object.entries(REGRAS(user, projeto(user, pasta))).flatMap(([arquivo, file]) => {
    const p = (lerJson(file) as Permissoes).permissions ?? {}
    return (['allow', 'ask', 'deny'] as const).flatMap((tipo) => (p[tipo] ?? []).map((regra) => ({ arquivo: arquivo as ChatRegra['arquivo'], tipo, regra })))
  })
}

export function tirarRegra(user: User, pasta: string, r: ChatRegra) {
  const file = REGRAS(user, projeto(user, pasta))[r.arquivo]
  const conteudo = (file ? lerJson(file) : {}) as Permissoes
  const lista = conteudo.permissions?.[r.tipo]
  if (!lista?.includes(r.regra)) throw new HttpError(404, 'Regra não encontrada')
  conteudo.permissions![r.tipo] = lista.filter((x) => x !== r.regra)
  fs.writeFileSync(file, JSON.stringify(conteudo, null, 2) + '\n')
  return regras(user, pasta)
}

export function arquivos(user: User, pasta: string, q: string): string[] {
  const root = projeto(user, pasta)
  const nome = q.trim().toLowerCase()
  const peso = (p: string) => (path.basename(p).toLowerCase().startsWith(nome) ? 0 : path.basename(p).toLowerCase().includes(nome) ? 1 : 2)
  return oficina
    .searchIn(root, q)
    .map((p) => path.relative(root, p))
    .sort((a, b) => peso(a) - peso(b) || a.length - b.length)
    .slice(0, 8)
}

// O caminho que o Claude escreveu costuma ser relativo ao repositório, não à pasta do projeto.
export function caminho(user: User, pasta: string, p: string): { path: string | null } {
  const root = projeto(user, pasta)
  const limpo = p.replace(/^~(?=\/)/, os.homedir()).replace(/^\.\//, '')
  const direto = path.resolve(root, limpo)
  if (fs.existsSync(direto)) return { path: direto }
  return { path: oficina.searchIn(root, limpo).find((f) => f.endsWith(`/${limpo}`)) ?? null }
}

// O projeto e as pastas dele (as mexidas por último primeiro), para o microfone acertar os nomes.
export function nomes(user: User, pasta: string): string[] {
  const root = projeto(user, pasta)
  const pastas = fs
    .readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith('.') && d.name !== 'node_modules')
    .map((d) => ({ nome: d.name, em: fs.statSync(path.join(root, d.name)).mtimeMs }))
    .sort((a, b) => b.em - a.em)
  return [path.basename(root), ...pastas.slice(0, 20).map((d) => d.nome)]
}

export function anexar(nome: string, data: string): { path: string } {
  const dir = path.join(ANEXOS, randomUUID().slice(0, 8))
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, path.basename(nome || 'arquivo').replace(/\s+/g, '-'))
  fs.writeFileSync(file, Buffer.from(data ?? '', 'base64'))
  return { path: file }
}

const simples = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
const lidos = new Map<string, { mtime: number; textos: string[]; minhas: string[] }>()

export async function buscar(user: User, pasta: string, q: string): Promise<ChatAchado[]> {
  const folder = projeto(user, pasta)
  const alvo = simples(q.trim())
  const lista = temas.listTerminals(user).terminals.filter((t) => t.folder === folder).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  if (!alvo) return lista.slice(0, 30).map((t) => ({ id: t.id, title: t.title, trecho: null, updatedAt: t.updatedAt }))
  const achados: (ChatAchado & { peso: number })[] = []
  for (const t of lista) {
    const { sessionId, env } = temas.terminalContext(user, t.id)
    const file = sessionId && sessionPath(sessionId, env)
    const trecho = file ? achar(textosDe(file), alvo) : null
    const noTitulo = simples(t.title).includes(alvo)
    if (noTitulo || trecho) achados.push({ id: t.id, title: t.title, trecho, updatedAt: t.updatedAt, peso: noTitulo ? 0 : 1 })
    // Cada conversa pode ter dezenas de MB: solta o daemon entre uma e outra.
    await new Promise((r) => setImmediate(r))
  }
  return achados.sort((a, b) => a.peso - b.peso).slice(0, 30).map(({ peso: _, ...a }) => a)
}

// O que a pessoa já escreveu, da mais nova para a mais antiga: primeiro neste tema, depois nos outros do projeto.
const TEMAS_LIDOS = 12
export async function minhasMensagens(user: User, pasta: string, id?: string): Promise<string[]> {
  const folder = projeto(user, pasta)
  const lista = temas
    .listTerminals(user)
    .terminals.filter((t) => t.folder === folder)
    .sort((a, b) => Number(b.id === id) - Number(a.id === id) || b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, TEMAS_LIDOS)
  const out = new Set<string>()
  for (const t of lista) {
    const { sessionId, env } = temas.terminalContext(user, t.id)
    const file = sessionId && sessionPath(sessionId, env)
    if (file) for (const m of lerTextos(file).minhas.toReversed()) out.add(m)
    await new Promise((r) => setImmediate(r))
  }
  return [...out].slice(0, 300)
}

const textosDe = (file: string) => lerTextos(file).textos

function lerTextos(file: string) {
  const mtime = fs.statSync(file).mtimeMs
  const guardado = lidos.get(file)
  if (guardado?.mtime === mtime) return guardado
  const { eventos } = lerSessao(file)
  const novo = { mtime, textos: eventos.map(texto).filter(Boolean), minhas: eventos.flatMap((e) => (e.type === 'user' && e.text ? [e.text] : [])) }
  lidos.set(file, novo)
  return novo
}

function achar(textos: string[], alvo: string) {
  for (let i = textos.length - 1; i >= 0; i--) {
    const linha = textos[i].split('\n').find((l) => simples(l).includes(alvo))
    if (!linha) continue
    const pos = simples(linha).indexOf(alvo)
    const de = Math.max(0, pos - 30)
    return `${de ? '…' : ''}${linha.slice(de, pos + 60).trim()}${linha.length > pos + 60 ? '…' : ''}`
  }
  return null
}
