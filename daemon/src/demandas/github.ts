import type { Demanda, DemandaActivity, DemandaCreateOptions, DemandaDetail, DemandaEditOptions, DemandaLink, DemandaPage, DemandaPatch, DemandaPerson, DemandaQuery, DemandaRef, DemandasMeta, DemandaStatus, GithubKanbans, NewDemanda } from '@studio/shared'
import { githubApiToken } from '../connections.ts'
import { db } from '../db.ts'
import { HttpError } from '../http-error.ts'
import { resumirAviso } from '../apple-ia.ts'
import { exists, notify, readHere, refresh, syncRead } from '../notifications.ts'

// Demandas dos kanbans do GitHub (Projects v2). O id na tela é "gh-" + id do item no board.
type Owner = { id: string; admin: boolean }

const PREFIX = 'gh-'
export const isGithubId = (id: string) => id.startsWith(PREFIX)

function itemId(id: string) {
  const v = id.slice(PREFIX.length)
  if (!isGithubId(id) || !/^PVTI_[\w-]+$/.test(v)) throw new HttpError(404, 'Demanda não encontrada')
  return v
}

async function request(user: Owner, url: string, init?: { method?: string; body?: unknown }) {
  const token = await githubApiToken(user)
  try {
    return await fetch(url, {
      method: init?.method ?? 'GET',
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/vnd.github+json',
        'user-agent': 'david-the-studio',
        'x-github-api-version': '2022-11-28',
        ...(init?.body !== undefined && { 'content-type': 'application/json' }),
      },
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(20_000),
    })
  } catch {
    throw new HttpError(502, 'Não foi possível falar com o GitHub')
  }
}

const REFUSED = 'O GitHub recusou o token; troque em Conexões'

async function rest<T>(user: Owner, path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const res = await request(user, `https://api.github.com${path}`, init)
  if (res.status === 401) throw new HttpError(400, REFUSED)
  const text = await res.text()
  const data = text ? (JSON.parse(text) as T & { message?: string }) : null
  if (!res.ok) throw new HttpError(res.status === 404 ? 404 : 400, data?.message ? `GitHub: ${data.message}` : `O GitHub respondeu ${res.status}`)
  return data as T
}

async function gql<T>(user: Owner, query: string, variables: Record<string, unknown> = {}): Promise<T> {
  const res = await request(user, 'https://api.github.com/graphql', { method: 'POST', body: { query, variables } })
  if (res.status === 401) throw new HttpError(400, REFUSED)
  const data = (await res.json().catch(() => null)) as { data?: T | null; errors?: { type?: string; message: string }[] } | null
  const errors = data?.errors ?? []
  const scopes = errors.find((e) => e.type === 'INSUFFICIENT_SCOPES')
  if (scopes) {
    const need = scopes.message.match(/scopes: \[([^\]]*)\]/)?.[1].replace(/'/g, '') || 'project'
    throw new HttpError(400, `O token do GitHub não tem o escopo ${need}: gere um token com ele e salve em Conexões`)
  }
  // Erro em parte da resposta (ex.: uma organização com SAML) não derruba o resto.
  if (!data?.data || (errors.length && errors.some((e) => e.type === 'NOT_FOUND' || !e.type))) {
    const e = errors[0]
    throw new HttpError(e?.type === 'NOT_FOUND' ? 404 : 400, e ? `GitHub: ${e.message}` : `O GitHub respondeu ${res.status}`)
  }
  return data.data
}

// --- Kanbans escolhidos em Conexões ---

export async function listKanbans(user: Owner): Promise<GithubKanbans> {
  const r = await gql<{
    viewer: { organizations: { nodes: ({ login: string; projectsV2: { nodes: ({ id: string; title: string; url: string; closed: boolean } | null)[] } } | null)[] } }
  }>(user, `{ viewer { organizations(first: 100) { nodes { login projectsV2(first: 100, orderBy: { field: TITLE, direction: ASC }) { nodes { id title url closed } } } } } }`)
  const chosen = new Set(selectedIds(user))
  return {
    orgs: r.viewer.organizations.nodes
      .filter((o) => !!o)
      .map((o) => ({
        login: o.login,
        kanbans: o.projectsV2.nodes
          .filter((p) => !!p && (!p.closed || chosen.has(p.id)))
          .map((p) => ({ id: p!.id, title: p!.title, url: p!.url, selected: chosen.has(p!.id) })),
      }))
      .filter((o) => o.kanbans.length),
  }
}

export async function saveKanbans(user: Owner, ids: string[]): Promise<GithubKanbans> {
  const all = (await listKanbans(user)).orgs.flatMap((o) => o.kanbans)
  const keep = all.filter((k) => ids.includes(k.id))
  db.transaction(() => {
    db.prepare('DELETE FROM github_kanbans WHERE user_id = ?').run(user.id)
    for (const k of keep) db.prepare('INSERT INTO github_kanbans (user_id, project_id, title) VALUES (?, ?, ?)').run(user.id, k.id, k.title)
  })()
  forget(user)
  return listKanbans(user)
}

