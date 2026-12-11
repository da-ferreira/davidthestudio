import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { Lousa, LousaOp, LousaSave, LousaScene, LousaSummary, User } from '@studio/shared'
import * as claude from './agents/claude.ts'
import { claudeEnv } from './connections.ts'
import { CONTAINERS, containerName, homeMounts, runMount } from './containers.ts'
import { DATA_DIR, db } from './db.ts'
import { HttpError } from './http-error.ts'
import { emit } from './notifications.ts'
import { serveTools, type Tool, type ToolServer } from './studio-tools.ts'

const DIR = path.join(DATA_DIR, 'lousas')
const MAX_THUMBNAIL = 400_000
const MAX_SUMMARY = 60_000

type Row = { id: string; user_id: string; name: string; scene: string | null; thumbnail: string | null; session_id: string | null; pending: number; created_at: string; updated_at: string }

const SELECT = 'SELECT l.*, (SELECT count(*) FROM lousa_ops o WHERE o.lousa_id = l.id) AS pending FROM lousas l'

const toSummary = (r: Row): LousaSummary => ({ id: r.id, name: r.name, thumbnail: r.thumbnail, pending: r.pending, createdAt: r.created_at, updatedAt: r.updated_at })

function getRow(userId: string, id: string): Row {
  const row = db.prepare(`${SELECT} WHERE l.id = ? AND l.user_id = ?`).get(id, userId) as Row | undefined
  if (!row) throw new HttpError(404, 'Quadro não encontrado')
  return row
}

const opsOf = (id: string): LousaOp[] =>
  (db.prepare('SELECT id, data FROM lousa_ops WHERE lousa_id = ? ORDER BY id').all(id) as { id: number; data: string }[]).map((o) => ({ id: o.id, ...JSON.parse(o.data) }))

export const listLousas = (userId: string): LousaSummary[] => (db.prepare(`${SELECT} WHERE l.user_id = ? ORDER BY l.updated_at DESC`).all(userId) as Row[]).map(toSummary)

export function getLousa(userId: string, id: string): Lousa {
  const r = getRow(userId, id)
  return { ...toSummary(r), scene: r.scene ? (JSON.parse(r.scene) as LousaScene) : null, ops: opsOf(id) }
}

export function createLousa(userId: string, name: string): LousaSummary {
  const id = randomUUID()
  db.prepare('INSERT INTO lousas (id, user_id, name) VALUES (?, ?, ?)').run(id, userId, name.trim() || 'Quadro sem nome')
  return toSummary(getRow(userId, id))
}

export function renameLousa(userId: string, id: string, name: string): LousaSummary {
  getRow(userId, id)
  if (!name.trim()) throw new HttpError(400, 'Dê um nome ao quadro')
  db.prepare("UPDATE lousas SET name = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?").run(name.trim(), id)
  return toSummary(getRow(userId, id))
}

type SceneEl = { id: string; version?: number }

// Cada elemento do Excalidraw tem version, que sobe a cada mudança: na gravação vence a maior,
// para a tela aberta e o montador da IA não apagarem o trabalho um do outro.
function merge(stored: LousaScene | null, incoming: LousaScene): LousaScene {
  if (!stored) return incoming
  const old = new Map((stored.elements as SceneEl[]).map((e) => [e.id, e]))
  const seen = new Set<string>()
  const elements = (incoming.elements as SceneEl[]).map((e) => {
    seen.add(e.id)
    const o = old.get(e.id)
    return o && (o.version ?? 0) > (e.version ?? 0) ? o : e
  })
  for (const e of stored.elements as SceneEl[]) if (!seen.has(e.id)) elements.push(e)
  return { elements, appState: incoming.appState ?? stored.appState, files: { ...stored.files, ...incoming.files } }
}

function write(id: string, input: LousaSave) {
  if (!input?.scene || !Array.isArray(input.scene.elements)) throw new HttpError(400, 'Cena inválida')
  const row = db.prepare('SELECT scene FROM lousas WHERE id = ?').get(id) as { scene: string | null }
  const scene = merge(row.scene ? JSON.parse(row.scene) : null, input.scene)
  const thumbnail = typeof input.thumbnail === 'string' && input.thumbnail.length <= MAX_THUMBNAIL ? input.thumbnail : null
  db.prepare("UPDATE lousas SET scene = ?, thumbnail = coalesce(?, thumbnail), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?").run(JSON.stringify(scene), thumbnail, id)
}

