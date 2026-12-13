import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import type { OficinaContext, OficinaContextDetail, OficinaDoc, OficinaEntry, OficinaFile, OficinaRepo, OficinaRepoSummary, User } from '@studio/shared'
import { gerarOuFalhar, LIMITE } from './apple-ia.ts'
import * as g from './git.ts'
import { HttpError } from './http-error.ts'
import { terminalContext } from './terminal-sessions.ts'
import { claudeBin, terminalEnv } from './terminals.ts'

const exec = promisify(execFile)
const MAX_FILE = 2 * 1024 * 1024

// check-ignore sai com 1 quando nada é ignorado; a saída continua valendo.
async function gitOut(cwd: string, args: string[]): Promise<string | null> {
  try {
    return (await exec('git', args, { cwd, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } })).stdout
  } catch (e) {
    const out = (e as { stdout?: string }).stdout
    return typeof out === 'string' && out ? out : null
  }
}

const inside = (dir: string, p: string) => p === dir || p.startsWith(dir + path.sep)
const configDir = (env?: Record<string, string>) => env?.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), '.claude')
// O Claude guarda sessões e memória numa pasta com o caminho do projeto trocando o que não é letra ou número por "-".
const projectDir = (root: string, env?: Record<string, string>) => path.join(configDir(env), 'projects', root.replace(/[^a-zA-Z0-9]/g, '-'))

// Arquivos do projeto e a configuração do Claude (CLAUDE.md global e memória); nada fora disso.
function allowed(user: User, id: string, input: string) {
  const { root, env } = terminalContext(user, id)
  const p = path.resolve(input)
  if (!inside(root, p) && !inside(configDir(env), p)) throw new HttpError(403, 'Arquivo fora do projeto')
  return p
}

export async function listDir(user: User, id: string, input?: string): Promise<OficinaEntry[]> {
  const { root } = terminalContext(user, id)
  const dir = input ? allowed(user, id, input) : root
  const dirents = fs.readdirSync(dir, { withFileTypes: true })
  const isDir = (d: fs.Dirent) => d.isDirectory() || (d.isSymbolicLink() && fs.statSync(path.join(dir, d.name), { throwIfNoEntry: false })?.isDirectory() === true)
  const items = dirents.map((d) => ({ name: d.name, dir: isDir(d) }))

  const ignored = new Set<string>()
  const changed = new Set<string>()
  const branches = new Map<string, string>()
  const top = (await gitOut(dir, ['rev-parse', '--show-toplevel']))?.trim()
  if (top) {
    const names = items.filter((i) => i.name !== '.git').map((i) => (i.dir ? `${i.name}/` : i.name))
    const out = names.length ? await gitOut(dir, ['check-ignore', '--', ...names]) : null
    for (const l of out?.split('\n') ?? []) if (l) ignored.add(l.replace(/\/$/, ''))
    const prefix = path.relative(fs.realpathSync(top), fs.realpathSync(dir))
    const status = (await gitOut(dir, ['status', '--porcelain', '-z', '--', '.'])) ?? ''
    for (const rec of status.split('\0')) {
      const rel = rec.slice(3).replace(/\/$/, '')
      if (rec.length < 4) continue
      const local = prefix ? (rel.startsWith(prefix + '/') ? rel.slice(prefix.length + 1) : null) : rel
      if (local) changed.add(local.split('/')[0])
    }
  } else {
    // Pasta que não é repo mas tem repos dentro (workspace): cada repo mostra a branch e se tem mudança.
    await Promise.all(
      items
        .filter((i) => i.dir && fs.existsSync(path.join(dir, i.name, '.git')))
        .map(async (i) => {
          const repo = path.join(dir, i.name)
          const [status, branch] = await Promise.all([gitOut(repo, ['status', '--porcelain']), gitOut(repo, ['branch', '--show-current'])])
          if (status?.trim()) changed.add(i.name)
          branches.set(i.name, branch?.trim() || 'sem branch')
        }),
    )
  }
  return items
    .map((i) => ({ name: i.name, path: path.join(dir, i.name), dir: i.dir, ignored: i.name === '.git' || ignored.has(i.name), changed: changed.has(i.name), branch: branches.get(i.name) }))
    .sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name, 'pt-BR'))
}

// Busca por nome; .git e node_modules ficam de fora só da busca, para ela não varrer milhares de arquivos.
export function search(user: User, id: string, q: string): string[] {
  const { root } = terminalContext(user, id)
  const needle = q.trim().toLowerCase()
  if (!needle) return []
  const found: string[] = []
  const queue = [root]
  let visited = 0
  while (queue.length && found.length < 200 && visited < 20000) {
    const dir = queue.shift()!
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const d of entries) {
      visited++
      const full = path.join(dir, d.name)
      if (d.isDirectory()) {
        if (d.name !== '.git' && d.name !== 'node_modules') queue.push(full)
      } else if (path.relative(root, full).toLowerCase().includes(needle)) found.push(full)
    }
  }
  return found
}