const selectedIds = (user: Owner) => (db.prepare('SELECT project_id FROM github_kanbans WHERE user_id = ? ORDER BY title').all(user.id) as { project_id: string }[]).map((r) => r.project_id)

// --- Boards e itens ---

type Option = { id: string; name: string; color: string; description?: string }
type Field = { id: string; name: string; dataType: string; options?: Option[] }
type Person = { login: string; name?: string | null }
type Content = {
  __typename: 'Issue' | 'PullRequest' | 'DraftIssue'
  id: string
  title: string
  number?: number
  url?: string
  state?: 'OPEN' | 'CLOSED' | 'MERGED'
  createdAt: string
  updatedAt: string
  author?: Person | null
  creator?: Person | null
  assignees: { nodes: Person[] }
  repository?: { name: string; nameWithOwner: string }
  viewerSubscription?: 'SUBSCRIBED' | 'UNSUBSCRIBED' | 'IGNORED' | null
}
type FieldValue = { name?: string; optionId?: string; date?: string; field?: { id: string; name: string } }
type Item = {
  id: string
  type: 'ISSUE' | 'PULL_REQUEST' | 'DRAFT_ISSUE' | 'REDACTED'
  isArchived: boolean
  createdAt: string
  updatedAt: string
  fieldValues: { nodes: FieldValue[] }
  content: Content | null
}
type Project = { id: string; title: string; url: string; viewerCanUpdate: boolean; fields: { nodes: Field[] } }
type Board = Project & { items: Item[] }

const FIELDS = `fields(first: 50) { nodes { ... on ProjectV2FieldCommon { id name dataType } ... on ProjectV2SingleSelectField { options { id name color description } } } }`
const PERSON_FIELDS = `assignees(first: 10) { nodes { login name } }`
const ISSUE_LIKE = `id number title url state createdAt updatedAt author { login } ${PERSON_FIELDS} repository { name nameWithOwner } viewerSubscription`
const ITEM = `id type isArchived createdAt updatedAt
  fieldValues(first: 30) { nodes {
    ... on ProjectV2ItemFieldSingleSelectValue { name optionId field { ... on ProjectV2FieldCommon { id name } } }
    ... on ProjectV2ItemFieldDateValue { date field { ... on ProjectV2FieldCommon { id name } } }
  } }
  content {
    __typename
    ... on DraftIssue { id title createdAt updatedAt creator { login } ${PERSON_FIELDS} }
    ... on Issue { ${ISSUE_LIKE} }
    ... on PullRequest { ${ISSUE_LIKE} }
  }`

const BOARD_TTL_MS = 60_000
const boards = new Map<string, { at: number; board: Board }>()
const viewers = new Map<string, string>()
const forget = (user: Owner) => {
  for (const k of boards.keys()) if (k.startsWith(`${user.id}|`)) boards.delete(k)
}

async function loadBoard(user: Owner, projectId: string): Promise<Board> {
  const key = `${user.id}|${projectId}`
  const hit = boards.get(key)
  if (hit && Date.now() - hit.at < BOARD_TTL_MS) return hit.board
  let board: Board | null = null
  let after: string | null = null
  do {
    const r: {
      viewer: { login: string }
      node: (Project & { items: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: Item[] } }) | null
    } = await gql(
      user,
      `query($id: ID!, $after: String) { viewer { login } node(id: $id) { ... on ProjectV2 { id title url viewerCanUpdate ${FIELDS}
        items(first: 100, after: $after) { pageInfo { hasNextPage endCursor } nodes { ${ITEM} } } } } }`,
      { id: projectId, after },
    )
    if (!r.node) throw new HttpError(404, 'Kanban não encontrado no GitHub; revise a escolha em Conexões')
    viewers.set(user.id, r.viewer.login)
    board ??= { ...r.node, items: [] }
    board.items.push(...r.node.items.nodes)
    after = r.node.items.pageInfo.hasNextPage ? r.node.items.pageInfo.endCursor : null
  } while (after)
  boards.set(key, { at: Date.now(), board })
  return board
}

async function loadBoards(user: Owner) {
  const ids = selectedIds(user)
  if (!ids.length) throw new HttpError(400, 'Escolha os kanbans do GitHub na tela Conexões')
  return Promise.all(ids.map((id) => loadBoard(user, id)))
}

// Campos com papel conhecido, pelo nome que os boards costumam usar.
const ROLES = {
  status: (f: Field) => f.dataType === 'SINGLE_SELECT' && /^status$/i.test(f.name),
  priority: (f: Field) => f.dataType === 'SINGLE_SELECT' && /^(priority|prioridade)$/i.test(f.name),
  startDate: (f: Field) => f.dataType === 'DATE' && /^(start( date)?|in[ií]cio|data de in[ií]cio)$/i.test(f.name),
  dueDate: (f: Field) => f.dataType === 'DATE' && /^(target( date)?|due( date)?|end( date)?|prazo|t[ée]rmino|entrega|deadline)$/i.test(f.name),
}
type Role = keyof typeof ROLES