export function saveLousa(userId: string, id: string, input: LousaSave): LousaSummary {
  getRow(userId, id)
  db.transaction(() => write(id, input))()
  return toSummary(getRow(userId, id))
}

// O montador converte as alterações pendentes da IA e grava aqui. Se outro montador já aplicou
// as mesmas, recusa: senão o desenho entraria duas vezes.
export function applyOps(userId: string, id: string, input: LousaSave): LousaSummary {
  getRow(userId, id)
  if (typeof input?.applied !== 'number') throw new HttpError(400, 'Diga até qual alteração foi aplicada')
  db.transaction(() => {
    const first = db.prepare('SELECT min(id) AS id FROM lousa_ops WHERE lousa_id = ?').get(id) as { id: number | null }
    if (first.id === null || first.id > input.applied!) throw new HttpError(409, 'Essas alterações já foram aplicadas')
    db.prepare('DELETE FROM lousa_ops WHERE lousa_id = ? AND id <= ?').run(id, input.applied)
    write(id, input)
  })()
  emit(userId, { kind: 'lousa', id })
  return toSummary(getRow(userId, id))
}

// Para o montador começar pelo que ficou pendente enquanto ele estava fechado.
export const pendingLousas = (userId: string): string[] =>
  (db.prepare('SELECT DISTINCT o.lousa_id AS id FROM lousa_ops o JOIN lousas l ON l.id = o.lousa_id WHERE l.user_id = ?').all(userId) as { id: string }[]).map((r) => r.id)

export function deleteLousa(userId: string, id: string) {
  getRow(userId, id)
  if (running.has(id)) throw new HttpError(409, 'A IA está desenhando neste quadro')
  db.transaction(() => {
    db.prepare('DELETE FROM lousa_ops WHERE lousa_id = ?').run(id)
    db.prepare('DELETE FROM lousas WHERE id = ?').run(id)
  })()
  fs.rmSync(path.join(DIR, id), { recursive: true, force: true })
}

function addOp(userId: string, id: string, op: Omit<LousaOp, 'id'>) {
  db.prepare('INSERT INTO lousa_ops (lousa_id, data) VALUES (?, ?)').run(id, JSON.stringify(op))
  db.prepare("UPDATE lousas SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?").run(id)
  emit(userId, { kind: 'lousa', id })
}

// ---- Ferramentas da IA (MCP "david" no Claude Code e o "Desenhar com IA" da própria tela) ----

type Ctx = { userId: string; lousaId?: string }
type Args = Record<string, unknown>
type El = Record<string, unknown> & { id?: string; type?: string; isDeleted?: boolean }

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
const num = (v: unknown) => (typeof v === 'number' ? Math.round(v) : 0)

export const FORMATO = [
  'Formato dos elementos (o "esqueleto" do Excalidraw; o studio completa o resto):',
  '- Formas: {"type":"rectangle"|"ellipse"|"diamond","id":"login","x":0,"y":0,"width":200,"height":80,"label":{"text":"Entrar"}}',
  '- Texto solto: {"type":"text","x":0,"y":0,"text":"Título","fontSize":28}',
  '- Seta ligando formas: {"type":"arrow","x":0,"y":0,"start":{"id":"login"},"end":{"id":"home"},"label":{"text":"ok"}}. Seta solta: x, y e "points":[[0,0],[200,0]].',
  '- Linha: {"type":"line","x":0,"y":0,"points":[[0,0],[300,0]]}',
  '- Frame (tela de protótipo, quadro com nome): {"type":"frame","name":"Tela de login","children":["id1","id2"]}; os filhos precisam de id e vêm antes no array. O frame se ajusta em volta deles; setas entre telas ficam fora de children.',
  '- Estilo opcional em qualquer um: strokeColor, backgroundColor ("#a5d8ff"), fillStyle ("solid"|"hachure"|"cross-hatch"), strokeWidth (1|2|4), strokeStyle ("solid"|"dashed"|"dotted"), roughness (0 traço limpo, 1 à mão), opacity (0–100), fontFamily (padrão 6 Nunito; 5 à mão, 3 mono), textAlign.',
  'Setas só se ligam a elementos da mesma chamada: para ligar a um que já está no quadro, mande-o de novo com o mesmo id, posição, tamanho e estilo (ele é substituído; o que faltar volta ao padrão). O traçado da seta entre as formas ligadas é calculado pelo studio.',
  'Antes de acrescentar, veja as posições com ver_quadro e deixe uns 80 px de folga do que já existe.',
  'Coordenadas em px, y cresce para baixo. Dê id aos elementos que forem ligados por setas, entrarem em frame ou puderem ser editados depois.',
  'Para protótipos de tela: um frame por tela (ex.: 390×844 celular, 1440×900 desktop), roughness 0 e setas entre frames para a navegação.',
].join('\n')