export function readFile(user: User, id: string, input: string): OficinaFile {
  const p = allowed(user, id, input)
  const stat = fs.statSync(p, { throwIfNoEntry: false })
  if (!stat?.isFile()) throw new HttpError(404, 'Arquivo não encontrado')
  const mtime = stat.mtimeMs
  if (stat.size > MAX_FILE) return { path: p, content: null, mtime, reason: 'too-big' }
  const buf = fs.readFileSync(p)
  if (buf.subarray(0, 8000).includes(0)) return { path: p, content: null, mtime, reason: 'binary' }
  return { path: p, content: buf.toString('utf8'), mtime }
}

export function fileVersion(user: User, id: string, input: string): { mtime: number | null } {
  return { mtime: fs.statSync(allowed(user, id, input), { throwIfNoEntry: false })?.mtimeMs ?? null }
}

// Com mtime, só grava se o arquivo ainda for o que o editor abriu; senão o Claude pode ter escrito nele no meio.
export function writeFile(user: User, id: string, input: string, content: string, mtime?: number): { mtime: number } {
  const p = allowed(user, id, input)
  if (!fs.existsSync(path.dirname(p))) throw new HttpError(404, 'Pasta não encontrada')
  const current = fs.statSync(p, { throwIfNoEntry: false })?.mtimeMs
  if (mtime !== undefined && current !== undefined && current !== mtime) throw new HttpError(409, 'O arquivo mudou desde que você abriu')
  fs.writeFileSync(p, content)
  return { mtime: fs.statSync(p).mtimeMs }
}

export function create(user: User, id: string, input: string, dir: boolean) {
  const p = allowed(user, id, input)
  if (fs.existsSync(p)) throw new HttpError(409, `Já existe ${path.basename(p)} aqui`)
  if (dir) fs.mkdirSync(p, { recursive: true })
  else {
    fs.mkdirSync(path.dirname(p), { recursive: true })
    fs.writeFileSync(p, '')
  }
}

export function rename(user: User, id: string, input: string, name: string) {
  const p = allowed(user, id, input)
  if (p === terminalContext(user, id).root) throw new HttpError(403, 'Não dá para renomear a pasta do projeto')
  if (!name.trim() || name.includes('/')) throw new HttpError(400, 'Nome inválido')
  const to = allowed(user, id, path.join(path.dirname(p), name.trim()))
  if (to === p) return
  if (fs.existsSync(to)) throw new HttpError(409, `Já existe ${path.basename(to)} aqui`)
  fs.renameSync(p, to)
}

export function remove(user: User, id: string, input: string) {
  const p = allowed(user, id, input)
  const { root, env } = terminalContext(user, id)
  if (p === root || p === configDir(env)) throw new HttpError(403, 'Não dá para apagar essa pasta')
  fs.rmSync(p, { recursive: true, force: true })
}

// Repos do projeto: a própria pasta, se for repo, ou as subpastas que são (layout de workspace).
function repos(root: string) {
  if (fs.existsSync(path.join(root, '.git'))) return [root]
  return fs
    .readdirSync(root, { withFileTypes: true })
    .filter((d) => (d.isDirectory() || d.isSymbolicLink()) && fs.existsSync(path.join(root, d.name, '.git')))
    .map((d) => path.join(root, d.name))
}

// Usa o índice de verdade (o git só confere data e tamanho) e conta as linhas dos arquivos novos; não monta o diff.
export async function changesSummary(user: User, id: string): Promise<OficinaRepoSummary[]> {
  const { root } = terminalContext(user, id)
  const out = await Promise.all(
    repos(root).map(async (dir) => {
      const [branch, numstat, untracked] = await Promise.all([gitOut(dir, ['branch', '--show-current']), gitOut(dir, ['diff', 'HEAD', '--numstat']), gitOut(dir, ['ls-files', '--others', '--exclude-standard', '-z'])])
      let files = 0
      let added = 0
      let removed = 0
      for (const line of numstat?.split('\n') ?? []) {
        const [a, d] = line.split('\t')
        if (!line) continue
        files++
        added += Number(a) || 0
        removed += Number(d) || 0
      }
      for (const f of untracked?.split('\0') ?? []) {
        if (!f) continue
        files++
        const stat = fs.statSync(path.join(dir, f), { throwIfNoEntry: false })
        if (stat && stat.size < MAX_FILE) added += fs.readFileSync(path.join(dir, f), 'utf8').split('\n').length
      }
      return { name: path.basename(dir), branch: branch?.trim() || null, files, added, removed }
    }),
  )
  return out.sort((a, b) => b.files - a.files || a.name.localeCompare(b.name, 'pt-BR'))
}