const field = (p: Project, role: Role) => p.fields.nodes.find((f) => f.name && ROLES[role](f))
const value = (p: Project, i: Item, role: Role) => {
  const f = field(p, role)
  return f ? i.fieldValues.nodes.find((v) => v.field?.id === f.id) : undefined
}

const CLOSED = /done|conclu|finaliz|fechad|closed|entregue|produ[cç][aã]o|reviewed|aprovad/i
const TESTING = /test|homolog|\bqa\b|review|revis|valida/i

// Cores nomeadas do GitHub, no tom que o próprio GitHub usa.
const COLORS: Record<string, string> = {
  GRAY: '#8c959f',
  BLUE: '#0969da',
  GREEN: '#1a7f37',
  YELLOW: '#bf8700',
  ORANGE: '#bc4c00',
  RED: '#cf222e',
  PINK: '#bf3989',
  PURPLE: '#8250df',
}

const TYPES: DemandaRef[] = [
  { id: 'ISSUE', name: 'Issue' },
  { id: 'PULL_REQUEST', name: 'Pull request' },
  { id: 'DRAFT_ISSUE', name: 'Rascunho' },
]

const named = (v: FieldValue | undefined): DemandaRef | null => (v?.name ? { id: v.name, name: v.name } : null)

function toDemanda(b: Project, i: Item): Demanda {
  const c = i.content!
  const people = c.assignees.nodes
  return {
    id: PREFIX + i.id,
    origem: 'github',
    label: c.number && c.repository ? `${c.repository.name}#${c.number}` : 'Rascunho',
    subject: c.title,
    project: { id: b.id, name: b.title },
    type: TYPES.find((t) => t.id === i.type) ?? null,
    status: named(value(b, i, 'status')),
    priority: named(value(b, i, 'priority')),
    // Com várias pessoas, o id é o da primeira (a que a tela troca) e o nome mostra todas.
    assignee: people.length ? { id: people[0].login, name: people.map((p) => p.name || p.login).join(', ') } : null,
    responsible: null,
    startDate: value(b, i, 'startDate')?.date ?? null,
    dueDate: value(b, i, 'dueDate')?.date ?? null,
    durationDays: null,
    percentDone: null,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt > i.updatedAt ? c.updatedAt : i.updatedAt,
    url: c.url ?? b.url,
  }
}

const isClosed = (b: Project, i: Item) => i.content?.state === 'CLOSED' || i.content?.state === 'MERGED' || CLOSED.test(value(b, i, 'status')?.name ?? '')
const isTesting = (b: Project, i: Item) => !isClosed(b, i) && TESTING.test(value(b, i, 'status')?.name ?? '')

export async function demandasMeta(user: Owner): Promise<DemandasMeta> {
  const all = await loadBoards(user)
  const statuses = new Map<string, DemandaStatus>()
  const priorities = new Map<string, DemandaRef>()
  for (const b of all) {
    for (const o of field(b, 'status')?.options ?? [])
      if (!statuses.has(o.name)) statuses.set(o.name, { id: o.name, name: o.name, closed: CLOSED.test(o.name), testing: !CLOSED.test(o.name) && TESTING.test(o.name), color: COLORS[o.color] ?? null, description: o.description || null })
    for (const o of field(b, 'priority')?.options ?? []) if (!priorities.has(o.name)) priorities.set(o.name, { id: o.name, name: o.name })
  }
  return {
    statuses: [...statuses.values()],
    types: TYPES,
    priorities: [...priorities.values()],
    projects: all.map((b) => ({ id: b.id, name: b.title, url: b.url, columns: field(b, 'status')?.options?.map((o) => o.name) ?? [] })),
    scopes: ['atribuidas', 'observando', 'criadas', 'todas'],
  }
}

const PAGE_SIZE = 50
const isoDay = (d: Date) => d.toLocaleDateString('sv-SE')

