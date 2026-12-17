import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { NewTerminal, StudioTerminal, TerminalAtencao, TerminalDemanda, TerminalFolder, TerminalList, TerminalPatch, User } from '@studio/shared'
import { claudeEnv } from './connections.ts'
import { DATA_DIR, db } from './db.ts'
import * as demandas from './demandas/index.ts'
import { HttpError } from './http-error.ts'
import { memoriaDoProjeto } from './memoria.ts'
import { notifySystem } from './notifications.ts'
import * as term from './terminals.ts'

type Row = { id: string; folder: string; name: string | null; auto_title: string | null; demanda: string | null; session_id: string; archived_at: string | null; updated_at: string }

const key = (id: string) => `terminal:${id}`
const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')"
const short = (dir: string) => (dir === os.homedir() || dir.startsWith(os.homedir() + path.sep) ? '~' + dir.slice(os.homedir().length) : dir)

function getRow(user: User, id: string): Row {
  const row = db.prepare('SELECT * FROM terminals WHERE id = ? AND user_id = ?').get(id, user.id) as Row | undefined
  if (!row) throw new HttpError(404, 'Terminal não encontrado')
  return row
}

function folderPath(input: string) {
  const dir = path.resolve(input.trim().replace(/^~(?=$|\/)/, os.homedir()))
  if (!input.trim() || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new HttpError(400, `Pasta não encontrada: ${dir}`)
  return dir
}

const demandaOf = async (user: User, id: string): Promise<TerminalDemanda> => {
  const d = await demandas.getDemanda(user, id)
  return { id: d.id, label: d.label, subject: d.subject, url: d.url }
}

// Último aviso do Claude (terminou ou pediu permissão) que a pessoa ainda não respondeu; some quando ela digita.
const atencao = new Map<string, TerminalAtencao>()
export const responder = (id: string) => atencao.delete(id)

function toTerminal(r: Row): StudioTerminal {
  const demanda = r.demanda ? (JSON.parse(r.demanda) as TerminalDemanda) : null
  return {
    id: r.id,
    folder: r.folder,
    title: r.name || r.auto_title || (demanda ? `${demanda.label} ${demanda.subject}`.trim() : 'Nova conversa'),
    demanda,
    running: term.hasTerminal(key(r.id)),
    atencao: term.hasTerminal(key(r.id)) ? (atencao.get(r.id) ?? null) : null,
    archived: !!r.archived_at,
    updatedAt: r.updated_at,
  }
}

export function listTerminals(user: User): TerminalList {
  const own = (db.prepare('SELECT * FROM terminals WHERE user_id = ?').all(user.id) as Row[]).map(toTerminal)
  const terminals = own.sort((a, b) => Number(b.running) - Number(a.running) || b.updatedAt.localeCompare(a.updatedAt))

  // Pastas que foram workspaces continuam como projetos; o cadastro antigo fica só para isto.
  const names = new Map((db.prepare('SELECT name, path FROM workspaces').all() as { name: string; path: string }[]).map((w) => [w.path, w.name]))
  const added = (db.prepare('SELECT folder FROM terminal_folders WHERE user_id = ?').all(user.id) as { folder: string }[]).map((r) => r.folder)
  const used = new Set(terminals.map((t) => t.folder))
  const projects = [...new Set([...names.keys(), ...added, ...used])]
    .map((folder) => ({ folder, path: short(folder), name: names.get(folder) ?? path.basename(folder) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
  return { projects, terminals }
}

export function addFolder(user: User, input: string): TerminalFolder {
  const folder = folderPath(input)
  db.prepare('INSERT OR IGNORE INTO terminal_folders (user_id, folder) VALUES (?, ?)').run(user.id, folder)
  return { folder, path: short(folder), name: path.basename(folder) }
}

// Pastas onde o Claude já rodou nesta máquina. O nome da pasta de sessões perde as barras; o caminho vem de dentro do arquivo.
export function recentFolders(user: User): TerminalFolder[] {
  const root = path.join(claudeEnv(user)?.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), '.claude'), 'projects')
  if (!fs.existsSync(root)) return []
  const shown = new Set(listTerminals(user).projects.map((p) => p.folder))
  const latest = fs.readdirSync(root, { withFileTypes: true }).flatMap((d) => {
    if (!d.isDirectory()) return []
    const dir = path.join(root, d.name)
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')).map((f) => path.join(dir, f))
    const newest = files.map((file) => ({ file, at: fs.statSync(file).mtimeMs })).sort((a, b) => b.at - a.at)[0]
    return newest ? [newest] : []
  })
  const out: TerminalFolder[] = []
  for (const { file } of latest.sort((a, b) => b.at - a.at)) {
    const head = Buffer.alloc(64 * 1024)
    const fd = fs.openSync(file, 'r')
    const read = fs.readSync(fd, head, 0, head.length, 0)
    fs.closeSync(fd)
    const found = head.toString('utf8', 0, read).match(/"cwd":("(?:[^"\\]|\\.)*")/)
    const folder = found ? (JSON.parse(found[1]) as string) : null
    if (!folder || shown.has(folder) || folder.startsWith(DATA_DIR) || folder.startsWith('/private/') || !fs.existsSync(folder)) continue
    shown.add(folder)
    out.push({ folder, path: short(folder), name: path.basename(folder) })
    if (out.length === 8) break
  }
  return out
}

export async function createTerminal(user: User, input: NewTerminal): Promise<{ id: string }> {
  const folder = folderPath(input.folder ?? '')
  const demanda = input.demanda ? await demandaOf(user, input.demanda) : null
  const id = randomUUID().slice(0, 8)
  db.prepare('INSERT INTO terminals (id, user_id, folder, name, demanda, session_id) VALUES (?, ?, ?, ?, ?, ?)').run(id, user.id, folder, input.name?.trim() || null, demanda && JSON.stringify(demanda), randomUUID())
  return { id }
}

export async function updateTerminal(user: User, id: string, p: TerminalPatch) {
  getRow(user, id)
  if (p.name !== undefined) db.prepare('UPDATE terminals SET name = ? WHERE id = ?').run(p.name.trim() || null, id)
  if (p.demanda !== undefined) {
    const demanda = p.demanda ? await demandaOf(user, p.demanda) : null
    db.prepare('UPDATE terminals SET demanda = ? WHERE id = ?').run(demanda && JSON.stringify(demanda), id)
  }
  if (p.archived !== undefined) {
    if (p.archived) term.kill(key(id))
    db.prepare(`UPDATE terminals SET archived_at = ${p.archived ? NOW : 'NULL'} WHERE id = ?`).run(id)
  }
}

export function terminalKey(user: User, id: string) {
  getRow(user, id)
  return key(id)
}

export function stopTerminal(user: User, id: string) {
  getRow(user, id)
  term.kill(key(id))
}

// Abre o Claude na pasta, retomando a conversa guardada. Se já está aberto, só devolve a chave.
export async function startTerminal(user: User, id: string, size: term.Size): Promise<string> {
  const row = getRow(user, id)
  if (term.hasTerminal(key(id))) return key(id)
  const cwd = folderPath(row.folder)
  const env = claudeEnv(user)
  let demanda = row.demanda ? (JSON.parse(row.demanda) as TerminalDemanda) : null
  // Os que vieram do antigo terminal na raiz só têm o id da demanda.
  if (demanda && !demanda.url) demanda = await demandaOf(user, demanda.id).catch(() => demanda)
  const adopt = () => {
    const current = term.takeSession(key(id))
    if (current) db.prepare('UPDATE terminals SET session_id = ? WHERE id = ?').run(current, id)
    return current
  }
  const sessionId = adopt() ?? row.session_id
  const resume = term.sessionExists(sessionId, env)
  // Só a referência: o conteúdo vem pelo MCP "david", que usa a conexão do studio sem entregar a chave.
  const memoria = memoriaDoProjeto(user.id, cwd)
  const extra = [
    demanda?.url && `Você está trabalhando na demanda ${demanda.label} do ${demandas.NOME[demandas.origem(demanda.id)]}: ${demanda.subject}\n${demanda.url}\nLeia a descrição, os anexos e os comentários com ler_demanda (id "${demanda.id}") do MCP "david"; o acesso direto à API pede credencial que esta sessão não tem.`,
    memoria && `Memória do david the studio para este projeto (o geral está em listar_memorias do MCP "david"):\n${memoria}`,
  ].filter(Boolean)
  const context = extra.length ? ['--append-system-prompt', extra.join('\n\n')] : []
  const touch = () => db.prepare(`UPDATE terminals SET updated_at = ${NOW} WHERE id = ?`).run(id)
  let title = row.auto_title
  term.openTerminal(key(id), {
    cwd,
    env,
    args: [...(resume ? ['--resume', sessionId] : ['--session-id', sessionId]), ...context],
    onExit: () => {
      adopt()
      touch()
    },
    onTitle: (t) => {
      if (t === title) return
      title = t
      db.prepare('UPDATE terminals SET auto_title = ? WHERE id = ?').run(t, id)
    },
    onAttention: (a) => {
      atencao.set(id, { kind: a.kind, message: a.message, at: new Date().toISOString() })
      const name = (db.prepare('SELECT name FROM terminals WHERE id = ?').get(id) as { name: string | null } | undefined)?.name
      notifySystem(a.message, [name || title, path.basename(cwd)].filter(Boolean).join(' · '), `/terminais?t=${id}`)
    },
  }, size)
  db.prepare('UPDATE terminals SET demanda = ?, archived_at = NULL WHERE id = ?').run(demanda && JSON.stringify(demanda), id)
  touch()
  return key(id)
}

export function openTerminalDemandas(): string[] {
  const rows = db.prepare('SELECT id, demanda FROM terminals WHERE demanda IS NOT NULL').all() as { id: string; demanda: string }[]
  return rows.filter((r) => term.hasTerminal(key(r.id))).map((r) => (JSON.parse(r.demanda) as TerminalDemanda).id)
}

// Onde o Claude do terminal trabalha e qual conversa está aberta, para o painel lateral da Oficina.
export function terminalContext(user: User, id: string): { root: string; sessionId: string | null; env: Record<string, string> | undefined } {
  const env = claudeEnv(user)
  const row = getRow(user, id)
  return { root: folderPath(row.folder), sessionId: term.peekSession(key(id)) ?? row.session_id, env }
}
