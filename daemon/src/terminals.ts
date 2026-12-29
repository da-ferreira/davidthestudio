import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import * as pty from 'node-pty'
import type { TerminalLook, TerminalOut } from '@studio/shared'
import { CONTAINERS } from './containers.ts'
import { DATA_DIR } from './db.ts'
import { HttpError } from './http-error.ts'

// O Claude interativo de verdade num pty. O processo sobrevive a sair da tela;
// quem volta recebe o que já tinha saído e segue dali.
// plain: fim da saída sem sequências de controle, para ler o estado do Remote Control.
type Term = { proc: pty.IPty; buffer: string; plain: string; remote: string | null; clients: Set<(m: TerminalOut) => void>; onAttention?: (a: Attention) => void }
export type Size = { cols: number; rows: number }
export type Attention = { kind: 'fim' | 'permissao'; message: string }
export type Spec = { cwd: string; args: string[]; env?: Record<string, string>; onExit?: () => void; onTitle?: (title: string) => void; onAttention?: (a: Attention) => void }

const MAX_BUFFER = 1024 * 1024
const terms = new Map<string, Term>()

export const hasTerminal = (key: string) => terms.has(key)

// O node-pty 1.1 publica o spawn-helper sem permissão de execução; sem ela o spawn falha com posix_spawnp.
let helperReady = false
function ensureHelper() {
  if (helperReady || process.platform === 'win32') return
  const dir = path.dirname(createRequire(import.meta.url).resolve('node-pty/package.json'))
  for (const sub of [`prebuilds/${process.platform}-${process.arch}`, 'build/Release']) {
    const helper = path.join(dir, sub, 'spawn-helper')
    if (fs.existsSync(helper)) fs.chmodSync(helper, 0o755)
  }
  helperReady = true
}

export function claudeBin(env: Record<string, string | undefined>) {
  for (const dir of (env.PATH ?? '').split(':')) {
    const bin = path.join(dir, 'claude')
    if (dir && fs.existsSync(bin)) return bin
  }
  throw new HttpError(400, 'Claude Code não encontrado no PATH desta máquina; instale o claude para usar o terminal')
}

export function terminalEnv(env?: Record<string, string>) {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(env ?? process.env)) if (v !== undefined) out[k] = v
  // Variáveis do próprio daemon (app do Mac, sessão do Claude que o subiu) não podem vazar para o claude do terminal.
  for (const k of Object.keys(out)) if (k === 'ELECTRON_RUN_AS_NODE' || k === 'CLAUDECODE' || k.startsWith('STUDIO_') || k.startsWith('CLAUDE_CODE_')) delete out[k]
  out.TERM = 'xterm-256color'
  out.COLORTERM = 'truecolor'
  // Aberto pelo Finder o app não tem LANG, e o Claude desenha a tela com caracteres fora do ASCII.
  out.LANG ??= 'en_US.UTF-8'
  return out
}

// Cada ticket tem pasta nova; sem isso o Claude pergunta se confia nela toda vez.
export function trustFolder(cwd: string, env: Record<string, string>) {
  const file = env.CLAUDE_CONFIG_DIR ? path.join(env.CLAUDE_CONFIG_DIR, '.claude.json') : path.join(os.homedir(), '.claude.json')
  const dir = fs.realpathSync(cwd)
  try {
    const config = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {}
    config.projects ??= {}
    if (config.projects[dir]?.hasTrustDialogAccepted) return
    config.projects[dir] = { ...config.projects[dir], hasTrustDialogAccepted: true }
    // O Claude de outras sessões lê esse arquivo a qualquer momento; renomear evita que veja ele pela metade.
    const tmp = `${file}.studio-${process.pid}`
    fs.writeFileSync(tmp, JSON.stringify(config, null, 2), { mode: 0o600 })
    fs.renameSync(tmp, file)
  } catch {
    // Sem marcar, o Claude só faz a pergunta no terminal.
  }
}

const SESSIONS_DIR = path.join(DATA_DIR, 'sessions')
const sessionFile = (key: string) => path.join(SESSIONS_DIR, key.replace(':', '-'))

const quote = (s: string) => `'${s.replaceAll("'", "'\\''")}'`
const ATTENTION = '.aviso'

// /clear e /resume trocam a conversa por dentro; o hook deixa em disco qual é a atual, mesmo que o daemon morra antes.
// Stop e pedido de permissão viram aviso, como o iTerm fazia; o daemon pega o arquivo pelo watch.
function sessionHook(key: string) {
  fs.mkdirSync(SESSIONS_DIR, { recursive: true })
  watchAttention()
  const hook = (command: string) => [{ hooks: [{ type: 'command', command }] }]
  const notice = `cat > ${quote(sessionFile(key) + ATTENTION)}`
  return [
    '--settings',
    JSON.stringify({
      hooks: {
        SessionStart: hook(`cat > ${quote(sessionFile(key))}`),
        Stop: hook(notice),
        Notification: [{ matcher: 'permission_prompt', hooks: [{ type: 'command', command: notice }] }],
      },
    }),
  ]
}

