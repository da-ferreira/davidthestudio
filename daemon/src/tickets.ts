import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import type { DemandaLink, AgentEvent, AgentKind, Ask, DocStage, NewTicket, Prompt, RepoDiff, Reply, Stage, Ticket, TicketDetail, TicketDocs, TicketEvent, TicketStatus, User, WsMessage } from '@studio/shared'
import * as claude from './agents/claude.ts'
import * as codex from './agents/codex.ts'
import { agentModels, agentStatus, claudeEnv, codexEnv, gitEnv } from './connections.ts'
import { CONTAINERS, containerName, homeMounts, taskMounts } from './containers.ts'
import { DATA_DIR, db } from './db.ts'
import * as g from './git.ts'
import { hasLinkedNodeModules, linkNodeModules } from './node-deps.ts'
import { HttpError } from './http-error.ts'
import { checkImages, IMAGES_DIR } from './images.ts'
import { notify } from './notifications.ts'
import * as demandas from './demandas/index.ts'
import * as term from './terminals.ts'
import { openTerminalDemandas } from './terminal-sessions.ts'
import { runTests, testableRepos, testsRunning } from './tests.ts'
import { isUnified, workspaceRepos, workspaceRoot } from './workspaces.ts'

const TASKS_DIR = path.join(DATA_DIR, 'tasks')
// A lista vem do agente (agentModels); aqui só barra o que não parece nome de modelo.
const MODEL_ID = /^[\w.[\]-]+$/
const DOC_STAGES: DocStage[] = ['spec', 'plan']
// Pasta dos documentos dentro da pasta da tarefa; fora dos repos, não entra em commit.
const DOCS_DIR = '.studio'
const DOC: Record<DocStage, { name: string; the: string; ready: string; approved: string }> = {
  spec: { name: 'spec', the: 'a spec', ready: 'pronta', approved: 'aprovada' },
  plan: { name: 'plano', the: 'o plano', ready: 'pronto', approved: 'aprovado' },
}
// Fora da pasta da tarefa: segredos não vão para o contexto do agente.
const SECRET = /^\.env|\.pem$|\.key$|^id_rsa|^id_ed25519/

type Row = {
  id: string
  workspace_id: string
  title: string
  description: string
  repos: string
  agent: AgentKind
  model: string
  status: TicketStatus
  branch: string
  task_dir: string
  session_id: string | null
  stage: Stage
  gates: string
  autonomous: number
  prs: string
  diff: string | null
  // repo -> commit de onde a worktree partiu
  bases: string
  pick_repos: number
  demanda: string | null
  created_by: string | null
  author: string | null
  created_at: string
}

type EventSummary = { durationMs: number | null; updatedAt: string }

const toTicket = (r: Row, summary: EventSummary): Ticket => ({
  id: r.id,
  workspaceId: r.workspace_id,
  title: r.title,
  description: r.description,
  repos: JSON.parse(r.repos),
  pickRepos: !!r.pick_repos,
  agent: r.agent,
  model: r.model,
  status: r.status,
  branch: r.branch,
  taskDir: r.task_dir,
  sessionId: r.session_id,
  stage: r.stage,
  gates: JSON.parse(r.gates),
  autonomous: !!r.autonomous,
  prs: JSON.parse(r.prs),
  demanda: r.demanda ? JSON.parse(r.demanda) : null,
  author: r.author,
  createdAt: r.created_at,
  durationMs: summary.durationMs,
  updatedAt: summary.updatedAt,
  terminal: term.hasTerminal(termKey(r.id)),
})

export const termKey = (id: string) => `ticket:${id}`

const SELECT = 'SELECT t.*, u.name AS author FROM tickets t LEFT JOIN users u ON u.id = t.created_by'

const listeners = new Map<string, Set<(m: WsMessage) => void>>()

export function subscribe(id: string, fn: (m: WsMessage) => void): () => void {
  if (!listeners.has(id)) listeners.set(id, new Set())
  listeners.get(id)!.add(fn)
  return () => listeners.get(id)?.delete(fn)
}

export function emit(id: string, m: WsMessage) {
  for (const fn of listeners.get(id) ?? []) fn(m)
}

// O daemon caiu no meio de uma execução: o processo do agente morreu junto.
db.prepare("UPDATE tickets SET status = 'interrupted' WHERE status IN ('running', 'waiting')").run()

const sessions = new Map<string, claude.Session>()
const asks = new Map<string, { ticket: string; ask: Ask; resolve: (r: Reply) => void }>()
// Mensagens que chegaram enquanto a sessão encerrava; viram um resume logo em seguida.
const pending = new Map<string, Prompt[]>()
const stopping = new Set<string>()

function getRow(id: string): Row {
  const row = db.prepare(`${SELECT} WHERE t.id = ?`).get(id) as Row | undefined
  if (!row) throw new HttpError(404, 'Ticket não encontrado')
  return row
}

export function listTickets(workspaceId: string): Ticket[] {
  const rows = db.prepare(`${SELECT} WHERE t.workspace_id = ? ORDER BY t.num DESC`).all(workspaceId) as Row[]
  const createdAt = new Map(rows.map((row) => [row.id, row.created_at]))
  const summaries = new Map<string, EventSummary>()
  const eventRows = db.prepare(
    'SELECT e.ticket_id, e.at, e.data FROM events e JOIN tickets t ON t.id = e.ticket_id WHERE t.workspace_id = ? ORDER BY e.ticket_id, e.seq',
  ).all(workspaceId) as { ticket_id: string; at: string; data: string }[]
  for (const event of eventRows) {
    const summary = summaries.get(event.ticket_id) ?? {
      durationMs: null,
      updatedAt: createdAt.get(event.ticket_id) ?? event.at,
    }
    if (event.at > summary.updatedAt) summary.updatedAt = event.at
    const parsed = JSON.parse(event.data) as AgentEvent
    if (parsed.type === 'result' && Number.isFinite(parsed.durationMs)) {
      summary.durationMs = (summary.durationMs ?? 0) + parsed.durationMs
    }
    summaries.set(event.ticket_id, summary)
  }
  return rows.map((row) => toTicket(row, summaries.get(row.id) ?? { durationMs: null, updatedAt: row.created_at }))
}