function elementos(v: unknown): unknown[] | undefined {
  if (v === undefined) return undefined
  if (!Array.isArray(v) || v.some((e) => !e || typeof e !== 'object' || typeof (e as El).type !== 'string')) throw new HttpError(400, 'elementos deve ser uma lista de objetos com type')
  return v
}

function lousaId(a: Args, c: Ctx) {
  const id = str(a.id) ?? c.lousaId
  if (!id) throw new HttpError(400, 'Diga o id do quadro (veja listar_quadros)')
  return getRow(c.userId, id).id
}

const fmt = (e: El) => `x=${num(e.x)} y=${num(e.y)} w=${num(e.width)} h=${num(e.height)}`

// Os elementos completos do Excalidraw são enormes; para a IA vai uma linha por elemento.
export function describe(userId: string, id: string): string {
  const l = getLousa(userId, id)
  const els = ((l.scene?.elements ?? []) as El[]).filter((e) => !e.isDeleted)
  const byId = new Map(els.map((e) => [e.id, e]))
  const labels = new Map<string, string>()
  for (const e of els) if (e.type === 'text' && typeof e.containerId === 'string') labels.set(e.containerId, String(e.text ?? ''))
  const lines = els
    .filter((e) => !(e.type === 'text' && typeof e.containerId === 'string' && byId.has(e.containerId)))
    .map((e) => {
      const parts = [`- ${e.type} id=${e.id}`]
      if (e.type === 'frame') parts.push(`"${e.name ?? ''}"`)
      if (e.type === 'arrow' || e.type === 'line') {
        const sb = (e.startBinding as { elementId?: string } | null)?.elementId
        const eb = (e.endBinding as { elementId?: string } | null)?.elementId
        if (sb || eb) parts.push(`de=${sb ?? '—'} para=${eb ?? '—'}`)
      }
      parts.push(fmt(e))
      const text = e.type === 'text' ? String(e.text ?? '') : labels.get(e.id ?? '')
      if (text) parts.push(JSON.stringify(text))
      if (e.frameId) parts.push(`no frame ${e.frameId}`)
      if (e.backgroundColor && e.backgroundColor !== 'transparent') parts.push(`fundo=${e.backgroundColor}`)
      return parts.join(' ')
    })
  let out = [`Quadro "${l.name}" (id ${l.id}) · ${lines.length} elementos`, ...lines].join('\n')
  if (l.ops.length) {
    out += `\n\n${l.ops.length} alteração(ões) da IA ainda sendo montada(s) pelo studio (leva alguns segundos; se o app estiver fechado, monta quando abrir).\n`
    out += l.ops.map((o) => JSON.stringify(o)).join('\n')
  }
  return out.length > MAX_SUMMARY ? `${out.slice(0, MAX_SUMMARY)}\n[cortado]` : out
}

const ONDE = 'A pessoa vê em david the studio → Quadro.'

