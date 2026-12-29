import { useEffect, useRef, useState } from 'react'
import type { ChatCapacidades, ChatEstado, ChatEvento, ChatModo, ChatParcial, ChatPrefs, ChatWs } from '@studio/shared'
import { comemorar, type Gesto } from '@/components/cachorro'
import { api } from '@/lib/api'
import { recarregarTerminais } from '@/lib/projetos'

const PREFS = 'studio.chat.prefs'
export const MODOS: { modo: ChatModo; label: string; dica: string }[] = [
  { modo: 'default', label: 'Perguntar antes', dica: 'Pede permissão para editar e rodar' },
  { modo: 'acceptEdits', label: 'Aceitar edições', dica: 'Edita sem perguntar; comandos novos ele pergunta' },
  { modo: 'plan', label: 'Planejar', dica: 'Lê e propõe um plano, sem mudar nada' },
  { modo: 'auto', label: 'Automático', dica: 'O Claude decide o que é seguro e pergunta o resto' },
]
export const ESFORCOS: Record<string, string> = { low: 'baixo', medium: 'médio', high: 'alto', xhigh: 'muito alto', max: 'máximo' }

export function lerPrefs(): ChatPrefs {
  const padrao: ChatPrefs = { modo: 'acceptEdits', modelo: null, esforco: null }
  try {
    return { ...padrao, ...(JSON.parse(localStorage.getItem(PREFS) ?? '{}') as Partial<ChatPrefs>) }
  } catch {
    return padrao
  }
}

const DETALHADO = 'studio.chat.detalhado'
export const lerDetalhado = () => localStorage.getItem(DETALHADO) === '1'
export const guardarDetalhado = (sim: boolean) => localStorage.setItem(DETALHADO, sim ? '1' : '0')

// Para o /copy e o /export: só o que foi dito, sem os passos.
export const emTexto = (eventos: ChatEvento[]) => eventos.flatMap((e) => (e.type === 'user' ? [`**Você:** ${e.text}`] : e.type === 'text' ? [e.text] : [])).join('\n\n') + '\n'

// A última escolha vale para os próximos temas.
export const guardarPrefs = (p: ChatPrefs) => localStorage.setItem(PREFS, JSON.stringify(p))

export type Chat = {
  pronto: boolean
  eventos: ChatEvento[]
  anteriores: number
  parcial: ChatParcial
  estado: ChatEstado | null
  erro: string | null
  verTudo: () => void
}

const NADA: ChatParcial = { text: '', pensando: '', passo: null }
const VAZIO = { pronto: false, eventos: [] as ChatEvento[], anteriores: 0, parcial: NADA, estado: null as ChatEstado | null, erro: null as string | null }

