import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { AgentEvent, DavidConversa, DavidDia, DemandaOrigem, DavidEvento, DavidStatus, DavidWs, NovaDavidConversa, Prompt, User } from '@studio/shared'
import * as claude from './agents/claude.ts'
import { gerar } from './apple-ia.ts'
import { EMAIL_TOOLS } from './claude-code-mcp.ts'
import { agentStatus, claudeEnv } from './connections.ts'
import { atividade, DAVID_TOOLS, type DavidCtx } from './david-tools.ts'
import * as demandas from './demandas/index.ts'
import * as email from './email.ts'
import { DATA_DIR, db } from './db.ts'
import { HttpError } from './http-error.ts'
import { checkImages } from './images.ts'
import { LOUSA_TOOLS } from './lousas.ts'
import { MEMORIA_TOOLS, memoriaPrompt } from './memoria.ts'
import { NAVEGADOR_TOOLS } from './navegador.ts'
import { SERVER, serveTools, type Tool, type ToolServer } from './studio-tools.ts'
import { listTerminals } from './terminal-sessions.ts'

// Pasta vazia de trabalho: o david lê os projetos pelas pastas extras, não escreve em lugar nenhum.
const DIR = path.join(DATA_DIR, 'david')
const MODEL_ID = /^[\w.[\]-]+$/

type Row = { id: string; user_id: string; title: string; model: string; status: DavidStatus; session_id: string | null; created_at: string; updated_at: string }

const toConversa = (r: Row): DavidConversa => ({ id: r.id, title: r.title, model: r.model, status: r.status, createdAt: r.created_at, updatedAt: r.updated_at })

db.prepare("UPDATE david_conversas SET status = 'interrupted' WHERE status = 'running'").run()

const sessions = new Map<string, claude.Session>()
const stopping = new Set<string>()
const pending = new Map<string, Prompt[]>()
const listeners = new Map<string, Set<(m: DavidWs) => void>>()

export function subscribe(id: string, fn: (m: DavidWs) => void) {
  const set = listeners.get(id) ?? new Set()
  set.add(fn)
  listeners.set(id, set)
  return () => set.delete(fn)
}
const emit = (id: string, m: DavidWs) => listeners.get(id)?.forEach((fn) => fn(m))

function getRow(user: User, id: string): Row {
  const r = db.prepare('SELECT * FROM david_conversas WHERE id = ? AND user_id = ?').get(id, user.id) as Row | undefined
  if (!r) throw new HttpError(404, 'Conversa não encontrada')
  return r
}

export function listConversas(user: User): DavidConversa[] {
  return (db.prepare('SELECT * FROM david_conversas WHERE user_id = ? ORDER BY updated_at DESC LIMIT 100').all(user.id) as Row[]).map(toConversa)
}

export const getConversa = (user: User, id: string) => toConversa(getRow(user, id))

export function listEventos(id: string): DavidEvento[] {
  const rows = db.prepare('SELECT seq, at, data FROM david_eventos WHERE conversa_id = ? ORDER BY seq').all(id) as { seq: number; at: string; data: string }[]
  return rows.map((r) => ({ seq: r.seq, at: r.at, event: JSON.parse(r.data) }))
}

function record(id: string, event: AgentEvent) {
  const seq = ((db.prepare('SELECT MAX(seq) AS n FROM david_eventos WHERE conversa_id = ?').get(id) as { n: number | null }).n ?? 0) + 1
  const at = new Date().toISOString()
  db.prepare('INSERT INTO david_eventos (conversa_id, seq, at, data) VALUES (?, ?, ?, ?)').run(id, seq, at, JSON.stringify(event))
  emit(id, { kind: 'evento', evento: { seq, at, event } })
}

function setStatus(r: Row, status: DavidStatus, sessionId?: string) {
  if (sessionId) db.prepare('UPDATE david_conversas SET session_id = ? WHERE id = ?').run(sessionId, r.id)
  db.prepare("UPDATE david_conversas SET status = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?").run(status, r.id)
  emit(r.id, { kind: 'conversa', conversa: toConversa(db.prepare('SELECT * FROM david_conversas WHERE id = ?').get(r.id) as Row) })
}

export async function createConversa(user: User, input: NovaDavidConversa): Promise<DavidConversa> {
  const text = input.text?.trim() ?? ''
  const images = checkImages(input.images)
  if (!text && !images.length) throw new HttpError(400, 'Escreva a mensagem')
  if (!MODEL_ID.test(input.model ?? '')) throw new HttpError(400, 'Modelo inválido')
  if (!(await agentStatus(user, 'claude')).connected) throw new HttpError(400, 'Conecte o Claude Code na tela Conexões antes de conversar')
  const id = randomUUID()
  const title = text.split('\n')[0].slice(0, 80) || 'Imagem'
  db.prepare("INSERT INTO david_conversas (id, user_id, title, model, status) VALUES (?, ?, ?, ?, 'running')").run(id, user.id, title, input.model)
  record(id, { type: 'user', text, ...(images.length ? { images } : {}) })
  run(user, getRow(user, id), { text, images })
  return getConversa(user, id)
}