export async function listDemandas(user: Owner, q: DemandaQuery): Promise<DemandaPage> {
  if (q.fresco) forget(user)
  const all = await loadBoards(user)
  const me = viewers.get(user.id)
  const today = isoDay(new Date())
  const monday = new Date()
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7))
  const sunday = new Date(monday)
  sunday.setDate(monday.getDate() + 6)
  const text = q.q?.trim().toLowerCase() ?? ''
  const number = /^#?\d+$/.test(text) ? Number(text.replace('#', '')) : null
  const kanban = q.visao === 'kanban'
  const situacao = kanban ? 'todas' : (q.situacao ?? 'abertas')

  const rows = all.flatMap((b) =>
    b.items
      .filter((i) => !i.isArchived && i.content && i.type !== 'REDACTED')
      .filter((i) => {
        const c = i.content!
        const escopo = q.escopo ?? 'atribuidas'
        if (escopo === 'atribuidas' && !c.assignees.nodes.some((p) => p.login === me)) return false
        if (escopo === 'criadas' && (c.author ?? c.creator)?.login !== me) return false
        if (escopo === 'observando' && c.viewerSubscription !== 'SUBSCRIBED') return false
        if (escopo === 'responsavel') return false
        if (q.status) {
          if (value(b, i, 'status')?.name !== q.status) return false
        } else if (situacao === 'fechadas' ? !isClosed(b, i) : situacao === 'teste' ? !isTesting(b, i) : situacao === 'abertas' && (isClosed(b, i) || isTesting(b, i))) return false
        if (q.projeto && b.id !== q.projeto) return false
        if (q.tipo && i.type !== q.tipo) return false
        if (q.prioridade && value(b, i, 'priority')?.name !== q.prioridade) return false
        const due = value(b, i, 'dueDate')?.date
        if (q.prazo === 'atrasadas' && !(due && due < today)) return false
        if (q.prazo === 'hoje' && due !== today) return false
        if (q.prazo === 'semana' && !(due && due >= isoDay(monday) && due <= isoDay(sunday))) return false
        if (q.prazo === 'sem' && due) return false
        if (number !== null) return c.number === number
        return !text || c.title.toLowerCase().includes(text)
      })
      .map((i) => ({ d: toDemanda(b, i), rank: field(b, 'priority')?.options?.findIndex((o) => o.name === value(b, i, 'priority')?.name) ?? -1, number: i.content!.number ?? 0 })),
  )

  const last = '9999'
  const by: Record<NonNullable<DemandaQuery['ordem']>, (a: (typeof rows)[number], b: (typeof rows)[number]) => number> = {
    atualizacao: (a, b) => b.d.updatedAt.localeCompare(a.d.updatedAt),
    prazo: (a, b) => (a.d.dueDate ?? last).localeCompare(b.d.dueDate ?? last),
    // A primeira opção do campo é a mais alta (P0, Urgente…); sem prioridade vai para o fim.
    prioridade: (a, b) => (a.rank < 0 ? 999 : a.rank) - (b.rank < 0 ? 999 : b.rank),
    id: (a, b) => b.number - a.number,
    criacao: (a, b) => b.d.createdAt.localeCompare(a.d.createdAt),
  }
  // No kanban, sem ordem escolhida, fica a ordem do próprio board.
  if (!kanban || q.ordem) rows.sort(by[q.ordem ?? 'atualizacao'])
  if (kanban) return { items: rows.map((r) => r.d), total: rows.length, pageSize: rows.length }
  const page = Math.max(1, Number(q.pagina) || 1)
  return { items: rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map((r) => r.d), total: rows.length, pageSize: PAGE_SIZE }
}

// --- Uma demanda ---

type Actor = { login: string } | null
type TimelineNode =
  | { __typename: 'IssueComment'; databaseId: number; createdAt: string; author: Actor; body: string; viewerCanUpdate: boolean }
  | { __typename: 'ProjectV2ItemStatusChangedEvent'; id: string; createdAt: string; actor: Actor; previousStatus: string | null; status: string | null; project: { id: string } | null }
  | { __typename: 'AssignedEvent' | 'UnassignedEvent'; id: string; createdAt: string; actor: Actor; assignee: { login?: string } | null }
  | { __typename: 'ClosedEvent' | 'ReopenedEvent' | 'MergedEvent'; id: string; createdAt: string; actor: Actor }
  | { __typename: 'RenamedTitleEvent'; id: string; createdAt: string; actor: Actor; previousTitle: string; currentTitle: string }
  | { __typename: 'LabeledEvent' | 'UnlabeledEvent'; id: string; createdAt: string; actor: Actor; label: { name: string } }

type FullContent = Content & {
  body?: string
  locked?: boolean
  viewerCanUpdate?: boolean
  viewerCanSubscribe?: boolean
  viewerCanAssign?: boolean
  timelineItems?: { nodes: TimelineNode[] }
}

const EVENTS = 'ISSUE_COMMENT, PROJECT_V2_ITEM_STATUS_CHANGED_EVENT, ASSIGNED_EVENT, UNASSIGNED_EVENT, CLOSED_EVENT, REOPENED_EVENT, RENAMED_TITLE_EVENT, LABELED_EVENT, UNLABELED_EVENT'
const TIMELINE = `
  __typename
  ... on IssueComment { databaseId createdAt author { login } body viewerCanUpdate }
  ... on ProjectV2ItemStatusChangedEvent { id createdAt actor { login } previousStatus status project { id } }
  ... on AssignedEvent { id createdAt actor { login } assignee { ... on User { login } } }
  ... on UnassignedEvent { id createdAt actor { login } assignee { ... on User { login } } }
  ... on ClosedEvent { id createdAt actor { login } }
  ... on ReopenedEvent { id createdAt actor { login } }
  ... on RenamedTitleEvent { id createdAt actor { login } previousTitle currentTitle }
  ... on LabeledEvent { id createdAt actor { login } label { name } }
  ... on UnlabeledEvent { id createdAt actor { login } label { name } }`