export const LOUSA_TOOLS: Tool<Ctx>[] = [
  {
    name: 'listar_quadros',
    description: 'Lista os quadros (quadros brancos do Excalidraw) do david the studio: id, nome e última alteração.',
    inputSchema: { type: 'object', properties: {} },
    run: (_a, c) => {
      const items = listLousas(c.userId)
      if (!items.length) return 'Nenhum quadro ainda.'
      return items.map((l) => `- id ${l.id} · ${l.name} · ${new Date(l.updatedAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}`).join('\n')
    },
  },
  {
    name: 'ver_quadro',
    description: 'Mostra o que está desenhado num quadro: uma linha por elemento com tipo, id, posição, tamanho, texto e ligações das setas. Use antes de alterar.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } } },
    run: (a, c) => describe(c.userId, lousaId(a, c)),
  },
  {
    name: 'criar_quadro',
    description: `Cria um quadro novo, já com um desenho se mandar elementos ou mermaid. ${ONDE}\n\n${FORMATO}`,
    inputSchema: {
      type: 'object',
      properties: {
        nome: { type: 'string' },
        elementos: { type: 'array', items: { type: 'object' } },
        mermaid: { type: 'string', description: 'Diagrama em Mermaid (fluxograma, sequência, classes); vira desenho editável.' },
      },
      required: ['nome'],
    },
    run: (a, c) => {
      const els = elementos(a.elementos)
      const l = createLousa(c.userId, str(a.nome) ?? '')
      if (els?.length || str(a.mermaid)) addOp(c.userId, l.id, { modo: 'acrescentar', elementos: els, mermaid: str(a.mermaid) })
      return `Quadro criado: id ${l.id} · ${l.name}. ${ONDE}`
    },
  },
  {
    name: 'desenhar_no_quadro',
    description:
      'Desenha num quadro existente. modo "acrescentar" (padrão) soma ao que já existe; um elemento com o id de um que já existe o substitui. ' +
      'modo "substituir" apaga tudo antes. remover: ids a apagar (o texto de dentro vai junto). ' +
      `Mermaid acrescentado vai à direita do desenho atual. ${ONDE}\n\n${FORMATO}`,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        modo: { type: 'string', enum: ['acrescentar', 'substituir'] },
        elementos: { type: 'array', items: { type: 'object' } },
        mermaid: { type: 'string' },
        remover: { type: 'array', items: { type: 'string' } },
      },
    },
    run: (a, c) => {
      const id = lousaId(a, c)
      const modo = a.modo === 'substituir' ? 'substituir' : 'acrescentar'
      const els = elementos(a.elementos)
      const remover = Array.isArray(a.remover) ? a.remover.map(String) : undefined
      if (modo === 'acrescentar' && !els?.length && !str(a.mermaid) && !remover?.length) throw new HttpError(400, 'Mande elementos, mermaid ou ids para remover')
      addOp(c.userId, id, { modo, elementos: els, mermaid: str(a.mermaid), remover })
      return `Enviado para o quadro ${id}. ${ONDE}`
    },
  },
]

// ---- "Desenhar com IA" na tela da lousa ----

const running = new Set<string>()

export async function draw(user: User, id: string, text: string): Promise<{ reply: string }> {
  const r = getRow(user.id, id)
  if (!text?.trim()) throw new HttpError(400, 'Diga o que desenhar')
  if (running.has(id)) throw new HttpError(409, 'A IA já está desenhando neste quadro')
  running.add(id)
  const dir = path.join(DIR, id)
  fs.mkdirSync(dir, { recursive: true })
  let tools: ToolServer | undefined
  try {
    tools = await serveTools(`lousa-${id}`, LOUSA_TOOLS, { userId: user.id, lousaId: id })
    const env = claudeEnv({ id: user.id, admin: user.admin })
    const texts: string[] = []
    let failure: string | null = null
    const session = claude.start({
      cwd: dir,
      prompt: { text: text.trim(), images: [] },
      model: 'opus',
      instructions: [
        `Você desenha no quadro "${r.name}" (id ${id}) do david the studio, um quadro branco do Excalidraw que a pessoa está vendo agora.`,
        'Use ver_quadro para saber o que já existe e desenhar_no_quadro para desenhar; o desenho aparece na tela da pessoa na hora.',
        'Não crie arquivos nem rode comandos. Ao terminar, responda em uma ou duas frases, em português do Brasil, o que desenhou.',
      ].join('\n'),
      resume: r.session_id,
      readOnly: true,
      mcp: { command: CONTAINERS ? 'node' : process.execPath, args: [tools.bridge, tools.socket] },
      env,
      container: CONTAINERS
        ? { name: containerName('lousa', `${id}-${Date.now()}`), mounts: [{ path: dir }, ...homeMounts(env), { ...runMount(tools.dir), readOnly: true }] }
        : undefined,
      onEvent: (e) => {
        if (e.type === 'start') db.prepare('UPDATE lousas SET session_id = ? WHERE id = ?').run(e.sessionId, id)
        if (e.type === 'text') texts.push(e.text)
        if (e.type === 'result' && !e.ok) failure = e.error ?? 'O agente não terminou'
      },
    })
    await session.done
    if (failure) throw new HttpError(502, failure)
    return { reply: texts.at(-1)?.trim() || 'Pronto.' }
  } finally {
    tools?.close()
    running.delete(id)
  }
}
