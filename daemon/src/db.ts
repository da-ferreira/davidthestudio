import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'

export const DATA_DIR = process.env.STUDIO_DATA ?? path.join(os.homedir(), '.studio')
fs.mkdirSync(DATA_DIR, { recursive: true })

export const db = new Database(path.join(DATA_DIR, 'studio.db'))
db.pragma('journal_mode = WAL')

db.exec(`
  CREATE TABLE IF NOT EXISTS workspaces (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    path TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`)

db.exec(`
  CREATE TABLE IF NOT EXISTS tickets (
    num INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL UNIQUE,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id),
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    repos TEXT NOT NULL,
    model TEXT NOT NULL,
    status TEXT NOT NULL,
    branch TEXT NOT NULL,
    task_dir TEXT NOT NULL,
    session_id TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
  CREATE TABLE IF NOT EXISTS events (
    ticket_id TEXT NOT NULL REFERENCES tickets(id),
    seq INTEGER NOT NULL,
    at TEXT NOT NULL,
    data TEXT NOT NULL,
    PRIMARY KEY (ticket_id, seq)
  );
`)

db.exec(`
  CREATE TABLE IF NOT EXISTS test_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ticket_id TEXT NOT NULL REFERENCES tickets(id),
    repo TEXT NOT NULL,
    command TEXT NOT NULL,
    status TEXT NOT NULL,
    exit_code INTEGER,
    output TEXT NOT NULL DEFAULT '',
    started_at TEXT NOT NULL,
    finished_at TEXT
  );
`)

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    email TEXT NOT NULL,
    password TEXT NOT NULL,
    admin INTEGER NOT NULL DEFAULT 0,
    disabled_at TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id),
    expires_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS invites (
    id TEXT PRIMARY KEY,
    token TEXT NOT NULL UNIQUE,
    created_by TEXT NOT NULL REFERENCES users(id),
    expires_at TEXT NOT NULL,
    used_by TEXT REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
  CREATE TABLE IF NOT EXISTS credentials (
    user_id TEXT NOT NULL REFERENCES users(id),
    kind TEXT NOT NULL,
    secret TEXT NOT NULL,
    account TEXT NOT NULL,
    PRIMARY KEY (user_id, kind)
  );
  CREATE TABLE IF NOT EXISTS conversations (
    num INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL UNIQUE,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id),
    title TEXT NOT NULL,
    agent TEXT NOT NULL,
    model TEXT NOT NULL,
    status TEXT NOT NULL,
    session_id TEXT,
    dir TEXT NOT NULL,
    created_by TEXT NOT NULL REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
  CREATE TABLE IF NOT EXISTS conversation_events (
    conversation_id TEXT NOT NULL REFERENCES conversations(id),
    seq INTEGER NOT NULL,
    at TEXT NOT NULL,
    data TEXT NOT NULL,
    PRIMARY KEY (conversation_id, seq)
  );
  CREATE TABLE IF NOT EXISTS improvements (
    num INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL UNIQUE,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id),
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'open',
    ticket_id TEXT,
    created_by TEXT REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
  CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id),
    source TEXT NOT NULL,
    external_id TEXT,
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    link TEXT,
    read_at TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (user_id, source, external_id)
  );
  CREATE TABLE IF NOT EXISTS repo_envs (
    workspace_id TEXT NOT NULL REFERENCES workspaces(id),
    repo TEXT NOT NULL,
    content TEXT NOT NULL,
    PRIMARY KEY (workspace_id, repo)
  );
  CREATE TABLE IF NOT EXISTS tutorials (
    num INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    prompt TEXT NOT NULL,
    model TEXT NOT NULL,
    demanda TEXT,
    context TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL,
    shots TEXT NOT NULL DEFAULT '[]',
    body TEXT,
    error TEXT,
    created_by TEXT NOT NULL REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
  CREATE TABLE IF NOT EXISTS github_kanbans (
    user_id TEXT NOT NULL REFERENCES users(id),
    project_id TEXT NOT NULL,
    title TEXT NOT NULL,
    PRIMARY KEY (user_id, project_id)
  );
  CREATE TABLE IF NOT EXISTS terminals (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id),
    folder TEXT NOT NULL,
    name TEXT,
    auto_title TEXT,
    demanda TEXT,
    session_id TEXT NOT NULL,
    archived_at TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
  CREATE TABLE IF NOT EXISTS terminal_folders (
    user_id TEXT NOT NULL REFERENCES users(id),
    folder TEXT NOT NULL,
    PRIMARY KEY (user_id, folder)
  );
  CREATE TABLE IF NOT EXISTS email_accounts (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id),
    address TEXT NOT NULL,
    secret TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (user_id, address)
  );
  CREATE TABLE IF NOT EXISTS lousas (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id),
    name TEXT NOT NULL,
    scene TEXT,
    thumbnail TEXT,
    session_id TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
  CREATE TABLE IF NOT EXISTS lousa_ops (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lousa_id TEXT NOT NULL REFERENCES lousas(id),
    data TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS david_conversas (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id),
    title TEXT NOT NULL,
    model TEXT NOT NULL,
    status TEXT NOT NULL,
    session_id TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
  CREATE TABLE IF NOT EXISTS david_eventos (
    conversa_id TEXT NOT NULL REFERENCES david_conversas(id),
    seq INTEGER NOT NULL,
    at TEXT NOT NULL,
    data TEXT NOT NULL,
    PRIMARY KEY (conversa_id, seq)
  );
  CREATE TABLE IF NOT EXISTS memorias (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id),
    categoria TEXT NOT NULL,
    texto TEXT NOT NULL,
    origem TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
  -- Triagem da IA da Apple por e-mail; id é "conta:uidValidity:uid", o mesmo dos avisos.
  CREATE TABLE IF NOT EXISTS email_triagem (
    id TEXT PRIMARY KEY,
    categoria TEXT NOT NULL,
    resumo TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
  -- Aparelhos que recebem os avisos por Web Push (celular, navegador); as chaves vêm do navegador.
  CREATE TABLE IF NOT EXISTS push_inscricoes (
    endpoint TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    aparelho TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
  -- Quantas vezes por dia cada tela foi aberta e cada ação foi usada; nada do conteúdo.
  CREATE TABLE IF NOT EXISTS uso (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    dia TEXT NOT NULL,
    tipo TEXT NOT NULL,
    nome TEXT NOT NULL,
    vezes INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, dia, tipo, nome)
  );
`)

// Antes havia um e-mail por pessoa, em credentials; os avisos dele ganham o id da conta na frente.
db.transaction(() => {
  for (const r of db.prepare("SELECT user_id, secret, account FROM credentials WHERE kind = 'email'").all() as { user_id: string; secret: string; account: string }[]) {
    const id = crypto.randomBytes(4).toString('hex')
    db.prepare('INSERT INTO email_accounts (id, user_id, address, secret) VALUES (?, ?, ?, ?)').run(id, r.user_id, r.account, r.secret)
    db.prepare("UPDATE notifications SET external_id = ? || ':' || external_id WHERE user_id = ? AND source = 'email' AND external_id IS NOT NULL").run(id, r.user_id)
  }
  db.prepare("DELETE FROM credentials WHERE kind = 'email'").run()
})()

// O antigo terminal na raiz (um por demanda e workspace) vira um terminal comum na pasta do workspace.
if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'root_terminals'").get()) {
  db.transaction(() => {
    db.exec(`
      INSERT INTO terminals (id, user_id, folder, demanda, session_id, created_at, updated_at)
      SELECT lower(hex(randomblob(4))), r.created_by, w.path,
        json_object('id', r.demanda_id, 'label', '#' || r.demanda_id, 'subject', '', 'url', ''),
        r.session_id, r.updated_at, r.updated_at
      FROM root_terminals r JOIN workspaces w ON w.id = r.workspace_id;
      DROP TABLE root_terminals;
    `)
  })()
}

// Colunas acrescentadas depois da criação da tabela.
const ticketCols = (db.prepare('PRAGMA table_info(tickets)').all() as { name: string }[]).map((c) => c.name)
// Memória por projeto: a pasta do projeto da Oficina; sem ela, vale para tudo.
const memoriaCols = (db.prepare('PRAGMA table_info(memorias)').all() as { name: string }[]).map((c) => c.name)
if (!memoriaCols.includes('projeto')) db.exec('ALTER TABLE memorias ADD COLUMN projeto TEXT')
// Verificação em duas etapas: o segredo do app autenticador, criptografado; sem ele, só a senha.
const userCols = (db.prepare('PRAGMA table_info(users)').all() as { name: string }[]).map((c) => c.name)
if (!userCols.includes('totp')) db.exec('ALTER TABLE users ADD COLUMN totp TEXT')
if (!ticketCols.includes('prs')) db.exec("ALTER TABLE tickets ADD COLUMN prs TEXT NOT NULL DEFAULT '{}'")
if (!ticketCols.includes('diff')) db.exec('ALTER TABLE tickets ADD COLUMN diff TEXT')
if (!ticketCols.includes('stage')) db.exec("ALTER TABLE tickets ADD COLUMN stage TEXT NOT NULL DEFAULT 'implement'")
if (!ticketCols.includes('agent')) db.exec("ALTER TABLE tickets ADD COLUMN agent TEXT NOT NULL DEFAULT 'claude'")
if (!ticketCols.includes('gates')) db.exec("ALTER TABLE tickets ADD COLUMN gates TEXT NOT NULL DEFAULT '[]'")
if (!ticketCols.includes('created_by')) db.exec('ALTER TABLE tickets ADD COLUMN created_by TEXT REFERENCES users(id)')
if (!ticketCols.includes('bases')) db.exec("ALTER TABLE tickets ADD COLUMN bases TEXT NOT NULL DEFAULT '{}'")
if (!ticketCols.includes('pick_repos')) db.exec('ALTER TABLE tickets ADD COLUMN pick_repos INTEGER NOT NULL DEFAULT 0')
if (!ticketCols.includes('demanda')) db.exec('ALTER TABLE tickets ADD COLUMN demanda TEXT')
if (!ticketCols.includes('autonomous')) db.exec('ALTER TABLE tickets ADD COLUMN autonomous INTEGER NOT NULL DEFAULT 0')
const testCols = (db.prepare('PRAGMA table_info(test_runs)').all() as { name: string }[]).map((c) => c.name)
if (!testCols.includes('tree')) db.exec('ALTER TABLE test_runs ADD COLUMN tree TEXT')