function instructions(user: User, projetos: { name: string; folder: string }[]) {
  const agora = new Date()
  return [
    `Você é o david, o assistente central do david the studio de ${user.name}. Fale em português do Brasil, direto e curto, como um colega.`,
    `Agora é ${agora.toLocaleString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })}.`,
    'Você enxerga tudo: os projetos da Oficina (pode ler os arquivos), as demandas do OpenProject e do GitHub, os terminais da Oficina, o e-mail, os quadros e a memória.',
    `Projetos da Oficina:\n${projetos.map((p) => `- ${p.name}: ${p.folder}`).join('\n') || '- nenhum'}`,
    `Você não edita arquivos nem roda comandos. Para isso use as ferramentas do servidor "${SERVER}"; quando o pedido for mudar código, crie um terminal com abrir_na_oficina e mande o link.`,
    'Para "o que tenho para hoje": junte resumo_projetos (periodo ontem, para saber o que ficou pela metade), listar_demandas e listar_terminais. Para "o que fiz ontem": resumo_projetos.',
    'Comece pelo que ficou pela metade e pelo que vence primeiro. Use listas curtas, um projeto ou demanda por linha.',
    'Quando citar uma demanda, um terminal ou um quadro, ponha o link da tela do studio em Markdown, ex.: [#1287 Ajustar timeout](/demandas/1287) ou [abrir](/terminais?t=abc). Nunca invente links nem ids.',
    'Memória: quando a pessoa disser uma preferência ou um fato que vale para as próximas conversas, guarde com lembrar (uma frase curta) e avise numa linha. Se ela pedir para esquecer, use esquecer.',
    `O que você já sabe de ${user.name}:\n${memoriaPrompt(user.id)}`,
  ].join('\n\n')
}

async function run(user: User, r: Row, prompt: Prompt) {
  setStatus(r, 'running')
  let ok = false
  let session: claude.Session
  let tools: ToolServer | undefined
  try {
    fs.mkdirSync(DIR, { recursive: true })
    const { projects } = listTerminals(user)
    const owner = { id: user.id, admin: user.admin }
    const all: Tool<DavidCtx>[] = [
      ...DAVID_TOOLS,
      ...EMAIL_TOOLS.map((t): Tool<DavidCtx> => ({ ...t, run: (a) => t.run(a, owner) })),
      ...LOUSA_TOOLS.map((t): Tool<DavidCtx> => ({ ...t, run: (a) => t.run(a, { userId: user.id }) })),
      ...MEMORIA_TOOLS.map((t): Tool<DavidCtx> => ({ ...t, run: (a) => t.run(a, { userId: user.id, origem: 'david' }) })),
      ...(NAVEGADOR_TOOLS as Tool<DavidCtx>[]),
    ]
    // O macOS limita o caminho do socket a 104 caracteres; o uuid inteiro estourava dentro de Application Support.
    tools = await serveTools(`d-${r.id.slice(0, 8)}`, all, { user })
    session = claude.start({
      cwd: DIR,
      prompt,
      model: r.model,
      instructions: instructions(user, projects),
      resume: r.session_id,
      readOnly: true,
      extraDirs: projects.map((p) => p.folder).filter((f) => fs.existsSync(f)),
      mcp: { command: process.execPath, args: [tools.bridge, tools.socket] },
      env: claudeEnv(owner),
      onEvent: (e) => {
        if (e.type === 'result' && stopping.has(r.id)) e = { ...e, ok: false, error: 'parado por você' }
        record(r.id, e)
        if (e.type === 'start') setStatus(r, 'running', e.sessionId)
        if (e.type === 'result') ok = e.ok
      },
    })
  } catch (err) {
    tools?.close()
    record(r.id, { type: 'result', ok: false, durationMs: 0, turns: 0, error: String((err as Error)?.message ?? err) })
    return setStatus(r, 'error')
  }
  sessions.set(r.id, session)
  session.done
    .catch((err) => {
      if (!stopping.has(r.id)) record(r.id, { type: 'result', ok: false, durationMs: 0, turns: 0, error: String(err?.message ?? err) })
      ok = false
    })
    .then(() => {
      tools?.close()
      sessions.delete(r.id)
      const next = pending.get(r.id)
      pending.delete(r.id)
      if (stopping.delete(r.id)) return setStatus(r, 'interrupted')
      if (next) return run(user, getRow(user, r.id), { text: next.map((p) => p.text).join('\n\n'), images: next.flatMap((p) => p.images) })
      setStatus(r, ok ? 'idle' : 'error')
    })
}

export function sendMessage(user: User, id: string, input: string, imageIds?: string[]) {
  const text = input?.trim() ?? ''
  const images = checkImages(imageIds)
  if (!text && !images.length) throw new HttpError(400, 'Mensagem vazia')
  const r = getRow(user, id)
  const s = sessions.get(id)
  if (s && stopping.has(id)) throw new HttpError(409, 'O david está parando; mande de novo em instantes')
  const prompt = { text, images }
  record(id, { type: 'user', text, ...(images.length ? { images } : {}) })
  if (s?.send(prompt)) return
  if (s) pending.set(id, [...(pending.get(id) ?? []), prompt])
  else run(user, r, prompt)
}