const EXTRA = `body locked viewerCanUpdate viewerCanSubscribe viewerCanAssign`

async function getItem(user: Owner, id: string) {
  const r = await gql<{ node: (Omit<Item, 'content'> & { content: FullContent | null; project: Project }) | null }>(
    user,
    `query($id: ID!) { node(id: $id) { ... on ProjectV2Item { ${ITEM}
      content {
        ... on DraftIssue { body }
        ... on Issue { ${EXTRA} timelineItems(last: 100, itemTypes: [${EVENTS}]) { nodes { ${TIMELINE} } } }
        ... on PullRequest { ${EXTRA} timelineItems(last: 100, itemTypes: [${EVENTS}, MERGED_EVENT]) { nodes { ${TIMELINE} ... on MergedEvent { id createdAt actor { login } } } } }
      }
      project { id title url viewerCanUpdate ${FIELDS} } } } }`,
    { id: itemId(id) },
  )
  if (!r.node?.content || !r.node.project) throw new HttpError(404, 'Demanda não encontrada')
  return { item: r.node as Item & { content: FullContent }, project: r.node.project }
}

const login = (a: Actor) => a?.login ?? null

function activity(n: TimelineNode, projectId: string): DemandaActivity | null {
  const base = { author: 'actor' in n ? login(n.actor) : null, createdAt: n.createdAt, comment: '', edit: null }
  switch (n.__typename) {
    case 'IssueComment':
      return { id: String(n.databaseId), author: login(n.author), createdAt: n.createdAt, comment: n.body, details: [], edit: n.viewerCanUpdate ? { text: n.body, mentions: [] } : null }
    case 'ProjectV2ItemStatusChangedEvent':
      if (n.project?.id !== projectId) return null
      return { ...base, id: n.id, details: [n.previousStatus ? `Status de ${n.previousStatus} para ${n.status ?? '—'}` : `Status ${n.status ?? '—'}`] }
    case 'AssignedEvent':
      return { ...base, id: n.id, details: [`Atribuiu a ${n.assignee?.login ?? 'alguém'}`] }
    case 'UnassignedEvent':
      return { ...base, id: n.id, details: [`Tirou ${n.assignee?.login ?? 'alguém'}`] }
    case 'ClosedEvent':
      return { ...base, id: n.id, details: ['Fechou'] }
    case 'ReopenedEvent':
      return { ...base, id: n.id, details: ['Reabriu'] }
    case 'MergedEvent':
      return { ...base, id: n.id, details: ['Fez o merge'] }
    case 'RenamedTitleEvent':
      return { ...base, id: n.id, details: [`Título de "${n.previousTitle}" para "${n.currentTitle}"`] }
    case 'LabeledEvent':
      return { ...base, id: n.id, details: [`Etiqueta ${n.label.name}`] }
    case 'UnlabeledEvent':
      return { ...base, id: n.id, details: [`Tirou a etiqueta ${n.label.name}`] }
    default:
      return null
  }
}

export async function getDemanda(user: Owner, id: string): Promise<DemandaDetail> {
  const { item, project } = await getItem(user, id)
  const c = item.content
  const draft = c.__typename === 'DraftIssue'
  const author = login((c.author ?? c.creator) as Actor)
  const body = c.body ?? ''
  const created: DemandaActivity = { id: 'criada', author, createdAt: c.createdAt, comment: '', details: [draft ? 'Criou o rascunho no kanban' : `Criou a ${c.__typename === 'PullRequest' ? 'pull request' : 'issue'}`], edit: null }
  return {
    ...toDemanda(project, item),
    description: body,
    descriptionEdit: { text: body, mentions: [] },
    author,
    activities: [created, ...(c.timelineItems?.nodes ?? []).map((n) => activity(n, project.id)).filter((a): a is DemandaActivity => !!a)],
    attachments: [],
    lockVersion: 0,
    can: {
      edit: project.viewerCanUpdate || !!c.viewerCanUpdate,
      comment: !draft && (!c.locked || !!c.viewerCanUpdate),
      attach: false,
    },
    watching: !draft && c.viewerCanSubscribe ? c.viewerSubscription === 'SUBSCRIBED' : null,
  }
}

export async function demandaLink(user: Owner, id: string): Promise<DemandaLink> {
  const { item, project } = await getItem(user, id)
  const d = toDemanda(project, item)
  return { id: d.id, url: d.url, label: d.label }
}

