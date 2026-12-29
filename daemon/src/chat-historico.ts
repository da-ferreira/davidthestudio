import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { ChatEvento } from '@studio/shared'
import { saveImage } from './images.ts'

// Lê a conversa no arquivo da sessão do Claude Code (JSONL), o mesmo que o terminal usa.
const MAX = 6000
const MAX_PATCH = 20_000

export const configDir = (env?: Record<string, string>) => env?.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), '.claude')

export function sessionPath(sessionId: string, env?: Record<string, string>) {
  const dir = path.join(configDir(env), 'projects')
  if (!fs.existsSync(dir)) return null
  for (const p of fs.readdirSync(dir)) {
    const file = path.join(dir, p, `${sessionId}.jsonl`)
    if (fs.existsSync(file)) return file
  }
  return null
}

export type Bloco = {
  type: string
  text?: string
  thinking?: string
  id?: string
  name?: string
  input?: unknown
  tool_use_id?: string
  is_error?: boolean
  content?: unknown
  source?: { type?: string; media_type?: string; data?: string }
}
type Hunk = { oldStart: number; newStart: number; lines: string[] }

const cortar = (s: string, max = MAX) => (s.length > max ? `${s.slice(0, max)}\n… (cortado)` : s)

// Entrada de Write/Edit pode ter o arquivo inteiro; a tela só precisa do começo.
const enxuto = (input: unknown): Record<string, unknown> =>
  Object.fromEntries(Object.entries((input ?? {}) as Record<string, unknown>).map(([k, v]) => [k, typeof v === 'string' ? cortar(v) : v !== null && typeof v === 'object' ? cortar(JSON.stringify(v), 2000) : v]))

export function textoDe(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return (content as Bloco[]).map((b) => (b.type === 'text' ? (b.text ?? '') : b.type === 'image' ? '[imagem]' : '')).filter(Boolean).join('\n')
}

function patchDe(result: unknown): string | undefined {
  const r = result as { structuredPatch?: Hunk[]; type?: string; content?: string } | null
  if (!r || typeof r !== 'object') return
  if (r.type === 'create' && typeof r.content === 'string') return cortar(`@@ -0,0 +1 @@\n${r.content.split('\n').map((l) => `+${l}`).join('\n')}`, MAX_PATCH)
  if (!Array.isArray(r.structuredPatch) || !r.structuredPatch.length) return
  return cortar(r.structuredPatch.map((h) => `@@ -${h.oldStart} +${h.newStart} @@\n${h.lines.join('\n')}`).join('\n'), MAX_PATCH)
}

export function doAssistente(uuid: string, at: string, content: unknown): ChatEvento[] {
  if (!Array.isArray(content)) return []
  return (content as Bloco[]).flatMap((b, i): ChatEvento[] => {
    const id = `${uuid}:${i}`
    if (b.type === 'text' && b.text?.trim() && b.text !== 'No response requested.') return [{ id, at, type: 'text', text: b.text }]
    if (b.type === 'thinking' && b.thinking?.trim()) return [{ id, at, type: 'pensamento', text: b.thinking }]
    if (b.type === 'tool_use') return [{ id, at, type: 'tool', tool: b.id!, name: b.name!, input: enxuto(b.input) }]
    return []
  })
}

export function dosResultados(uuid: string, at: string, content: unknown, result: unknown): ChatEvento[] {
  if (!Array.isArray(content)) return []
  return (content as Bloco[]).flatMap((b, i): ChatEvento[] =>
    b.type === 'tool_result' ? [{ id: `${uuid}:${i}`, at, type: 'tool_result', tool: b.tool_use_id!, error: !!b.is_error, output: cortar(textoDe(b.content)), patch: patchDe(result) }] : [],
  )
}

const tag = (s: string, nome: string) => s.match(new RegExp(`<${nome}>([\\s\\S]*?)</${nome}>`))?.[1]
const semCor = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, '').trim()

// O Claude Code guarda comandos (/, !) e avisos como mensagem da pessoa, com marcas próprias.
export function daPessoa(id: string, at: string, content: unknown): ChatEvento[] {
  const texto = textoDe(Array.isArray(content) ? (content as Bloco[]).filter((b) => b.type !== 'image') : content)
  if (/^<task-notification>|^<local-command-caveat>/.test(texto)) return []
  if (texto.startsWith('[Request interrupted')) return [{ id, at, type: 'aviso', text: 'Você interrompeu.' }]
  const comando = tag(texto, 'command-name')
  if (comando) return [{ id, at, type: 'user', text: `${comando} ${tag(texto, 'command-args')?.trim() ?? ''}`.trim() }]
  const out: ChatEvento[] = []
  const bash = tag(texto, 'bash-input')
  if (bash !== undefined) out.push({ id, at, type: 'user', text: `!${bash}` })
  const erro = semCor(tag(texto, 'bash-stderr') ?? '')
  const saida = [semCor(tag(texto, 'local-command-stdout') ?? tag(texto, 'bash-stdout') ?? ''), erro].filter(Boolean).join('\n')
  if (saida) out.push({ id: `${id}:s`, at, type: 'saida', text: cortar(saida) })
  if (out.length || /<(local-command-stdout|bash-stdout)>/.test(texto)) return out
  const images = Array.isArray(content) ? (content as Bloco[]).flatMap((b) => (b.type === 'image' && b.source?.data ? imagem(b.source.media_type!, b.source.data) : [])) : []
  const text = texto.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').replace(/<\/?pasted_content[^>]*>/g, '').trim()
  if (!text && !images.length) return []
  return [{ id, at, type: 'user', text, ...(images.length && { images }) }]
}