export function getTicket(id: string): Ticket {
  const row = getRow(id)
  const events = db.prepare('SELECT at, data FROM events WHERE ticket_id = ? ORDER BY seq').all(id) as { at: string; data: string }[]
  const summary: EventSummary = { durationMs: null, updatedAt: row.created_at }
  for (const event of events) {
    if (event.at > summary.updatedAt) summary.updatedAt = event.at
    const parsed = JSON.parse(event.data) as AgentEvent
    if (parsed.type === 'result' && Number.isFinite(parsed.durationMs)) {
      summary.durationMs = (summary.durationMs ?? 0) + parsed.durationMs
    }
  }
  return toTicket(row, summary)
}

export function listEvents(id: string): TicketEvent[] {
  const rows = db.prepare('SELECT seq, at, data FROM events WHERE ticket_id = ? ORDER BY seq').all(id) as {
    seq: number
    at: string
    data: string
  }[]
  return rows.map((r) => ({ seq: r.seq, at: r.at, event: JSON.parse(r.data) }))
}

export function getTicketDetail(id: string): TicketDetail {
  return { ...getTicket(id), events: listEvents(id) }
}

// Tickets cuja worktree desse repo ainda existe (a worktree some ao concluir ou descartar).
export function ticketsUsingRepo(workspaceId: string, repo: string): string[] {
  return listTickets(workspaceId)
    .filter((t) => t.repos.includes(repo) && fs.existsSync(path.join(t.taskDir, repo)))
    .map((t) => t.id)
}

// Tickets com worktree ainda de pé (não encerrados nem descartados).
export function openTickets(workspaceId: string): string[] {
  return listTickets(workspaceId)
    .filter((t) => t.status !== 'closed' && t.status !== 'discarded')
    .map((t) => t.id)
}

export function deleteTickets(workspaceId: string) {
  db.prepare('DELETE FROM events WHERE ticket_id IN (SELECT id FROM tickets WHERE workspace_id = ?)').run(workspaceId)
  db.prepare('DELETE FROM test_runs WHERE ticket_id IN (SELECT id FROM tickets WHERE workspace_id = ?)').run(workspaceId)
  db.prepare('DELETE FROM tickets WHERE workspace_id = ?').run(workspaceId)
}

function slugify(s: string) {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40)
    .replace(/-$/, '')
}