export async function stopConversa(user: User, id: string) {
  getRow(user, id)
  const s = sessions.get(id)
  if (!s) throw new HttpError(409, 'O david não está rodando')
  stopping.add(id)
  pending.delete(id)
  await s.stop()
}

// Abrir cada e-mail é caro: só os recentes com cara de convite, e o resultado vale por alguns minutos.
const CONVITE_TTL_MS = 5 * 60_000
const PARECE_CONVITE = /convite|convidad|invitation|invite|reuni|meeting|atualizad|updated|evento|event/i
const convites = new Map<string, { at: number; value: DavidDia['convite'] }>()

async function proximoConvite(user: User): Promise<DavidDia['convite']> {
  const hit = convites.get(user.id)
  if (hit && Date.now() - hit.at < CONVITE_TTL_MS) return hit.value
  let best: DavidDia['convite'] = null
  const desde = Date.now() - 14 * 864e5
  for (const a of email.emailStatus(user).accounts) {
    try {
      const acc = email.account(user, a.id)
      const page = await email.listMessages(acc, { pasta: 'INBOX' })
      const candidatos = page.items.filter((m) => new Date(m.date).getTime() > desde && (m.hasAttachments || PARECE_CONVITE.test(m.subject))).slice(0, 8)
      for (const m of candidatos) {
        const inv = (await email.getMessage(acc, 'INBOX', m.uid, false)).invite
        if (!inv || inv.method !== 'convite' || new Date(inv.end ?? inv.start).getTime() < Date.now()) continue
        if (!best || inv.start < best.start) best = { title: inv.title, start: inv.start, allDay: inv.allDay, location: inv.location, link: inv.link, email: `/email?conta=${a.id}&uid=${m.uid}` }
      }
    } catch {}
  }
  convites.set(user.id, { at: Date.now(), value: best })
  return best
}

// Cartões "Seu dia" da tela inicial; origem não conectada só não aparece.
export async function dia(user: User): Promise<DavidDia> {
  const origens: DemandaOrigem[] = ['openproject', 'github']
  const [porOrigem, ontem, convite] = await Promise.all([
    Promise.all(
      origens.map(async (origem) => {
        try {
          const [abertas, hoje, atrasadas] = await Promise.all(
            [undefined, 'hoje', 'atrasadas'].map((prazo) => demandas.listDemandas(user, { origem, situacao: 'abertas', prazo: prazo as 'hoje' | undefined })),
          )
          return [{ origem: demandas.NOME[origem], abertas: abertas.total, vencendo: hoje.total + atrasadas.total }]
        } catch {
          return []
        }
      }),
    ),
    atividade(user, 'ontem'),
    proximoConvite(user),
  ])
  return {
    demandas: porOrigem.flat(),
    ontem: { projetos: ontem.ativos.filter((p) => p.commits).map((p) => p.name), commits: ontem.ativos.reduce((n, p) => n + p.commits, 0) },
    emails: email.inboxUnread(user.id),
    convite,
  }
}

// Duas frases sobre o dia, escritas pela IA da Apple a partir dos números da janelinha e dos e-mails importantes não lidos.
export async function resumoDoDia(user: User, d: DavidDia): Promise<{ texto: string | null }> {
  const importantes = db
    .prepare(
      `SELECT n.title, t.resumo FROM email_triagem t JOIN notifications n ON n.external_id = t.id AND n.source = 'email'
       WHERE n.user_id = ? AND n.read_at IS NULL AND t.categoria = 'importante' ORDER BY n.created_at DESC LIMIT 5`,
    )
    .all(user.id) as { title: string; resumo: string }[]
  const fatos = [
    ...d.demandas.map((x) => `${x.origem}: ${x.abertas} demandas abertas, ${x.vencendo} vencendo hoje ou atrasadas`),
    `${d.emails} e-mails não lidos`,
    ...importantes.map((e) => `e-mail importante de ${e.title}: ${e.resumo}`),
    d.convite ? `próximo compromisso: ${d.convite.title} em ${d.convite.start}` : 'sem compromissos na agenda',
    d.ontem.commits ? `ontem: ${d.ontem.commits} commits em ${d.ontem.projetos.join(', ')}` : '',
  ].filter(Boolean)
  const texto = await gerar(
    `Hoje é ${new Date().toLocaleString('pt-BR', { dateStyle: 'full', timeStyle: 'short' })}. Escreva em até duas frases curtas, em português do Brasil e falando direto com a pessoa, o que merece atenção hoje. Sem saudação, sem listar tudo: só o mais importante.`,
    fatos.join('\n'),
  )
  return { texto }
}

export function deleteConversa(user: User, id: string) {
  getRow(user, id)
  if (sessions.has(id)) throw new HttpError(409, 'Pare o david antes de apagar')
  db.prepare('DELETE FROM david_eventos WHERE conversa_id = ?').run(id)
  db.prepare('DELETE FROM david_conversas WHERE id = ?').run(id)
}