function imagem(tipo: string, data: string): string[] {
  try {
    return [saveImage(tipo, data)]
  } catch {
    return []
  }
}

type Linha = {
  type: string
  subtype?: string
  uuid?: string
  parentUuid?: string | null
  logicalParentUuid?: string | null
  timestamp?: string
  isSidechain?: boolean
  isMeta?: boolean
  isCompactSummary?: boolean
  isVisibleInTranscriptOnly?: boolean
  message?: { content?: unknown }
  toolUseResult?: unknown
  content?: unknown
  aiTitle?: string
  attachment?: { type: string; prompt?: unknown; commandMode?: string; source_uuid?: string }
}

const IGNORADAS = /^\{"type":"(api-|call-|atis|session-owner|file-history|last-prompt|queue|tools-used|mode|permission)/

function* linhas(file: string): Generator<Linha> {
  const buf = fs.readFileSync(file)
  for (let i = 0; i < buf.length; ) {
    let fim = buf.indexOf(10, i)
    if (fim < 0) fim = buf.length
    const inicio = buf.toString('latin1', i, Math.min(fim, i + 300))
    if (!IGNORADAS.test(inicio) && !inicio.includes('"isSidechain":true')) {
      try {
        yield JSON.parse(buf.toString('utf8', i, fim)) as Linha
      } catch {
        // Linha ainda sendo escrita.
      }
    }
    i = fim + 1
  }
}

export type Sessao = { eventos: ChatEvento[]; titulo: string | null; antes: Map<string, string | null> }

// antes: para cada mensagem da pessoa, o uuid da última mensagem anterior a ela (de onde a conversa volta).
export function lerSessao(file: string): Sessao {
  const pai = new Map<string, string | null>()
  const antes = new Map<string, string | null>()
  const blocos: { uuid: string | null; eventos: ChatEvento[] }[] = [{ uuid: null, eventos: [] }]
  let ultimo: string | null = null
  let folha: string | null = null
  let titulo: string | null = null
  for (const l of linhas(file)) {
    if (l.type === 'ai-title') titulo = l.aiTitle ?? titulo
    // Outras linhas (o título da cópia, por exemplo) têm uuid mas não fazem parte da árvore da conversa.
    if (!l.uuid || l.isSidechain || !/^(user|assistant|attachment|system)$/.test(l.type ?? '')) continue
    pai.set(l.uuid, l.parentUuid ?? l.logicalParentUuid ?? null)
    folha = l.uuid
    const at = l.timestamp ?? ''
    const atual = blocos.at(-1)!.eventos
    if (l.type === 'assistant') {
      atual.push(...doAssistente(l.uuid, at, l.message?.content))
      ultimo = l.uuid
    } else if (l.type === 'system' && l.subtype === 'compact_boundary') {
      atual.push({ id: l.uuid, at, type: 'aviso', text: 'O começo da conversa foi resumido para liberar contexto.' })
    } else if (l.type === 'system' && l.subtype === 'local_command') {
      atual.push(...daPessoa(l.uuid, at, l.content))
    } else if (l.type === 'attachment' && l.attachment?.type === 'queued_command' && l.attachment.commandMode === 'prompt') {
      atual.push(...daPessoa(l.attachment.source_uuid ?? l.uuid, at, l.attachment.prompt))
    } else if (l.type === 'user' && !l.isMeta && !l.isCompactSummary && !l.isVisibleInTranscriptOnly) {
      const c = l.message?.content
      const resultados = dosResultados(l.uuid, at, c, l.toolUseResult)
      if (resultados.length) atual.push(...resultados)
      else {
        const eventos = daPessoa(l.uuid, at, c)
        if (eventos.some((e) => e.type === 'user')) {
          antes.set(l.uuid, ultimo)
          blocos.push({ uuid: l.uuid, eventos })
        } else atual.push(...eventos)
      }
      ultimo = l.uuid
    }
  }
  // Voltar a conversa deixa no arquivo o ramo abandonado: fica só quem está no caminho até a última mensagem.
  const caminho = new Set<string>()
  let inteiro = false
  for (let u = folha; u && !caminho.has(u); u = pai.get(u) ?? null) {
    caminho.add(u)
    inteiro = pai.has(u)
  }
  // Se a cadeia se perde no meio, o que vem antes do ponto perdido entra todo.
  const primeiro = inteiro ? 0 : blocos.findIndex((b) => b.uuid && caminho.has(b.uuid))
  const ativos = blocos.filter((b, i) => !b.uuid || caminho.has(b.uuid) || i < primeiro)
  return { eventos: ativos.flatMap((b) => b.eventos), titulo, antes }
}