export async function createTicket(workspaceId: string, input: NewTicket, user: User): Promise<Ticket> {
  const root = workspaceRoot(workspaceId)
  const manifestRepos = workspaceRepos(workspaceId)
  const title = input.title?.trim()
  if (!title) throw new HttpError(400, 'Dê um título ao ticket')
  const images = checkImages(input.images)
  const agent = input.agent ?? 'claude'
  if (agent !== 'claude' && agent !== 'codex') throw new HttpError(400, 'Agente inválido')
  const model = agent === 'codex' ? (input.model ?? '').trim() : input.model
  if ((agent === 'claude' || model) && !MODEL_ID.test(model ?? '')) throw new HttpError(400, 'Modelo inválido')
  if (!(await agentStatus(user, agent)).connected) throw new HttpError(400, `Conecte o ${agent === 'codex' ? 'Codex' : 'Claude Code'} na tela Conexões antes de criar o ticket`)
  const demanda = input.demanda ? await demandas.demandaLink(user, input.demanda) : null
  if (input.terminal && agent !== 'claude') throw new HttpError(400, 'O terminal só abre com o Claude Code')
  const gates = DOC_STAGES.filter((st) => input.gates?.includes(st))
  const stage: Stage = input.sdd === false || input.terminal ? 'implement' : 'spec'
  let repos = [...new Set(input.repos ?? [])]
  // Sem repos escolhidos, o agente lê todos na spec e diz quais vai mexer; os outros saem ao aprovar.
  const pick = !repos.length
  if (pick) {
    if (stage !== 'spec') throw new HttpError(400, 'Escolha os repositórios ou ligue a spec para o agente decidir')
    repos = manifestRepos.filter((r) => fs.existsSync(path.join(root, r.name, '.git'))).map((r) => r.name)
    if (!repos.length) throw new HttpError(400, 'O workspace não tem repositórios clonados')
  }
  for (const name of repos) {
    const repo = manifestRepos.find((r) => r.name === name)
    if (!repo || !fs.existsSync(path.join(root, name, '.git'))) throw new HttpError(400, `Repositório ${name} não está disponível`)
  }

  // Contador do AUTOINCREMENT, não MAX(num): ticket apagado não pode ter o número reusado,
  // porque a branch studio/stu-N dele continua nos repos.
  const seq = db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'tickets'").get() as { seq: number } | undefined
  const num = (seq?.seq ?? 0) + 1
  const id = `STU-${num}`
  const branch = ['studio/' + id.toLowerCase(), slugify(title)].filter(Boolean).join('-')
  const taskDir = path.join(TASKS_DIR, id)
  if (fs.existsSync(taskDir)) throw new HttpError(409, `A pasta ${taskDir} já existe`)
  fs.mkdirSync(taskDir, { recursive: true })

  // Parte do origin atualizado, como um git pull antes de começar, sem mexer na pasta do repo.
  let env: Record<string, string> = {}
  try {
    env = gitEnv(user)
  } catch {}
  const created: string[] = []
  const bases: Record<string, string> = {}
  const warnings: string[] = []
  try {
    for (const name of repos) {
      const base = manifestRepos.find((r) => r.name === name)!.defaultBranch
      const fresh = await g.freshBase(path.join(root, name), base, env)
      if (fresh.error) warnings.push(`Não deu para atualizar ${name} do remote; o ticket partiu da cópia local de ${base}. ${fresh.error}`)
      await g.addWorktree(path.join(root, name), path.join(taskDir, name), branch, fresh.ref)
      created.push(name)
      bases[name] = await g.git(path.join(taskDir, name), ['rev-parse', 'HEAD'])
      await linkNodeModules(path.join(root, name), path.join(taskDir, name))
    }
  } catch (err) {
    for (const name of created) {
      await g.removeWorktree(path.join(root, name), path.join(taskDir, name))
      await g.git(path.join(root, name), ['branch', '-D', branch]).catch(() => {})
    }
    fs.rmSync(taskDir, { recursive: true, force: true })
    const stderr = (err as { stderr?: string }).stderr?.trim()
    throw new HttpError(400, stderr || 'Falha ao criar a worktree')
  }
  linkContext(root, taskDir, manifestRepos.map((r) => r.name))
  fs.mkdirSync(path.join(taskDir, DOCS_DIR))

  db.prepare(
    `INSERT INTO tickets (num, id, workspace_id, title, description, repos, agent, model, status, branch, task_dir, stage, gates, created_by, bases, pick_repos, autonomous, demanda)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'running', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(num, id, workspaceId, title, input.description?.trim() ?? '', JSON.stringify(repos), agent, model, branch, taskDir, stage, JSON.stringify(gates), user.id, JSON.stringify(bases), pick ? 1 : 0, input.autonomous ? 1 : 0, demanda && JSON.stringify(demanda))

  for (const text of warnings) record(id, { type: 'note', text })
  const t = getTicket(id)
  const text = firstPrompt(t)
  record(id, { type: 'user', text, ...(images.length ? { images } : {}) })
  // No terminal o pedido vira o primeiro prompt quando a tela do ticket abrir o Claude.
  if (input.terminal) setStatus(id, 'done')
  else run(t, { text, images })
  return getTicket(id)
}

// Contexto do workspace (CLAUDE.md, memória, skills) entra por symlink, então
// os caminhos citados nele continuam valendo dentro da pasta da tarefa.
export function linkContext(root: string, taskDir: string, repoNames: string[]) {
  for (const entry of fs.readdirSync(root)) {
    if (repoNames.includes(entry) || entry === 'workspace.json' || SECRET.test(entry)) continue
    fs.symlinkSync(path.join(root, contextTarget(root, entry)), path.join(taskDir, entry))
  }
}

// O Claude não resolve o @AGENTS.md de um CLAUDE.md que é symlink. No workspace
// unificado o CLAUDE.md aponta direto para o AGENTS.md, que tem o mesmo conteúdo.
function contextTarget(root: string, entry: string) {
  return entry === 'CLAUDE.md' && isUnified(root) ? 'AGENTS.md' : entry
}

export function record(id: string, event: AgentEvent) {
  const seq = ((db.prepare('SELECT MAX(seq) AS n FROM events WHERE ticket_id = ?').get(id) as { n: number | null }).n ?? 0) + 1
  const at = new Date().toISOString()
  db.prepare('INSERT INTO events (ticket_id, seq, at, data) VALUES (?, ?, ?, ?)').run(id, seq, at, JSON.stringify(event))
  emit(id, { kind: 'event', event: { seq, at, event } })
}

// Estados em que o ticket precisa da pessoa; viram notificação para quem criou.
const NOTIFY: Partial<Record<TicketStatus, string>> = {
  waiting: 'espera a sua resposta',
  approval: 'espera aprovação',
  done: 'terminou',
  error: 'parou com erro',
}

function setStatus(id: string, status: TicketStatus, sessionId?: string) {
  if (sessionId) db.prepare('UPDATE tickets SET session_id = ? WHERE id = ?').run(sessionId, id)
  const before = getRow(id)
  db.prepare('UPDATE tickets SET status = ? WHERE id = ?').run(status, id)
  const ticket = getTicket(id)
  emit(id, { kind: 'ticket', ticket })
  if (NOTIFY[status] && before.status !== status && before.created_by)
    notify(before.created_by, { source: 'studio', title: `${id} ${NOTIFY[status]}`, body: ticket.title, link: `/w/${ticket.workspaceId}/tickets/${id}` })
}

export function sendMessage(id: string, input: string, imageIds?: string[]) {
  const text = input?.trim() ?? ''
  const images = checkImages(imageIds)
  if (!text && !images.length) throw new HttpError(400, 'Mensagem vazia')
  const t = getTicket(id)
  assertOpen(t)
  assertNoTerminal(t)
  // O agente mexeria no código enquanto os testes rodam sobre ele.
  if (testsRunning(id)) throw new HttpError(409, 'Espere os testes terminarem ou pare-os')
  const s = sessions.get(id)
  if (s && stopping.has(id)) throw new HttpError(409, 'O agente está parando; mande de novo em instantes')
  const prompt = { text, images }
  record(id, { type: 'user', text, ...(images.length ? { images } : {}) })
  if (s?.send(prompt)) return
  if (s) pending.set(id, [...(pending.get(id) ?? []), prompt])
  else run(t, prompt, t.sessionId)
}

export async function stopTicket(id: string) {
  getRow(id)
  const s = sessions.get(id)
  if (!s) throw new HttpError(409, 'O agente não está rodando')
  stopping.add(id)
  pending.delete(id)
  await s.stop()
}

// Reaproveitada pela resposta humana (answerAsk) e pela aprovação automática do modo autônomo.
function resolveAsk(askId: string, reply: Reply) {
  const a = asks.get(askId)
  if (!a) return
  asks.delete(askId)
  record(a.ticket, { type: 'answer', id: askId, reply: { allow: !!reply.allow, answers: reply.answers } })
  a.resolve(reply)
  if (![...asks.values()].some((x) => x.ticket === a.ticket)) setStatus(a.ticket, 'running')
}

export function answerAsk(id: string, askId: string, reply: Reply) {
  const a = asks.get(askId)
  if (!a || a.ticket !== id) throw new HttpError(404, 'Essa pergunta não está mais aberta')
  resolveAsk(askId, reply)
}

function dropAsks(id: string) {
  for (const [askId, a] of asks) if (a.ticket === id) asks.delete(askId)
}

// Comandos que continuam pedindo aprovação mesmo no modo autônomo: commit, push e troca de
// branch são difíceis de desfazer ou afetam o remote, então ficam fora da aprovação automática.
const GIT_GUARD = /\bgit\b[^&;|\n]*\b(commit|push|checkout|switch)\b/
function isGitGuarded(ask: Ask): boolean {
  return ask.kind === 'permission' && ask.tool === 'Bash' && GIT_GUARD.test(ask.detail)
}

// Liga/desliga a qualquer momento, mesmo com o agente rodando; vale a partir do próximo
// pedido de ferramenta. Um pedido de permissão já pendente (fora da trava de git) resolve
// junto, então destrava um ticket parado em waiting sem precisar clicar em Permitir.
export function setAutonomous(id: string, on: boolean): Ticket {
  const t = getTicket(id)
  assertOpen(t)
  db.prepare('UPDATE tickets SET autonomous = ? WHERE id = ?').run(on ? 1 : 0, id)
  record(id, { type: 'note', text: `modo autônomo ${on ? 'ligado' : 'desligado'}` })
  emit(id, { kind: 'ticket', ticket: getTicket(id) })
  if (on) for (const [askId, a] of asks) if (a.ticket === id && a.ask.kind === 'permission' && !isGitGuarded(a.ask)) resolveAsk(askId, { allow: true })
  return getTicket(id)
}

const COMMIT_FILE = 'commit.md'
const COMMIT_MSG = `Ao terminar, escreva em ${DOCS_DIR}/${COMMIT_FILE} a mensagem de commit sugerida para o diff: uma linha só, no estilo e na língua dos commits recentes do repositório (git log). Se fizer novos ajustes, atualize.`

const STAGE_INSTRUCTIONS: Record<Stage, string> = {
  spec: [
    'Etapa atual: Spec. Não altere código nesta etapa.',
    'Leia o código e o contexto que precisar. Se faltar informação para decidir, pergunte com AskUserQuestion.',
    `Escreva a spec em ${DOCS_DIR}/spec.md, em português: objetivo, contexto, critérios de aceite verificáveis e o que fica fora do escopo.`,
    'Ao terminar, responda com um resumo curto. O humano vai aprovar a spec ou pedir ajustes.',
  ].join('\n'),
  plan: [
    `Etapa atual: Plano. A spec aprovada está em ${DOCS_DIR}/spec.md. Não altere código nesta etapa.`,
    `Escreva o plano em ${DOCS_DIR}/plan.md, em português, como checklist markdown (- [ ] passo), agrupado por repositório.`,
    'Todo passo precisa ser uma linha - [ ]: o studio mostra o progresso a partir delas.',
    'Cada passo pequeno e verificável; inclua os testes que vai criar ou rodar.',
    'Ao terminar, responda com um resumo curto. O humano vai aprovar o plano ou pedir ajustes.',
  ].join('\n'),
  implement: [
    `Etapa atual: Implementação. Se existir ${DOCS_DIR}/plan.md, siga o plano e marque cada passo como - [x] no arquivo ao concluir; se precisar desviar dele, avise.`,
    COMMIT_MSG,
  ].join('\n'),
  review: ['Etapa atual: Revisão. O humano está revisando o diff; faça só os ajustes que ele pedir.', COMMIT_MSG].join('\n'),
}

const PICK_REPOS = [
  'Os repositórios deste ticket ainda não estão definidos: todos os do workspace estão na pasta para você ler.',
  'Na spec, inclua uma seção "## Repositórios" listando, um por linha (- nome), só os que a implementação vai alterar.',
  'Ao aprovar a spec, o studio tira os outros da pasta.',
].join('\n')

const stageInstructions = (t: Ticket) => [STAGE_INSTRUCTIONS[t.stage], ...(t.pickRepos && t.stage === 'spec' ? [PICK_REPOS] : [])].join('\n')

// O Codex guarda as instruções da primeira etapa ao retomar a sessão e não aceita que uma mensagem as troque.
// Por isso a instrução fixa só aponta para a etapa, que vai no começo de cada mensagem do studio.
const CODEX_STAGES =
  'O ticket passa pelas etapas Spec, Plano, Implementação e Revisão. Cada mensagem do studio começa com um bloco [Etapa do studio] que define a etapa vigente e o que é permitido nela; siga sempre o bloco mais recente.'
// O Codex não tem como perguntar no meio do turno; as dúvidas vão para a spec e o humano responde em "Pedir ajuste".
const CODEX_DOUBTS = 'Não há como perguntar ao humano durante o turno: se faltar informação, termine a spec com uma seção "Dúvidas" listando as perguntas.'

const AUTONOMOUS_NOTE =
  'Modo autônomo ligado: você pode usar ferramentas sem esperar aprovação a cada passo. Continue usando AskUserQuestion sempre que precisar de uma decisão explícita do humano (escolha de design, algo ambíguo). Comandos git de commit, push ou troca de branch continuam pedindo aprovação.'

const linkedRepos = (t: Ticket) => t.repos.filter((r) => hasLinkedNodeModules(path.join(t.taskDir, r)))

function linkedNodeModules(t: Ticket) {
  const linked = linkedRepos(t)
  if (!linked.length) return []
  return [
    `O node_modules de ${linked.join(', ')} é um link para o do repositório principal. Se precisar mudar dependências, apague o link (rm node_modules) antes de instalar.`,
  ]
}

// O agente roda sempre com o login de quem criou o ticket; o resume depende disso.
function owner(t: Ticket) {
  const row = db.prepare('SELECT u.id, u.admin FROM tickets t JOIN users u ON u.id = t.created_by WHERE t.id = ?').get(t.id) as { id: string; admin: number }
  return { id: row.id, admin: !!row.admin }
}

const firstPrompt = (t: Ticket) => (t.description ? `# ${t.title}\n\n${t.description}` : t.title)

const baseInstructions = (t: Ticket) => [
  `Você está trabalhando no ticket ${t.id} do david the studio.`,
  `Os repositórios são as subpastas ${t.repos.map((r) => `${r}/`).join(', ')} da pasta atual, já prontos na branch ${t.branch}.`,
  `Todo arquivo de código fica dentro de uma dessas subpastas (ex.: ${t.repos[0]}/...); o que ficar na raiz da pasta atual não é versionado e se perde.`,
  'Não faça commit, push nem troque de branch: o studio faz isso depois que o humano revisar o diff.',
  ...linkedNodeModules(t),
]

// Ler um pacote pelo link cai no caminho real, fora da pasta da tarefa.
const extraDirs = (t: Ticket) => linkedRepos(t).map((r) => fs.realpathSync(path.join(t.taskDir, r, 'node_modules')))

function run(t: Ticket, prompt: Prompt, resume?: string | null) {
  const instructions = [
    ...baseInstructions(t),
    ...(t.autonomous && t.agent === 'claude' ? [AUTONOMOUS_NOTE] : []),
    t.agent === 'codex' ? CODEX_STAGES : stageInstructions(t),
  ].join('\n')
  const stage = [stageInstructions(t), ...(t.stage === 'spec' ? [CODEX_DOUBTS] : [])].join('\n')
  setStatus(t.id, 'running')

  let ok = false
  const common = {
    cwd: t.taskDir,
    prompt: t.agent === 'codex' ? { ...prompt, text: `[Etapa do studio]\n${stage}\n\n${prompt.text}` } : prompt,
    model: t.model,
    instructions,
    resume,
    writableDir: isDocStage(t.stage) ? path.join(t.taskDir, DOCS_DIR) : undefined,
    onEvent: (e: AgentEvent) => {
      if (e.type === 'result' && stopping.has(t.id)) e = { ...e, ok: false, error: 'parado por você' }
      record(t.id, e)
      if (e.type === 'start') setStatus(t.id, 'running', e.sessionId)
      if (e.type === 'result') ok = e.ok
    },
  }
  const env = t.agent === 'codex' ? codexEnv(owner(t)) : claudeEnv(owner(t))
  const container = CONTAINERS
    ? { name: containerName('ticket', t.id), mounts: [...taskMounts(t.taskDir, t.repos, workspaceRoot(t.workspaceId), true), ...homeMounts(env), { path: IMAGES_DIR, readOnly: true }] }
    : undefined
  const session = t.agent === 'codex' ? codex.start({ ...common, env, container, secretDirs: [workspaceRoot(t.workspaceId), t.taskDir] }) : claude.start({
    ...common,
    env,
    container,
    extraDirs: extraDirs(t),
    onAsk: (askId, ask, signal) => {
      // Lido na hora (não travado no início da sessão): ligar o modo autônomo pela tela
      // já vale para o próximo pedido, sem precisar reiniciar a sessão do agente.
      if (ask.kind === 'permission' && !isGitGuarded(ask) && getTicket(t.id).autonomous) return Promise.resolve({ allow: true })
      return new Promise((resolve) => {
        asks.set(askId, { ticket: t.id, ask, resolve })
        record(t.id, { type: 'ask', id: askId, ask })
        setStatus(t.id, 'waiting')
        signal.addEventListener('abort', () => asks.delete(askId) && resolve({ allow: false }))
      })
    },
  })
  sessions.set(t.id, session)

  session.done
    .catch((err) => {
      if (!stopping.has(t.id)) record(t.id, { type: 'result', ok: false, durationMs: 0, turns: 0, error: String(err?.message ?? err) })
      ok = false
    })
    .then(() => {
      sessions.delete(t.id)
      dropAsks(t.id)
      const next = pending.get(t.id)
      pending.delete(t.id)
      if (stopping.delete(t.id)) return setStatus(t.id, 'interrupted')
      if (next) return run(getTicket(t.id), joinPrompts(next), getTicket(t.id).sessionId)
      if (!ok) return setStatus(t.id, 'error')
      afterTurn(getTicket(t.id))
    })
}

export const joinPrompts = (ps: Prompt[]): Prompt => ({
  text: ps.map((p) => p.text).filter(Boolean).join('\n\n'),
  images: ps.flatMap((p) => p.images),
})

const isDocStage = (st: Stage): st is DocStage => st === 'spec' || st === 'plan'
const docPath = (t: Ticket, st: DocStage) => path.join(t.taskDir, DOCS_DIR, `${st}.md`)
// Cópia na raiz do workspace: fica depois que a pasta da tarefa é apagada.
const savedDocPath = (t: Ticket, st: DocStage) =>
  path.join(workspaceRoot(t.workspaceId), 'specs', [t.id, slugify(t.title)].filter(Boolean).join('-'), `${st}.md`)

function readDoc(t: Ticket, st: DocStage): string | null {
  for (const file of [docPath(t, st), savedDocPath(t, st)]) if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8')
  return null
}

function saveDocs(t: Ticket) {
  for (const st of DOC_STAGES) {
    if (!fs.existsSync(docPath(t, st))) continue
    fs.mkdirSync(path.dirname(savedDocPath(t, st)), { recursive: true })
    fs.copyFileSync(docPath(t, st), savedDocPath(t, st))
  }
}

function setStage(id: string, stage: Stage) {
  db.prepare('UPDATE tickets SET stage = ? WHERE id = ?').run(stage, id)
}

// O agente terminou o turno sem erro: decide se para para aprovação, avança ou só espera o humano.
function afterTurn(t: Ticket) {
  if (isDocStage(t.stage)) {
    if (!fs.existsSync(docPath(t, t.stage))) return setStatus(t.id, 'done')
    if (t.gates.includes(t.stage)) return setStatus(t.id, 'approval')
    if (t.stage === 'spec' && t.pickRepos)
      return narrowRepos(t).then(
        (repos) => {
          record(t.id, { type: 'note', text: `${DOC.spec.name} ${DOC.spec.ready}; segue sem aprovação, como configurado no ticket` })
          advance(getTicket(t.id), false, repos)
        },
        (err) => {
          record(t.id, { type: 'note', text: (err as Error).message })
          setStatus(t.id, 'approval')
        },
      )
    record(t.id, { type: 'note', text: `${DOC[t.stage].name} ${DOC[t.stage].ready}; segue sem aprovação, como configurado no ticket` })
    return advance(t, false)
  }
  if (t.stage === 'implement') setStage(t.id, 'review')
  setStatus(t.id, 'done')
  // Implementação ou ajuste pedido na revisão: o código mudou, então os testes rodam de novo.
  if (testableRepos(t).length) runTests(t.id)
}

// picked: repos que ficaram depois da spec; o agente precisa saber que os outros saíram da pasta.
function advance(t: Ticket, approved: boolean, picked?: string[]) {
  const from = t.stage as DocStage
  const to: Stage = from === 'spec' ? 'plan' : 'implement'
  saveDocs(t)
  setStage(t.id, to)
  const done = approved ? `foi ${DOC[from].approved}` : `está ${DOC[from].ready}`
  const repos = picked ? ` Os repositórios do ticket agora são só ${picked.map((r) => `${r}/`).join(', ')}; os outros saíram da pasta.` : ''
  const text =
    from === 'spec'
      ? `A spec ${done}.${repos} Agora escreva o plano em ${DOCS_DIR}/plan.md, com cada passo numa linha - [ ].`
      : `O plano ${done}. Pode implementar, dentro das pastas dos repositórios, marcando - [x] em cada passo concluído.`
  record(t.id, { type: 'user', text })
  run(getTicket(t.id), { text, images: [] }, t.sessionId)
}

function assertDocStage(stage: string): asserts stage is DocStage {
  if (!DOC_STAGES.includes(stage as DocStage)) throw new HttpError(400, 'Etapa inválida')
}

export async function approveDoc(id: string, stage: DocStage) {
  assertDocStage(stage)
  const t = getTicket(id)
  assertIdle(t)
  assertNoTerminal(t)
  if (t.stage !== stage) throw new HttpError(409, `O ticket não está na etapa de ${DOC[stage].name}`)
  if (!fs.existsSync(docPath(t, stage))) throw new HttpError(409, `O agente ainda não escreveu ${DOC[stage].the}`)
  const picked = stage === 'spec' && t.pickRepos ? await narrowRepos(t) : undefined
  record(id, { type: 'note', text: `${DOC[stage].name} ${DOC[stage].approved}; cópia salva em specs/ na raiz do workspace` })
  advance(getTicket(id), true, picked)
}

// Lê a seção "Repositórios" da spec: linhas "- nome" com nomes dos repos do ticket.
function specRepos(spec: string, candidates: string[]) {
  const lines = spec.split('\n')
  const start = lines.findIndex((l) => /^#+\s*reposit[óo]rios\b/i.test(l.trim()))
  if (start < 0) return []
  const found = new Set<string>()
  for (const line of lines.slice(start + 1)) {
    if (/^#+\s/.test(line.trim())) break
    const item = line.match(/^\s*(?:[-*]|\d+\.)\s+(?:\[.\]\s+)?(\S+)/)?.[1].replace(/[`*:,]/g, '').replace(/\/$/, '')
    if (item && candidates.includes(item)) found.add(item)
  }
  return candidates.filter((r) => found.has(r))
}

// Fica só com os repos que a spec escolheu: os outros perdem a worktree e a branch (ainda sem commits).
async function narrowRepos(t: Ticket) {
  const spec = fs.existsSync(docPath(t, 'spec')) ? fs.readFileSync(docPath(t, 'spec'), 'utf8') : ''
  const chosen = specRepos(spec, t.repos)
  if (!chosen.length)
    throw new HttpError(409, `A spec não diz quais repositórios mudar. Edite a seção "## Repositórios" (um "- nome" por linha, entre: ${t.repos.join(', ')}) ou peça ajuste ao agente.`)
  const root = workspaceRoot(t.workspaceId)
  const bases = JSON.parse(getRow(t.id).bases) as Record<string, string>
  for (const repo of t.repos.filter((r) => !chosen.includes(r))) {
    await g.removeWorktree(path.join(root, repo), path.join(t.taskDir, repo))
    await g.git(path.join(root, repo), ['branch', '-D', t.branch]).catch(() => {})
    delete bases[repo]
  }
  db.prepare('UPDATE tickets SET repos = ?, bases = ?, pick_repos = 0 WHERE id = ?').run(JSON.stringify(chosen), JSON.stringify(bases), t.id)
  record(t.id, { type: 'note', text: `repositórios do ticket, pela spec: ${chosen.join(', ')}` })
  emit(t.id, { kind: 'ticket', ticket: getTicket(t.id) })
  return chosen
}

export function suggestedCommit(id: string): string | null {
  const file = path.join(getTicket(id).taskDir, DOCS_DIR, COMMIT_FILE)
  if (!fs.existsSync(file)) return null
  return fs.readFileSync(file, 'utf8').split('\n').map((l) => l.trim()).find(Boolean) ?? null
}

export function getDocs(id: string): TicketDocs {
  const t = getTicket(id)
  return { spec: readDoc(t, 'spec'), plan: readDoc(t, 'plan') }
}

// Só o documento da etapa atual é editável; os anteriores já foram aprovados.
export function editDoc(id: string, stage: DocStage, content: string) {
  assertDocStage(stage)
  const t = getTicket(id)
  assertIdle(t)
  if (t.stage !== stage) throw new HttpError(409, `Não dá mais para editar ${DOC[stage].the}`)
  if (!content?.trim()) throw new HttpError(400, 'O texto não pode ficar vazio')
  fs.writeFileSync(docPath(t, stage), content.endsWith('\n') ? content : content + '\n')
  record(id, { type: 'note', text: `você editou ${DOC[stage].the}` })
  if (t.gates.includes(stage)) setStatus(id, 'approval')
}

const exec = promisify(execFile)

const isClosed = (t: Ticket) => t.status === 'closed' || t.status === 'discarded'

function assertOpen(t: Ticket) {
  if (isClosed(t)) throw new HttpError(409, 'O ticket está encerrado')
}

// Duas pontas na mesma sessão do Claude se atropelariam.
function assertNoTerminal(t: Ticket) {
  if (t.terminal) throw new HttpError(409, 'O ticket está aberto no terminal; feche o terminal para usar o chat')
}

function adoptTerminalSession(id: string) {
  const current = term.takeSession(termKey(id))
  if (current) db.prepare('UPDATE tickets SET session_id = ? WHERE id = ?').run(current, id)
}

// Se o daemon fechou com o terminal aberto, a troca de conversa precisa entrar antes de o agente voltar a rodar.
export function adoptTerminalSessions() {
  for (const { id } of db.prepare('SELECT id FROM tickets').all() as { id: string }[]) adoptTerminalSession(id)
}

// Abre o Claude interativo na pasta da tarefa, retomando a sessão do ticket. Se já está aberto, só devolve a chave.
export function ticketTerminal(id: string, size: term.Size): string {
  const key = termKey(id)
  if (term.hasTerminal(key)) return key
  adoptTerminalSession(id)
  const t = getTicket(id)
  assertOpen(t)
  if (t.agent !== 'claude') throw new HttpError(409, 'O terminal só abre em tickets do Claude Code')
  if (sessions.has(id) || t.status === 'running' || t.status === 'waiting') throw new HttpError(409, 'O agente está rodando pela tela; pare-o ou espere ele terminar para abrir o terminal')
  if (testsRunning(id)) throw new HttpError(409, 'Espere os testes terminarem ou pare-os')
  const env = claudeEnv(owner(t))
  const resume = t.sessionId && term.sessionExists(t.sessionId, env) ? t.sessionId : null
  const sessionId = resume ?? randomUUID()
  const args = [
    ...(resume ? ['--resume', resume] : ['--session-id', sessionId]),
    '--model', t.model,
    '--append-system-prompt', [...baseInstructions(t), ...(isDocStage(t.stage) ? [stageInstructions(t)] : [])].join('\n'),
    ...extraDirs(t).flatMap((d) => ['--add-dir', d]),
    // Ticket criado para o terminal: o pedido escrito na tela é a primeira mensagem.
    ...(t.sessionId ? [] : [firstPrompt(t)]),
  ]
  term.openTerminal(key, {
    cwd: t.taskDir,
    env,
    args,
    onExit: () => {
      adoptTerminalSession(id)
      record(id, { type: 'note', text: 'terminal fechado' })
      emit(id, { kind: 'ticket', ticket: getTicket(id) })
    },
    onAttention: (a) => notify(owner(t).id, { source: 'studio', title: a.message, body: `${id} ${t.title}`, link: `/terminais?t=${id}` }),
  }, size)
  if (sessionId !== t.sessionId) db.prepare('UPDATE tickets SET session_id = ? WHERE id = ?').run(sessionId, id)
  record(id, { type: 'note', text: resume ? 'terminal aberto, continuando a sessão do ticket' : 'terminal aberto' })
  emit(id, { kind: 'ticket', ticket: getTicket(id) })
  return key
}

export function assertIdle(t: Ticket) {
  assertOpen(t)
  if (t.status === 'running' || t.status === 'waiting') throw new HttpError(409, 'Pare o agente ou espere ele terminar antes')
}

function baseBranchOf(t: Ticket, repo: string) {
  return workspaceRepos(t.workspaceId).find((r) => r.name === repo)?.defaultBranch ?? 'main'
}

// Compara com o commit de onde o ticket partiu: se a base andar (inclusive com o merge do
// próprio PR), o diff continua mostrando só o trabalho do ticket. Tickets antigos não têm.
async function baseCommit(t: Ticket, repo: string, dir: string) {
  const bases = JSON.parse(getRow(t.id).bases) as Record<string, string>
  return bases[repo] ?? g.forkPoint(dir, baseBranchOf(t, repo))
}

export async function getDiff(id: string): Promise<RepoDiff[]> {
  const t = getTicket(id)
  const saved = getRow(id).diff
  if (saved) return JSON.parse(saved)
  return Promise.all(
    t.repos.map(async (repo) => {
      const dir = path.join(t.taskDir, repo)
      const baseBranch = baseBranchOf(t, repo)
      const base = await baseCommit(t, repo, dir)
      const [files, uncommitted, commits, unpushed] = await Promise.all([
        g.worktreeDiff(dir, base),
        g.changedFiles(dir),
        g.commitsSince(dir, base),
        g.unpushedCount(dir, t.branch, base),
      ])
      return { repo, base: baseBranch, files, uncommitted, commits, unpushed, pr: t.prs[repo] ?? null }
    }),
  )
}

// O modelo que rodou de fato: o evento start guarda o nome resolvido (ex.: claude-opus-5-5), não o apelido.
async function coAuthor(t: Ticket) {
  const started = listEvents(t.id).map((e) => e.event).filter((e) => e.type === 'start')
  const model = started.at(-1)?.model || t.model
  if (t.agent === 'claude') {
    const m = model?.match(/^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/)
    const name = m ? `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ''}` : model
    return `Claude${name ? ` ${name}` : ''} <noreply@anthropic.com>`
  }
  let name: string | undefined = model
  try {
    const list = await agentModels(owner(t), 'codex')
    name = model ? (list.find((x) => x.id === model)?.label ?? model) : list[0]?.label.match(/\((.+)\)$/)?.[1]
  } catch {}
  return `Codex${name ? ` ${name}` : ''} <noreply@openai.com>`
}

// Commit no nome de quem aprovou (usuário do studio) e o agente como coautor.
export async function commitTicket(id: string, input: string, user: User) {
  const t = getTicket(id)
  assertIdle(t)
  const subject = input?.trim()
  if (!subject) throw new HttpError(400, 'Escreva a mensagem do commit')
  const message = `${subject}\n\nTicket ${t.id} do david the studio.\n\nCo-Authored-By: ${await coAuthor(t)}`

  const dirs = t.repos.map((repo) => ({ repo, dir: path.join(t.taskDir, repo) }))
  const toCommit: typeof dirs = []
  for (const d of dirs) {
    if (!(await g.changedFiles(d.dir))) continue
    await g.git(d.dir, ['add', '-A'])
    const secrets = (await g.git(d.dir, ['diff', '--cached', '--name-only'])).split('\n').filter((f) => SECRET.test(path.basename(f)))
    if (secrets.length) {
      await g.git(d.dir, ['reset', '-q'])
      throw new HttpError(400, 'Há arquivos que parecem segredos; tire-os antes de commitar', secrets.map((f) => `${d.repo}/${f}`))
    }
    toCommit.push(d)
  }
  if (!toCommit.length) throw new HttpError(400, 'Não há mudanças para commitar')
  for (const d of toCommit) {
    await g.git(d.dir, ['commit', '-q', '-m', message], {
      GIT_AUTHOR_NAME: user.name,
      GIT_AUTHOR_EMAIL: user.email,
      GIT_COMMITTER_NAME: user.name,
      GIT_COMMITTER_EMAIL: user.email,
    })
    const sha = await g.git(d.dir, ['rev-parse', '--short', 'HEAD'])
    record(id, { type: 'note', text: `commit ${sha} em ${d.repo}: ${subject}` })
  }
}

// Um PR por repo com commits. Se o PR já existe, só sobe os commits novos.
export async function openPrs(id: string, user: User) {
  const t = getTicket(id)
  assertIdle(t)
  const env = gitEnv(user)
  const prs = { ...t.prs }
  const opened: string[] = []
  let acted = 0
  for (const repo of t.repos) {
    const dir = path.join(t.taskDir, repo)
    const baseBranch = baseBranchOf(t, repo)
    const base = await baseCommit(t, repo, dir)
    const unpushed = await g.unpushedCount(dir, t.branch, base)
    if (!(await g.commitsSince(dir, base)).length || (!unpushed && prs[repo])) continue
    if (!(await g.remoteUrl(dir))) throw new HttpError(400, `${repo} não tem remote origin`)
    if (unpushed) {
      try {
        await g.git(dir, ['push', '-q', '-u', 'origin', t.branch], env)
      } catch (err) {
        throw new HttpError(400, `Falha no push de ${repo}`, [(err as { stderr?: string }).stderr?.trim() || String(err)])
      }
    }
    acted++
    if (prs[repo]) {
      record(id, { type: 'note', text: `push em ${repo}; o PR foi atualizado`, url: prs[repo] })
      continue
    }
    const docs = getDocs(id)
    const body = [
      t.description,
      docs.spec && `## Spec\n\n${docs.spec.trim()}`,
      docs.plan && `## Plano\n\n${docs.plan.trim()}`,
      t.demanda && `Demanda no ${demandas.NOME[demandas.origem(t.demanda.id)]}: ${t.demanda.url}`,
      `Ticket ${t.id} do david the studio, feito com ${t.agent === 'codex' ? 'Codex' : 'Claude Code'}.`,
    ]
      .filter(Boolean)
      .join('\n\n')
    try {
      const { stdout } = await exec('gh', ['pr', 'create', '--base', baseBranch, '--head', t.branch, '--title', t.title, '--body', body], {
        cwd: dir,
        env: { ...process.env, ...env, GH_PROMPT_DISABLED: '1' },
      })
      prs[repo] = stdout.trim().split('\n').pop()!
    } catch (err) {
      const e = err as { code?: string; stderr?: string }
      if (e.code === 'ENOENT') throw new HttpError(400, 'O GitHub CLI (gh) não está instalado')
      throw new HttpError(400, `Falha ao abrir o PR de ${repo}`, [e.stderr?.trim() || String(err)])
    } finally {
      db.prepare('UPDATE tickets SET prs = ? WHERE id = ?').run(JSON.stringify(prs), id)
    }
    record(id, { type: 'note', text: `PR aberto em ${repo}`, url: prs[repo] })
    opened.push(repo)
  }
  if (!acted) throw new HttpError(400, 'Nada para enviar: commite as mudanças primeiro')
  if (t.demanda && opened.length) {
    const lines = opened.map((repo) => `- ${repo}: ${prs[repo]}`).join('\n')
    const label = t.demanda.label ?? `#${t.demanda.id}`
    // Com a conta de quem abriu o PR; se falhar, o PR continua aberto e o aviso fica no log.
    await demandas
      .addDemandaComment(user, t.demanda.id, `${opened.length > 1 ? 'PRs abertos' : 'PR aberto'} pelo david the studio (ticket ${t.id}):\n\n${lines}`)
      .then(() => record(id, { type: 'note', text: `Link do PR comentado na demanda ${label}`, url: t.demanda!.url }))
      .catch((err) => record(id, { type: 'note', text: `Não deu para comentar o PR na demanda ${label}: ${err instanceof Error ? err.message : err}` }))
  }
  emit(id, { kind: 'ticket', ticket: getTicket(id) })
}

// Grava o diff e remove as worktrees; a branch fica no repo. Com mudanças não
// commitadas ou commits sem push, só encerra se o humano escolheu descartar.
export async function closeTicket(id: string, discard: boolean) {
  const t = getTicket(id)
  assertIdle(t)
  if (t.terminal) throw new HttpError(409, 'Feche o terminal antes de encerrar o ticket')
  if (testsRunning(id)) throw new HttpError(409, 'Pare os testes antes de encerrar')
  const diffs = await getDiff(id)
  const reasons = diffs.flatMap((d) => [
    ...(d.uncommitted ? [`${d.repo}: ${d.uncommitted} arquivo(s) sem commit`] : []),
    ...(d.unpushed ? [`${d.repo}: ${d.unpushed} commit(s) sem push`] : []),
  ])
  if (reasons.length && !discard) throw new HttpError(409, 'Há trabalho que seria perdido', reasons)

  db.prepare('UPDATE tickets SET diff = ? WHERE id = ?').run(JSON.stringify(diffs), id)
  // De novo ao encerrar: o plano ganhou os passos marcados durante a implementação.
  saveDocs(t)
  const root = workspaceRoot(t.workspaceId)
  for (const repo of t.repos) await g.removeWorktree(path.join(root, repo), path.join(t.taskDir, repo))
  // Só sobram os symlinks do contexto; rmSync não segue symlink.
  fs.rmSync(t.taskDir, { recursive: true, force: true })
  const status = reasons.length ? 'discarded' : 'closed'
  record(id, {
    type: 'note',
    text: `${status === 'closed' ? 'ticket concluído' : 'ticket descartado'}; worktrees removidas, a branch ${t.branch} fica`,
  })
  setStatus(id, status)
}

// Tickets não encerrados que já usaram o terminal; aparecem na tela de Terminais, na pasta do workspace.
export function terminalTickets() {
  const rows = db.prepare(
    `SELECT t.id, t.workspace_id, t.title, t.demanda, w.path AS folder,
       (SELECT max(e.at) FROM events e WHERE e.ticket_id = t.id AND json_extract(e.data, '$.text') LIKE 'terminal %') AS used_at
     FROM tickets t JOIN workspaces w ON w.id = t.workspace_id
     WHERE t.status NOT IN ('closed', 'discarded')`,
  ).all() as { id: string; workspace_id: string; title: string; demanda: string | null; folder: string; used_at: string | null }[]
  return rows
    .filter((r) => r.used_at || term.hasTerminal(termKey(r.id)))
    .map((r) => ({
      id: r.id,
      workspaceId: r.workspace_id,
      title: r.title,
      folder: r.folder,
      demanda: r.demanda ? (JSON.parse(r.demanda) as DemandaLink) : null,
      running: term.hasTerminal(termKey(r.id)),
      updatedAt: r.used_at ?? new Date().toISOString(),
    }))
}

export const stopTicketTerminal = (id: string) => term.kill(termKey(id))

// Para a lista de demandas: onde há um Claude rodando agora, com uma descrição curta de cada um.
export function activeDemandas(): Record<string, string[]> {
  const out: Record<string, string[]> = {}
  const add = (demanda: string, what: string) => (out[demanda] ??= []).push(what)
  for (const d of openTerminalDemandas()) add(d, 'terminal aberto')
  const rows = db.prepare("SELECT id, status, json_extract(demanda, '$.id') AS demanda FROM tickets WHERE demanda IS NOT NULL").all() as { id: string; status: TicketStatus; demanda: string | number }[]
  for (const r of rows) {
    if (term.hasTerminal(termKey(r.id))) add(String(r.demanda), `${r.id} aberto no terminal`)
    else if (r.status === 'running' || r.status === 'waiting') add(String(r.demanda), `${r.id} com o agente rodando`)
  }
  return out
}