export function useChat(id: string | null): Chat {
  const [s, setS] = useState(VAZIO)
  const inteiro = useRef(false)
  useEffect(() => {
    setS(VAZIO)
    inteiro.current = false
    if (!id) return
    let sock: WebSocket
    let fim = false
    let trabalhava = false
    let timer: ReturnType<typeof setTimeout>
    const olhar = () => sock.readyState === WebSocket.OPEN && sock.send(document.visibilityState === 'visible' ? '1' : '0')
    const conectar = () => {
      sock = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws/chat/${id}`)
      sock.onopen = olhar
      sock.onmessage = (msg) => {
        const m = JSON.parse(msg.data) as ChatWs
        if (m.kind === 'estado') {
          if (trabalhava && !m.estado.trabalhando) comemorar()
          trabalhava = !!m.estado.trabalhando
          setS((x) => ({ ...x, estado: m.estado }))
          recarregarTerminais()
        } else if (m.kind === 'parcial') setS((x) => ({ ...x, parcial: m }))
        else if (m.kind === 'evento') setS((x) => ({ ...x, parcial: m.evento.type === 'text' || m.evento.type === 'tool' ? NADA : x.parcial, eventos: [...x.eventos, m.evento] }))
        else {
          setS((x) => ({ ...x, pronto: true, erro: null, parcial: NADA, eventos: m.eventos, anteriores: m.anteriores }))
          // Reconectou com o começo já aberto: busca de novo a conversa inteira.
          if (inteiro.current && m.anteriores) carregar()
        }
      }
      sock.onclose = (e) => {
        if (fim) return
        if (e.code === 4404) return setS((x) => ({ ...x, pronto: true, erro: 'Tema não encontrado' }))
        timer = setTimeout(conectar, 1500)
      }
    }
    conectar()
    document.addEventListener('visibilitychange', olhar)
    return () => {
      fim = true
      document.removeEventListener('visibilitychange', olhar)
      clearTimeout(timer)
      sock.close()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  const carregar = () => {
    api<ChatEvento[]>(`/chat/${id}/historico`).then((todos) =>
      setS((x) => {
        const tem = new Set(todos.map((e) => e.id))
        return { ...x, anteriores: 0, eventos: [...todos, ...x.eventos.filter((e) => !tem.has(e.id))] }
      }),
    )
  }
  return {
    ...s,
    verTudo: () => {
      inteiro.current = true
      carregar()
    },
  }
}

const guardadas = new Map<string, ChatCapacidades>()
export function useCapacidades(folder: string | undefined) {
  const [c, setC] = useState<ChatCapacidades | null>(() => (folder ? (guardadas.get(folder) ?? null) : null))
  useEffect(() => {
    if (!folder) return
    setC(guardadas.get(folder) ?? null)
    let velho = false
    api<ChatCapacidades>(`/chat/capacidades?folder=${encodeURIComponent(folder)}`).then(
      (r) => {
        guardadas.set(folder, r)
        if (!velho) setC(r)
      },
      () => {},
    )
    return () => {
      velho = true
    }
  }, [folder])
  return c
}

export type Tool = Extract<ChatEvento, { type: 'tool' }>
export type Resultado = Extract<ChatEvento, { type: 'tool_result' }>
export type Usuario = Extract<ChatEvento, { type: 'user' }>
export type Passo = { kind: 'passo'; tool: Tool; res?: Resultado } | { kind: 'fala'; id: string; text: string } | { kind: 'pensou'; id: string; text: string }
export type Parte = { kind: 'trabalho'; id: string; passos: Passo[] } | { kind: 'texto'; id: string; text: string } | { kind: 'pensou'; id: string; text: string } | { kind: 'saida' | 'aviso'; id: string; text: string; error?: boolean } | { kind: 'resposta'; id: string; pergunta?: string; text: string }
export type Turno = { id: string; at: string; user?: Usuario; partes: Parte[] }

// Bastidores do Claude Code que não dizem nada para quem lê.
const MUDAS = new Set(['ToolSearch', 'TodoWrite', 'TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet', 'AskUserQuestion', 'ExitPlanMode', 'EnterPlanMode', 'Yield', 'TaskOutput'])
// O rascunho do plano é gravado em ~/.claude/plans; não é trabalho no projeto.
const muda = (t: Tool) => MUDAS.has(t.name) || String(t.input.file_path ?? '').includes('/.claude/plans/')
const FALA_CURTA = 240
// O que a pessoa escreveu ao recusar: o nosso texto e o do terminal.
const RECUSA = /^(?:A pessoa não aceitou e respondeu: |[\s\S]*the user said:\s*)([\s\S]+)/

export function turnos(eventos: ChatEvento[], trabalhando: boolean): Turno[] {
  const resultados = new Map(eventos.flatMap((e) => (e.type === 'tool_result' ? [[e.tool, e] as const] : [])))
  const perguntou = new Set(eventos.flatMap((e) => (e.type === 'tool' && e.name === 'AskUserQuestion' ? [e.tool] : [])))
  const lista: { id: string; at: string; user?: Usuario; resto: ChatEvento[] }[] = []
  for (const e of eventos) {
    if (e.type === 'user') lista.push({ id: e.id, at: e.at, user: e, resto: [] })
    else {
      if (!lista.length) lista.push({ id: e.id, at: e.at, resto: [] })
      lista.at(-1)!.resto.push(e)
    }
  }
  return lista.map(({ resto, ...t }, i) => {
    const vivo = trabalhando && i === lista.length - 1
    const ultimaFerramenta = resto.findLastIndex((e) => e.type === 'tool' && !muda(e))
    const partes: Parte[] = []
    let pensou: { kind: 'pensou'; id: string; text: string }[] = []
    const trabalho = (id: string) => {
      const ultima = partes.at(-1)
      if (ultima?.kind === 'trabalho') return ultima
      const nova: Parte = { kind: 'trabalho', id, passos: [] }
      partes.push(nova)
      return nova
    }
    resto.forEach((e, n) => {
      if (e.type === 'tool') {
        if (muda(e)) return
        trabalho(e.id).passos.push(...pensou, { kind: 'passo', tool: e, res: resultados.get(e.tool) })
        pensou = []
      } else if (e.type === 'pensamento') pensou.push({ kind: 'pensou', id: e.id, text: e.text })
      else if (e.type === 'text') {
        // Narração curta entre um passo e outro fica junto dos passos; resposta de verdade fica à vista.
        if (!vivo && n < ultimaFerramenta && e.text.length < FALA_CURTA) trabalho(e.id).passos.push(...pensou, { kind: 'fala', id: e.id, text: e.text })
        else partes.push(...pensou, { kind: 'texto', id: e.id, text: e.text })
        pensou = []
      } else if (e.type === 'tool_result') {
        const recusa = e.error && e.output.match(RECUSA)?.[1]
        if (recusa) partes.push({ kind: 'resposta', id: e.id, text: recusa.trim() })
        if (!e.error && perguntou.has(e.tool)) for (const m of e.output.matchAll(/"([^"]+)"="([^"]*)"/g)) partes.push({ kind: 'resposta', id: e.id + m.index, pergunta: m[1], text: m[2] })
      } else if (e.type === 'saida' || e.type === 'aviso') partes.push({ kind: e.type, id: e.id, text: e.text, error: e.error })
    })
    return { ...t, partes }
  })
}

const base = (p: unknown) => String(p ?? '').split('/').at(-1) ?? ''
const servidor = (name: string) => name.match(/^mcp__(.+?)__(.+)$/)
const nomeDoServidor = (s: string) => (/figma/i.test(s) ? 'Figma' : s.replace(/^claude_ai_|^plugin_\w+?_/, '').replace(/_/g, ' '))
const navegador = (name: string) => /^mcp__claude-in-chrome__|__navegador_/.test(name)
const EDITA = /^(Edit|Write|MultiEdit|NotebookEdit)$/
const LE = /^(Read|NotebookRead)$/
const PROCURA = /^(Grep|Glob|LS)$/
const comandoDe = (t: Tool) => String(t.input.command ?? '')
const TESTE = /\b(test|tests|vitest|jest|pytest|playwright)\b/
const BUILD = /\b(build|typecheck|tsc|lint)\b/

// "Leu 6 arquivos, editou 2 e rodou o build"
export function resumoDoTrabalho(passos: Passo[]): string {
  const ts = passos.flatMap((p) => (p.kind === 'passo' ? [p.tool] : []))
  const frases: string[] = []
  const por = (f: string) => !frases.includes(f) && frases.push(f)
  if (ts.some((t) => navegador(t.name))) por('usou o navegador')
  const arquivos = (re: RegExp) => new Set(ts.filter((t) => re.test(t.name)).map((t) => t.input.file_path ?? t.input.notebook_path)).size
  const lidos = arquivos(LE)
  const editados = arquivos(EDITA)
  const n = (q: number) => `${q} ${q === 1 ? 'arquivo' : 'arquivos'}`
  if (lidos) por(`leu ${n(lidos)}`)
  else if (ts.some((t) => PROCURA.test(t.name))) por('procurou no código')
  if (editados) por(lidos ? `editou ${editados}` : `editou ${n(editados)}`)
  let comandos = 0
  for (const t of ts) {
    const s = servidor(t.name)
    if (t.name === 'Bash') {
      const c = comandoDe(t)
      if (/\bgit (\S+ )*commit\b/.test(c)) por('fez commit')
      else if (/\bgit (\S+ )*push\b/.test(c)) por('enviou para o git')
      else if (TESTE.test(c)) por('rodou os testes')
      else if (BUILD.test(c)) por('rodou o build')
      else comandos++
    } else if (/^Web(Search|Fetch)$/.test(t.name)) por('pesquisou na web')
    else if (/^(Task|Agent)$/.test(t.name)) por('chamou um ajudante')
    else if (t.name === 'Skill') por('usou uma skill')
    else if (s && !navegador(t.name)) por(`usou o ${nomeDoServidor(s[1])}`)
  }
  if (comandos) por(`rodou ${comandos} ${comandos === 1 ? 'comando' : 'comandos'}`)
  if (!frases.length) por(ts.length ? `usou ${ts[0].name}` : 'trabalhou')
  const texto = frases.length > 1 ? `${frases.slice(0, -1).join(', ')} e ${frases.at(-1)}` : frases[0]
  return texto[0].toUpperCase() + texto.slice(1)
}

export function tituloDoPasso(t: Tool): { acao: string; alvo: string } {
  const i = t.input
  const s = servidor(t.name)
  if (LE.test(t.name)) return { acao: 'Leu', alvo: base(i.file_path ?? i.notebook_path) }
  if (EDITA.test(t.name)) return { acao: t.name === 'Write' ? 'Escreveu' : 'Editou', alvo: base(i.file_path ?? i.notebook_path) }
  if (PROCURA.test(t.name)) return { acao: 'Procurou', alvo: String(i.pattern ?? i.path ?? '') }
  if (t.name === 'Bash') return { acao: 'Rodou', alvo: String(i.description ?? comandoDe(t)) }
  if (t.name === 'WebSearch') return { acao: 'Pesquisou', alvo: String(i.query ?? '') }
  if (t.name === 'WebFetch') return { acao: 'Abriu', alvo: String(i.url ?? '') }
  if (/^(Task|Agent)$/.test(t.name)) return { acao: 'Ajudante', alvo: String(i.description ?? '') }
  if (t.name === 'Skill') return { acao: 'Skill', alvo: String(i.skill ?? '') }
  if (s) return { acao: navegador(t.name) ? 'Navegador' : nomeDoServidor(s[1]), alvo: s[2].replace(/^navegador_/, '').replace(/_/g, ' ') }
  return { acao: t.name, alvo: '' }
}

type Fazendo = { verbo: string; alvo: string; gesto: Gesto }
// O que o cachorro está fazendo agora.
export function fazendo(t: Tool | undefined): Fazendo {
  if (!t) return { verbo: 'Pensando', alvo: '', gesto: 'pensar' }
  const { alvo } = tituloDoPasso(t)
  if (LE.test(t.name) || PROCURA.test(t.name) || /^Web/.test(t.name)) return { verbo: 'Farejando', alvo, gesto: 'farejar' }
  if (EDITA.test(t.name)) return { verbo: 'Roendo', alvo, gesto: 'roer' }
  if (navegador(t.name)) return { verbo: 'Passeando no navegador', alvo: '', gesto: 'passear' }
  return { verbo: 'Cavando', alvo, gesto: 'cavar' }
}

// A ferramenta que ele ainda está escrevendo.
export function preparando({ name, input, linhas }: NonNullable<ChatParcial['passo']>): Fazendo {
  const t: Tool = { id: '', at: '', type: 'tool', tool: '', name, input }
  if (MUDAS.has(name)) return { verbo: 'Pensando', alvo: '', gesto: 'pensar' }
  if (name === 'Bash') return { verbo: 'Escrevendo o comando', gesto: 'escrever', alvo: input.description ?? (input.command ?? '').split('\n')[0] }
  if (EDITA.test(name)) return { verbo: 'Escrevendo', gesto: 'escrever', alvo: [tituloDoPasso(t).alvo, linhas > 1 && `${linhas} linhas`].filter(Boolean).join(', ') }
  return fazendo(t)
}

// O último parágrafo do resumo do pensamento, sem os asteriscos.
export const pensamento = (text: string) => text.trim().split(/\n\s*\n/).at(-1)!.replace(/\*\*/g, '').replace(/\s+/g, ' ')

export const duracao = (desde: string, agora: number, comSegundos = false) => {
  const s = Math.max(0, Math.round((agora - Date.parse(desde)) / 1000))
  return s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min${comSegundos ? ` ${s % 60} s` : ''}` : `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`
}

const dia = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
export function diaDe(iso: string, comHora = false) {
  const d = new Date(iso)
  const dias = Math.round((dia(new Date()) - dia(d)) / 86_400_000)
  const nome = dias === 0 ? 'Hoje' : dias === 1 ? 'Ontem' : dias < 7 ? d.toLocaleDateString('pt-BR', { weekday: 'long' }).replace('-feira', '') : d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', ...(d.getFullYear() !== new Date().getFullYear() && { year: '2-digit' }) })
  const rotulo = nome[0].toUpperCase() + nome.slice(1)
  return comHora ? `${rotulo}, ${d.toLocaleTimeString('pt-BR', { hour: 'numeric', minute: '2-digit' })}` : rotulo
}