async function assignable(user: Owner, nameWithOwner: string): Promise<Person[]> {
  const [owner, name] = nameWithOwner.split('/')
  const r = await gql<{ repository: { assignableUsers: { nodes: Person[] } } }>(
    user,
    `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { assignableUsers(first: 100) { nodes { login name } } } }`,
    { owner, name },
  )
  return r.repository.assignableUsers.nodes
}

export async function demandaEditOptions(user: Owner, id: string): Promise<DemandaEditOptions> {
  const { item, project } = await getItem(user, id)
  const c = item.content
  const draft = c.__typename === 'DraftIssue'
  const out: DemandaEditOptions = {}
  if (draft ? project.viewerCanUpdate : c.viewerCanUpdate) out.subject = out.description = {}
  if (project.viewerCanUpdate) {
    for (const role of ['status', 'priority'] as const) {
      const f = field(project, role)
      if (f) out[role] = { options: (f.options ?? []).map((o) => ({ id: o.name, name: o.name })) }
    }
    for (const role of ['startDate', 'dueDate'] as const) if (field(project, role)) out[role] = {}
  }
  if (!draft && c.viewerCanAssign && c.repository)
    out.assignee = { options: (await assignable(user, c.repository.nameWithOwner)).map((p) => ({ id: p.login, name: p.name || p.login })).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')) }
  return out
}

const issuePath = (c: Content) => `/repos/${c.repository!.nameWithOwner}/issues/${c.number}`

export async function updateDemanda(user: Owner, id: string, p: DemandaPatch): Promise<DemandaDetail> {
  const { item, project } = await getItem(user, id)
  const c = item.content
  const draft = c.__typename === 'DraftIssue'
  const text: { title?: string; body?: string } = {}
  if (p.subject !== undefined) {
    if (!p.subject.trim()) throw new HttpError(400, 'O nome da demanda não pode ficar vazio')
    text.title = p.subject.trim()
  }
  if (p.description) text.body = p.description.text
  if (Object.keys(text).length) {
    if (draft)
      await gql(user, `mutation($id: ID!, $title: String, $body: String) { updateProjectV2DraftIssue(input: { draftIssueId: $id, title: $title, body: $body }) { draftIssue { id } } }`, { id: c.id, ...text })
    else await rest(user, issuePath(c), { method: 'PATCH', body: text })
  }
  if (p.assignee !== undefined && !draft) await rest(user, issuePath(c), { method: 'PATCH', body: { assignees: p.assignee ? [p.assignee] : [] } })

  const setField = fieldSetter(user, project, item.id)
  if (p.status) await setField('status', option(project, 'status', p.status))
  if (p.priority) await setField('priority', option(project, 'priority', p.priority))
  if (p.startDate !== undefined) await setField('startDate', p.startDate ? { date: p.startDate } : null)
  if (p.dueDate !== undefined) await setField('dueDate', p.dueDate ? { date: p.dueDate } : null)
  forget(user)
  return getDemanda(user, id)
}

const fieldSetter = (user: Owner, project: Project, itemId: string) => async (role: Role, v: Record<string, string> | null) => {
  const f = field(project, role)
  if (!f) throw new HttpError(400, 'Este kanban não tem esse campo')
  const ids = { projectId: project.id, itemId, fieldId: f.id }
  if (v) await gql(user, `mutation($input: UpdateProjectV2ItemFieldValueInput!) { updateProjectV2ItemFieldValue(input: $input) { projectV2Item { id } } }`, { input: { ...ids, value: v } })
  else await gql(user, `mutation($input: ClearProjectV2ItemFieldValueInput!) { clearProjectV2ItemFieldValue(input: $input) { projectV2Item { id } } }`, { input: ids })
}

const option = (project: Project, role: Role, name: string) => {
  const o = field(project, role)?.options?.find((x) => x.name === name)
  if (!o) throw new HttpError(400, `Opção "${name}" não existe neste kanban`)
  return { singleSelectOptionId: o.id }
}

// --- Criar demanda ---

export async function createOptions(user: Owner): Promise<DemandaCreateOptions> {
  const all = (await loadBoards(user)).filter((b) => b.viewerCanUpdate)
  const linked = all.length
    ? await gql<{ nodes: ({ id: string; repositories: { nodes: { nameWithOwner: string }[] } } | null)[] }>(
        user,
        `query($ids: [ID!]!) { nodes(ids: $ids) { ... on ProjectV2 { id repositories(first: 50) { nodes { nameWithOwner } } } } }`,
        { ids: all.map((b) => b.id) },
      )
    : { nodes: [] }
  return {
    kanbans: all.map((b) => {
      const repos = new Set(linked.nodes.find((n) => n?.id === b.id)?.repositories.nodes.map((r) => r.nameWithOwner))
      for (const i of b.items) if (i.content?.repository) repos.add(i.content.repository.nameWithOwner)
      const opts = (role: Role) => (field(b, role)?.options ?? []).map((o) => ({ id: o.name, name: o.name }))
      return { id: b.id, name: b.title, repos: [...repos].sort((x, y) => x.localeCompare(y)), statuses: opts('status'), priorities: opts('priority') }
    }),
  }
}

// Títulos recentes do kanban, para a IA seguir o jeito do time.
export async function recentTitles(user: Owner, kanban: string, repo: string | null) {
  const b = await loadBoard(user, kanban)
  return b.items
    .filter((i) => i.content && !i.isArchived && (!repo || i.content.repository?.nameWithOwner === repo))
    .sort((x, y) => y.content!.createdAt.localeCompare(x.content!.createdAt))
    .slice(0, 15)
    .map((i) => i.content!.title)
}

export async function createDemanda(user: Owner, n: NewDemanda): Promise<{ id: string }> {
  const title = n.subject?.trim()
  if (!title) throw new HttpError(400, 'Dê um nome à demanda')
  if (!selectedIds(user).includes(n.kanban)) throw new HttpError(400, 'Escolha um dos seus kanbans')
  const project = await loadBoard(user, n.kanban)
  if (!project.viewerCanUpdate) throw new HttpError(403, 'Você não pode adicionar itens neste kanban')
  const body = n.description ?? ''
  let itemId: string
  if (n.repo) {
    const [owner, name] = n.repo.split('/')
    if (!owner || !name) throw new HttpError(400, 'Repositório inválido')
    const r = await gql<{ repository: { id: string } | null }>(user, `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { id } }`, { owner, name })
    if (!r.repository) throw new HttpError(404, `Repositório ${n.repo} não encontrado`)
    const issue = await gql<{ createIssue: { issue: { id: string } } }>(
      user,
      `mutation($repo: ID!, $title: String!, $body: String) { createIssue(input: { repositoryId: $repo, title: $title, body: $body }) { issue { id } } }`,
      { repo: r.repository.id, title, body },
    )
    const added = await gql<{ addProjectV2ItemById: { item: { id: string } } }>(
      user,
      `mutation($project: ID!, $content: ID!) { addProjectV2ItemById(input: { projectId: $project, contentId: $content }) { item { id } } }`,
      { project: project.id, content: issue.createIssue.issue.id },
    )
    itemId = added.addProjectV2ItemById.item.id
  } else {
    const added = await gql<{ addProjectV2DraftIssue: { projectItem: { id: string } } }>(
      user,
      `mutation($project: ID!, $title: String!, $body: String) { addProjectV2DraftIssue(input: { projectId: $project, title: $title, body: $body }) { projectItem { id } } }`,
      { project: project.id, title, body },
    )
    itemId = added.addProjectV2DraftIssue.projectItem.id
  }
  const setField = fieldSetter(user, project, itemId)
  if (n.status) await setField('status', option(project, 'status', n.status))
  if (n.priority) await setField('priority', option(project, 'priority', n.priority))
  forget(user)
  return { id: PREFIX + itemId }
}

// No GitHub a marcação é o próprio "@login" no texto.
export async function demandaPeople(user: Owner, id: string): Promise<DemandaPerson[]> {
  const { item } = await getItem(user, id)
  if (!item.content.repository) return []
  return (await assignable(user, item.content.repository.nameWithOwner)).map((p) => ({ id: p.login, name: p.login, type: 'user' as const })).sort((a, b) => a.name.localeCompare(b.name))
}

export async function addDemandaComment(user: Owner, id: string, text: string, _mentions: DemandaPerson[] = []) {
  if (!text.trim()) throw new HttpError(400, 'Escreva o comentário')
  const { item } = await getItem(user, id)
  if (item.content.__typename === 'DraftIssue') throw new HttpError(400, 'Rascunho do kanban não tem comentários; converta em issue no GitHub')
  await rest(user, `${issuePath(item.content)}/comments`, { method: 'POST', body: { body: text } })
}

export async function commentDemanda(user: Owner, id: string, text: string, mentions: DemandaPerson[] = []): Promise<DemandaDetail> {
  await addDemandaComment(user, id, text, mentions)
  return getDemanda(user, id)
}

export async function editDemandaComment(user: Owner, id: string, activityId: string, text: string, _mentions: DemandaPerson[] = []): Promise<DemandaDetail> {
  if (!/^\d+$/.test(activityId)) throw new HttpError(404, 'Comentário não encontrado')
  if (!text.trim()) throw new HttpError(400, 'O GitHub não aceita comentário em branco')
  const { item } = await getItem(user, id)
  await rest(user, `/repos/${item.content.repository!.nameWithOwner}/issues/comments/${activityId}`, { method: 'PATCH', body: { body: text } })
  return getDemanda(user, id)
}

export async function uploadAttachment(_user: Owner, _id: string, _file: { fileName: string; contentType: string; data: string }): Promise<{ fileName: string; url: string }> {
  throw new HttpError(400, 'O GitHub não aceita anexos pela API; baixe o arquivo e anexe pelo site')
}

export async function attachToDemanda(user: Owner, id: string, file: { fileName: string; contentType: string; data: string }): Promise<DemandaDetail> {
  await uploadAttachment(user, id, file)
  return getDemanda(user, id)
}

export async function watchDemanda(user: Owner, id: string, watch: boolean): Promise<DemandaDetail> {
  const { item } = await getItem(user, id)
  await gql(user, `mutation($id: ID!, $state: SubscriptionState!) { updateSubscription(input: { subscribableId: $id, state: $state }) { subscribable { id } } }`, {
    id: item.content.id,
    state: watch ? 'SUBSCRIBED' : 'UNSUBSCRIBED',
  })
  forget(user)
  return getDemanda(user, id)
}

// --- Notificações do GitHub (só as de issues e PRs que estão nos kanbans escolhidos) ---

type Thread = { id: string; reason: string; updated_at: string; subject: { title: string; url: string | null; latest_comment_url: string | null; type: string }; repository: { full_name: string } }

const REASONS: Record<string, string> = {
  assign: 'atribuíram a você',
  author: 'atualizaram uma issue sua',
  comment: 'comentaram',
  mention: 'mencionaram você',
  team_mention: 'mencionaram o seu time',
  review_requested: 'pediram a sua revisão',
  state_change: 'mudou o estado',
  subscribed: 'atualizaram uma issue que você observa',
  manual: 'atualizaram uma issue que você observa',
  ci_activity: 'atividade de CI',
  approval_requested: 'pediram a sua aprovação',
}

const POLL_MS = 60_000
const PER_PAGE = 50
// A mesma conversa volta a notificar a cada atualização; a data entra no id para virar outra notificação.
const externalId = (t: Thread) => `${t.id}@${t.updated_at}`

// O último comentário da conversa, resumido pela IA da Apple.
async function resumoGithub(user: Owner, t: Thread) {
  if (!t.subject.latest_comment_url) return null
  try {
    const c = await rest<{ body?: string }>(user, t.subject.latest_comment_url.replace('https://api.github.com', ''))
    return c.body?.trim() ? await resumirAviso(c.body) : null
  } catch {
    return null
  }
}

async function syncNotifications(user: Owner) {
  const threads = await rest<Thread[]>(user, `/notifications?per_page=${PER_PAGE}`)
  const index = new Map<string, { itemId: string; label: string }>()
  if (threads.some((t) => t.subject.type === 'Issue' || t.subject.type === 'PullRequest'))
    for (const b of await loadBoards(user))
      for (const i of b.items) {
        const c = i.content
        if (c?.number && c.repository) index.set(`${c.repository.nameWithOwner}#${c.number}`.toLowerCase(), { itemId: i.id, label: `${c.repository.name}#${c.number}` })
      }
  let changed = false
  for (const t of threads) {
    const num = t.subject.url?.match(/\/(issues|pulls)\/(\d+)$/)?.[2]
    const hit = num && index.get(`${t.repository.full_name}#${num}`.toLowerCase())
    if (!hit) continue
    const silent = Date.now() - Date.parse(t.updated_at) > 10 * 60_000
    const resumo = !silent && !exists(user.id, 'github', externalId(t)) ? await resumoGithub(user, t) : null
    changed =
      notify(user.id, {
        source: 'github',
        externalId: externalId(t),
        title: `${hit.label} ${t.subject.title}`,
        body: [REASONS[t.reason] ?? 'atualizaram', resumo].filter(Boolean).join(' — '),
        link: `/demandas/${PREFIX}${hit.itemId}`,
        createdAt: t.updated_at,
        silent,
      }) || changed
  }
  const ids = threads.map(externalId)
  const pending = readHere(user.id, 'github', ids)
  if (pending.length) await markNotificationsRead(user, pending)
  if (threads.length < PER_PAGE) changed = syncRead(user.id, 'github', ids) || changed
  if (changed) refresh(user.id)
}

export function startNotificationPolling() {
  const failing = new Set<string>()
  const tick = async () => {
    const users = db
      .prepare('SELECT DISTINCT u.id, u.admin FROM github_kanbans k JOIN users u ON u.id = k.user_id WHERE u.disabled_at IS NULL')
      .all()
      .map((r) => ({ id: (r as { id: string }).id, admin: !!(r as { admin: number }).admin }))
    for (const u of users) {
      try {
        await syncNotifications(u)
        failing.delete(u.id)
      } catch (e) {
        if (!failing.has(u.id)) console.warn(`Notificações do GitHub (${u.id}): ${(e as Error).message}`)
        failing.add(u.id)
      }
    }
  }
  tick()
  setInterval(tick, POLL_MS)
}

export async function markNotificationsRead(user: Owner, externalIds: string[]) {
  for (const id of externalIds) await rest(user, `/notifications/threads/${id.split('@')[0]}`, { method: 'PATCH' })
}