let watching = false
function watchAttention() {
  if (watching) return
  watching = true
  fs.watch(SESSIONS_DIR, (_, name) => {
    if (!name?.endsWith(ATTENTION)) return
    const file = path.join(SESSIONS_DIR, name)
    let hook: { hook_event_name?: string; message?: string }
    try {
      hook = JSON.parse(fs.readFileSync(file, 'utf8'))
      fs.rmSync(file, { force: true })
    } catch {
      return
    }
    const term = [...terms].find(([k]) => sessionFile(k) + ATTENTION === file)?.[1]
    term?.onAttention?.(hook.hook_event_name === 'Notification' ? { kind: 'permissao', message: hook.message || 'Claude precisa da sua permissão' } : { kind: 'fim', message: 'Claude terminou' })
  })
}

// A conversa atual sem consumir o aviso do hook (o painel lateral só consulta).
export function peekSession(key: string): string | null {
  try {
    const id = (JSON.parse(fs.readFileSync(sessionFile(key), 'utf8')) as { session_id?: unknown }).session_id
    return typeof id === 'string' && /^[\w-]+$/.test(id) ? id : null
  } catch {
    return null
  }
}

// Devolve a conversa informada pelo hook, uma vez só.
export function takeSession(key: string): string | null {
  const file = sessionFile(key)
  if (!fs.existsSync(file)) return null
  try {
    const id = (JSON.parse(fs.readFileSync(file, 'utf8')) as { session_id?: unknown }).session_id
    return typeof id === 'string' && /^[\w-]+$/.test(id) ? id : null
  } catch {
    return null
  } finally {
    fs.rmSync(file, { force: true })
  }
}

export function openTerminal(key: string, spec: Spec, size: Size) {
  if (terms.has(key)) return
  if (CONTAINERS) throw new HttpError(409, 'O terminal ainda não roda no modo com containers')
  ensureHelper()
  const env = terminalEnv(spec.env)
  trustFolder(spec.cwd, env)
  const proc = pty.spawn(claudeBin(env), [...sessionHook(key), ...spec.args], { name: 'xterm-256color', cwd: spec.cwd, env, cols: size.cols, rows: size.rows })
  const term: Term = { proc, buffer: '', plain: '', remote: null, clients: new Set(), onAttention: spec.onAttention }
  terms.set(key, term)
  proc.onData((data) => {
    // O Claude manda o assunto da conversa como título da janela, com um símbolo de status na frente.
    for (const m of spec.onTitle ? data.matchAll(/\x1b\][02];([^\x07\x1b]*)(?:\x07|\x1b\\)/g) : []) {
      const title = m[1].replace(/^[^\p{L}\p{N}#]+/u, '').trim()
      if (title && title !== 'Claude Code') spec.onTitle!(title)
    }
    term.buffer = (term.buffer + data).slice(-MAX_BUFFER)
    readRemote(term, data)
    for (const send of term.clients) send({ type: 'data', data })
  })
  proc.onExit(({ exitCode }) => {
    terms.delete(key)
    for (const send of term.clients) send({ type: 'exit', code: exitCode })
    spec.onExit?.()
  })
}

// O Claude não expõe o estado do Remote Control; ele aparece só na tela, então lemos de lá.
function readRemote(term: Term, data: string) {
  term.plain = (term.plain + data.replace(/\x1b\[[0-9;?]*C/g, ' ').replace(/\x1b\[[0-9;?<>=]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()][0-9A-B]|\x1b./g, ' ')).replace(/\s+/g, ' ').slice(-4000)
  const on = term.plain.lastIndexOf('/remote-control is active')
  const off = term.plain.lastIndexOf('Remote Control disconnected')
  if (on > off) term.remote = term.plain.slice(on).match(/https:\/\/claude\.ai\/code\/session_\w+/)?.[0] ?? term.remote ?? ''
  else if (off > on) term.remote = null
}

export const remoteState = (key: string) => ({ on: terms.get(key)?.remote != null, url: terms.get(key)?.remote || null })

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

// Digita o /remote-control como a pessoa faria. Ctrl+U tira o que estava no prompt (volta com Ctrl+Y).
// Desligar abre um menu com "Disconnect" em primeiro e o cursor no último item.
export async function setRemote(key: string, on: boolean) {
  const term = terms.get(key)
  if (!term) throw new HttpError(409, 'O terminal não está aberto')
  if ((term.remote != null) === on) return remoteState(key)
  term.proc.write('\x15/remote-control')
  await wait(600)
  term.proc.write('\r')
  if (!on) {
    await wait(1500)
    term.proc.write('\x1b[A\x1b[A')
    await wait(300)
    term.proc.write('\r')
  }
  for (let i = 0; i < 40 && (term.remote != null) !== on; i++) await wait(250)
  if ((term.remote != null) !== on) throw new HttpError(504, on ? 'O Remote Control não confirmou a conexão; veja o terminal' : 'O Remote Control não confirmou a desconexão; veja o terminal')
  return remoteState(key)
}

export function attach(key: string, send: (m: TerminalOut) => void, size: Size): () => void {
  const term = terms.get(key)
  if (!term) {
    send({ type: 'exit', code: 0 })
    return () => {}
  }
  send({ type: 'ready' })
  if (term.buffer) send({ type: 'data', data: term.buffer })
  term.clients.add(send)
  // Mudar o tamanho e voltar faz o Claude redesenhar a tela inteira para quem acabou de chegar.
  resize(key, { cols: size.cols, rows: Math.max(size.rows - 1, 1) })
  resize(key, size)
  return () => term.clients.delete(send)
}

export function write(key: string, data: string) {
  terms.get(key)?.proc.write(data)
}

export function resize(key: string, size: Size) {
  const cols = Math.floor(size.cols)
  const rows = Math.floor(size.rows)
  if (cols > 0 && rows > 0) terms.get(key)?.proc.resize(cols, rows)
}

export function kill(key: string) {
  terms.get(key)?.proc.kill()
}

// Retomar uma sessão que nunca recebeu mensagem falha; aí o terminal começa outra.
export function sessionExists(sessionId: string, env?: Record<string, string>) {
  const dir = path.join(env?.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), '.claude'), 'projects')
  return fs.existsSync(dir) && fs.readdirSync(dir).some((p) => fs.existsSync(path.join(dir, p, `${sessionId}.jsonl`)))
}