export async function changes(user: User, id: string): Promise<OficinaRepo[]> {
  const { root } = terminalContext(user, id)
  const out = await Promise.all(
    repos(root).map(async (dir) => {
      const branch = (await gitOut(dir, ['branch', '--show-current']))?.trim() || null
      // Repo sem nenhum commit não tem HEAD para comparar.
      const files = await g.worktreeDiff(dir, 'HEAD').catch(() => [])
      return { name: path.basename(dir), branch, files }
    }),
  )
  return out.sort((a, b) => b.files.length - a.files.length || a.name.localeCompare(b.name, 'pt-BR'))
}

// Mensagem de commit escrita pela IA da Apple; com diff grande ela só vê o começo.
export async function commitSugerido(user: User, id: string, name: string): Promise<{ mensagem: string }> {
  const { root } = terminalContext(user, id)
  const dir = repos(root).find((d) => path.basename(d) === name)
  if (!dir) throw new HttpError(404, 'Repositório não encontrado')
  const [stat, diff, untracked] = await Promise.all([
    gitOut(dir, ['diff', 'HEAD', '--stat']),
    gitOut(dir, ['diff', 'HEAD', '--unified=1']),
    gitOut(dir, ['ls-files', '--others', '--exclude-standard']),
  ])
  const prompt = [stat?.trim() && `Arquivos alterados:\n${stat.trim()}`, untracked?.trim() && `Arquivos novos:\n${untracked.trim()}`, diff?.trim() && `Diff:\n${diff.trim()}`]
    .filter(Boolean)
    .join('\n\n')
    .slice(0, LIMITE)
  if (!prompt) throw new HttpError(400, 'Sem mudanças neste repositório')
  const mensagem = await gerarOuFalhar(
    `Escreva a mensagem de commit para estas mudanças: uma linha, em português do Brasil, dizendo o que muda para quem usa. Responda só com a mensagem, sem aspas.`,
    prompt,
  )
  return { mensagem: mensagem.replace(/^["'`]+|["'`]+$/g, '').trim() }
}

function sessionPath(sessionId: string, env?: Record<string, string>) {
  const dir = path.join(configDir(env), 'projects')
  if (!fs.existsSync(dir)) return null
  for (const p of fs.readdirSync(dir)) {
    const file = path.join(dir, p, `${sessionId}.jsonl`)
    if (fs.existsSync(file)) return file
  }
  return null
}

type Usage = { input_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number; output_tokens?: number }

// Quanto da janela a conversa ocupa: o uso da última resposta do Claude (a entrada dela é a conversa inteira).
export function context(user: User, id: string): OficinaContext {
  const { sessionId, env } = terminalContext(user, id)
  const file = sessionId && sessionPath(sessionId, env)
  if (!file) return null
  const size = fs.statSync(file).size
  const len = Math.min(size, 512 * 1024)
  const buf = Buffer.alloc(len)
  const fd = fs.openSync(file, 'r')
  fs.readSync(fd, buf, 0, len, size - len)
  fs.closeSync(fd)
  const lines = buf.toString('utf8').split('\n').reverse()
  for (const line of lines) {
    if (!line.includes('"usage"')) continue
    try {
      const m = JSON.parse(line) as { type?: string; isSidechain?: boolean; message?: { model?: string; usage?: Usage } }
      const u = m.message?.usage
      if (m.type !== 'assistant' || m.isSidechain || !u) continue
      const used = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.output_tokens ?? 0)
      return { used, window: contextWindow(m.message?.model, used, env) }
    } catch {
      // Linha cortada no começo do trecho lido.
    }
  }
  return null
}

// A janela vem do autoCompactWindow do settings.json do Claude; sem ele, 200 mil (ou 1 milhão se já passou disso).
function contextWindow(model: string | undefined, used: number, env?: Record<string, string>) {
  try {
    const settings = JSON.parse(fs.readFileSync(path.join(configDir(env), 'settings.json'), 'utf8')) as { modelSettings?: Record<string, { autoCompactWindow?: number }> }
    const w = model && settings.modelSettings?.[model]?.autoCompactWindow
    if (w) return w
  } catch {
    // Sem settings.json.
  }
  return used > 200_000 || model?.includes('[1m]') ? 1_000_000 : 200_000
}

export function instructions(user: User, id: string): OficinaDoc[] {
  const { root, env } = terminalContext(user, id)
  const candidates: OficinaDoc[] = [
    { label: 'Global', path: path.join(configDir(env), 'CLAUDE.md') },
    ...['CLAUDE.md', 'CLAUDE.local.md', '.claude/CLAUDE.md', 'AGENTS.md'].map((f) => ({ label: 'Projeto', path: path.join(root, f) })),
    ...repos(root)
      .filter((r) => r !== root)
      .flatMap((r) => ['CLAUDE.md', 'AGENTS.md'].map((f) => ({ label: path.basename(r), path: path.join(r, f) }))),
  ]
  return candidates.filter((d) => fs.existsSync(d.path))
}

const memoryDir = (user: User, id: string) => {
  const { root, env } = terminalContext(user, id)
  return path.join(projectDir(root, env), 'memory')
}

export function memories(user: User, id: string): OficinaDoc[] {
  const dir = memoryDir(user, id)
  if (!fs.existsSync(dir)) return []
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.md'))
    .map((f) => {
      const file = path.join(dir, f)
      const head = fs.readFileSync(file, 'utf8').slice(0, 2000)
      const description = head.match(/^description:\s*(.+)$/m)?.[1]?.trim()
      return { label: f === 'MEMORY.md' ? 'Índice' : (head.match(/^name:\s*(.+)$/m)?.[1]?.trim() ?? f.replace(/\.md$/, '')), path: file, description }
    })
    .sort((a, b) => Number(b.label === 'Índice') - Number(a.label === 'Índice') || a.label.localeCompare(b.label, 'pt-BR'))
}

// Apaga a memória e tira a linha que aponta para ela no MEMORY.md.
export function deleteMemory(user: User, id: string, input: string) {
  const dir = memoryDir(user, id)
  const p = path.resolve(input)
  if (path.dirname(p) !== dir || path.basename(p) === 'MEMORY.md') throw new HttpError(403, 'Só dá para apagar arquivos de memória')
  fs.rmSync(p, { force: true })
  const index = path.join(dir, 'MEMORY.md')
  if (!fs.existsSync(index)) return
  const name = path.basename(p)
  const lines = fs.readFileSync(index, 'utf8').split('\n')
  fs.writeFileSync(index, lines.filter((l) => !l.includes(`(${name})`)).join('\n'))
}

// "84.5k", "1m", "~110", "< 20" → número aproximado.
const parseTokens = (v: string) => {
  const m = v.replace(/[~<\s,]/g, '').match(/^([\d.]+)([km]?)$/i)
  return m ? Math.round(Number(m[1]) * (m[2].toLowerCase() === 'k' ? 1e3 : m[2].toLowerCase() === 'm' ? 1e6 : 1)) : 0
}

const tableRows = (block: string) =>
  block
    .split('\n')
    .filter((l) => l.startsWith('|') && !/^\|[-| ]+\|$/.test(l))
    .slice(1)
    .map((l) => l.slice(1, -1).split('|').map((c) => c.trim()))

// Roda o /context numa cópia da conversa que não é gravada: não chama a API nem mexe na conversa do terminal.
export async function contextDetail(user: User, id: string): Promise<OficinaContextDetail> {
  const { root, sessionId, env } = terminalContext(user, id)
  if (!sessionId || !sessionPath(sessionId, env)) throw new HttpError(404, 'A conversa deste terminal ainda não começou')
  const full = terminalEnv(env)
  const { stdout } = await exec(claudeBin(full), ['-p', '--resume', sessionId, '--fork-session', '--no-session-persistence', '/context'], { cwd: root, env: full, maxBuffer: 16 * 1024 * 1024, timeout: 60_000 })
  const tokens = stdout.match(/\*\*Tokens:\*\*\s*([\d.]+[km]?)\s*\/\s*([\d.]+[km]?)/i)
  if (!tokens) throw new HttpError(502, 'O Claude não devolveu o uso do contexto')
  const parts = stdout.split(/^### /m)
  const categories = tableRows(parts.find((p) => p.startsWith('Estimated usage')) ?? '').map(([name, t]) => ({ name, tokens: parseTokens(t), deferred: name.includes('(deferred)') }))
  const sections = parts
    .filter((p) => !p.startsWith('Estimated usage') && !p.startsWith('#'))
    .map((p) => ({ title: p.split('\n')[0].trim(), rows: tableRows(p).map((c) => ({ name: c[0], detail: c.length > 2 ? c[1] : '', tokens: c[c.length - 1] })) }))
    .filter((s) => s.rows.length)
  return { model: stdout.match(/\*\*Model:\*\*\s*(\S+)/)?.[1] ?? '', used: parseTokens(tokens[1]), window: parseTokens(tokens[2]), categories, sections }
}