const ANSI = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white', 'brightBlack', 'brightRed', 'brightGreen', 'brightYellow', 'brightBlue', 'brightMagenta', 'brightCyan', 'brightWhite']
const THEME_KEYS: Record<string, string> = {
  background: 'Background Color',
  foreground: 'Foreground Color',
  cursor: 'Cursor Color',
  cursorAccent: 'Cursor Text Color',
  selectionBackground: 'Selection Color',
  selectionForeground: 'Selected Text Color',
  ...Object.fromEntries(ANSI.map((name, i) => [name, `Ansi ${i} Color`])),
}

type ItermColor = { 'Red Component': number; 'Green Component': number; 'Blue Component': number }
const hex = (c: ItermColor) =>
  '#' + [c['Red Component'], c['Green Component'], c['Blue Component']].map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('')

function itermTheme(p: Record<string, unknown>, suffix: string) {
  const theme: Record<string, string> = {}
  for (const [name, key] of Object.entries(THEME_KEYS)) {
    const c = (p[`${key}${suffix}`] ?? p[key]) as ItermColor | undefined
    if (c && typeof c === 'object') theme[name] = hex(c)
  }
  return theme
}

// Lê o perfil padrão do iTerm2 ("JetBrainsMono-Regular 13" e as cores). Os nomes de fonte são PostScript; a tela carrega com local().
export function itermLook(): TerminalLook {
  const plist = path.join(os.homedir(), 'Library/Preferences/com.googlecode.iterm2.plist')
  if (process.platform !== 'darwin' || !fs.existsSync(plist)) return null
  try {
    const read = (key: string) => execFileSync('plutil', ['-extract', key, 'raw', '-o', '-', plist], { encoding: 'utf8' }).trim()
    const guid = read('Default Bookmark Guid')
    const profiles = JSON.parse(execFileSync('plutil', ['-extract', 'New Bookmarks', 'json', '-o', '-', plist], { encoding: 'utf8' })) as Record<string, unknown>[]
    const p = profiles.find((x) => x.Guid === guid) ?? profiles[0]
    const parse = (v: unknown) => (typeof v === 'string' ? v.match(/^(\S+)\s+([\d.]+)$/) : null)
    const normal = parse(p?.['Normal Font'])
    if (!normal) return null
    const nonAscii = p['Use Non-ASCII Font'] ? parse(p['Non Ascii Font']) : null
    // Com cores separadas por modo, o iTerm2 guarda as do escuro com o sufixo " (Dark)".
    const separate = !!p['Use Separate Colors for Light and Dark Mode']
    const light = itermTheme(p, separate ? ' (Light)' : '')
    const dark = itermTheme(p, separate ? ' (Dark)' : '')
    return { fonts: [normal[1], ...(nonAscii ? [nonAscii[1]] : [])], size: Number(normal[2]), theme: light.background && dark.background ? { light, dark } : null }
  } catch {
    return null
  }
}
