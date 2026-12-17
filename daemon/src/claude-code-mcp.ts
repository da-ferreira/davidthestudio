import { randomBytes, timingSafeEqual } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { DemandaDetail, DemandaPerson, EmailAddress, EmailSummary } from '@studio/shared'
import { claudeCli, credential, dropCredential, saveCredential } from './connections.ts'
import { CONTAINERS, RUN_DIR } from './containers.ts'
import { db } from './db.ts'
import * as demandas from './demandas/index.ts'
import { downloadAttachment } from './demandas/openproject.ts'
import * as email from './email.ts'
import { HttpError } from './http-error.ts'
import { LOUSA_TOOLS } from './lousas.ts'
import { MEMORIA_TOOLS } from './memoria.ts'
import { NAVEGADOR_TOOLS } from './navegador.ts'
import { guessType } from './preview.ts'
import { BRIDGE, listenTools, type Tool } from './studio-tools.ts'

// Servidor MCP que o Claude Code da pessoa (fora do studio e na Oficina) usa para ler o e-mail conectado
// aqui (só leitura), ler, comentar, editar comentários e anexar arquivos nas demandas (OpenProject e GitHub), desenhar no Quadro, ler e guardar a memória e usar o navegador do app. O token gravado no registro do Claude Code diz de quem é.
const NAME = 'david'
const SOCKET = path.join(RUN_DIR, 'claude-code.sock')
const BRIDGE_COPY = path.join(RUN_DIR, 'mcp-bridge.mjs')
const ATTACHMENTS = path.join(os.tmpdir(), 'david-anexos')
const MAX_BODY = 100_000
const MAX_ANEXO = 30 * 1024 * 1024

type Owner = { id: string; admin: boolean }
type Args = Record<string, unknown>

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
const who = (a: EmailAddress | null) => (a ? (a.name ? `${a.name} <${a.address}>` : a.address) : '(sem remetente)')
const when = (iso: string) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })

// Aceita o endereço ou o id da conta; sem nenhum, a primeira.
function account(user: Owner, conta: unknown) {
  const c = str(conta)
  const found = c && email.emailStatus(user).accounts.find((a) => a.address.toLowerCase() === c.toLowerCase())
  return email.account(user, found ? found.id : c)
}

function line(m: EmailSummary) {
  const marks = [!m.seen && 'não lido', m.flagged && 'com estrela', m.hasAttachments && 'com anexo'].filter(Boolean).join(', ')
  return `- uid ${m.uid} · ${when(m.date)} · ${who(m.from)}\n  ${m.subject || '(sem assunto)'}${marks ? ` [${marks}]` : ''}`
}

function htmlToText(html: string) {
  return html
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\n\s*\n\s*\n+/g, '\n\n')
    .trim()
}

const CONTA = { type: 'string', description: 'Endereço ou id da conta. Sem ela, a primeira conectada.' }
const PASTA = { type: 'string', description: 'Caminho da pasta (veja listar_pastas_email). Padrão: INBOX.' }

export const EMAIL_TOOLS: Tool<Owner>[] = [
  {
    name: 'listar_pastas_email',
    description: 'Lista as contas de e-mail conectadas no david the studio e as pastas de uma delas, com não lidos e total.',
    inputSchema: { type: 'object', properties: { conta: CONTA } },
    run: async (a, user) => {
      const accounts = email.emailStatus(user).accounts
      const acc = account(user, a.conta)
      const folders = await email.listFolders(acc)
      return [
        `Contas: ${accounts.map((x) => `${x.address} (id ${x.id})`).join(', ')}`,
        `Pastas de ${acc.address}:`,
        ...folders.map((f) => `- ${f.path}${f.name !== f.path ? ` (${f.name})` : ''} · ${f.unread} não lidos de ${f.total}`),
      ].join('\n')
    },
  },
  {
    name: 'listar_emails',
    description:
      'Lista e-mails de uma pasta, os mais recentes primeiro, 50 por página. ' +
      'busca procura no assunto, no remetente e no destinatário (não no corpo). Use o uid em ler_email.',
    inputSchema: {
      type: 'object',
      properties: { conta: CONTA, pasta: PASTA, busca: { type: 'string' }, pagina: { type: 'number' } },
    },
    run: async (a, user) => {
      const acc = account(user, a.conta)
      const pasta = str(a.pasta) ?? 'INBOX'
      const page = await email.listMessages(acc, { pasta, pagina: String(a.pagina ?? 1), q: str(a.busca) })
      const pages = Math.max(1, Math.ceil(page.total / page.pageSize))
      const head = `${acc.address} · ${pasta} · página ${Number(a.pagina) || 1} de ${pages} · ${page.total} e-mails${str(a.busca) ? ` com "${str(a.busca)}"` : ''}`
      return page.items.length ? `${head}\n${page.items.map(line).join('\n')}` : `${head}\nNenhum e-mail.`
    },
  },
  {
    name: 'ler_email',
    description: 'Lê um e-mail inteiro: cabeçalhos, corpo em texto e lista de anexos. Não marca como lido.',
    inputSchema: { type: 'object', properties: { conta: CONTA, pasta: PASTA, uid: { type: 'number' } }, required: ['uid'] },
    run: async (a, user) => {
      const acc = account(user, a.conta)
      const m = await email.getMessage(acc, str(a.pasta) ?? 'INBOX', Number(a.uid), false)
      let body = m.text.trim() || (m.html ? htmlToText(m.html) : '')
      if (body.length > MAX_BODY) body = `${body.slice(0, MAX_BODY)}\n\n[corpo cortado em ${MAX_BODY} caracteres]`
      const list = (xs: EmailAddress[]) => xs.map(who).join(', ')
      return [
        `De: ${who(m.from)}`,
        `Para: ${list(m.to)}`,
        m.cc.length > 0 && `Cc: ${list(m.cc)}`,
        m.replyTo.length > 0 && `Responder para: ${list(m.replyTo)}`,
        `Data: ${when(m.date)}`,
        `Assunto: ${m.subject || '(sem assunto)'}`,
        m.invite && `Convite: ${m.invite.title} · ${when(m.invite.start)}${m.invite.location ? ` · ${m.invite.location}` : ''}${m.invite.link ? ` · ${m.invite.link}` : ''}`,
        m.attachments.length > 0 && `Anexos (use ler_anexo com o índice):\n${m.attachments.map((x) => `- ${x.index}: ${x.fileName} (${x.contentType}, ${Math.ceil(x.size / 1024)} KB)`).join('\n')}`,
        '',
        body || '(sem corpo)',
      ]
        .filter((x) => typeof x === 'string')
        .join('\n')
    },
  },
  {
    name: 'ler_anexo',
    description: 'Salva um anexo num arquivo temporário e devolve o caminho, para abrir com a leitura de arquivos (PDF, imagem, planilha…).',
    inputSchema: {
      type: 'object',
      properties: { conta: CONTA, pasta: PASTA, uid: { type: 'number' }, indice: { type: 'number' } },
      required: ['uid', 'indice'],
    },
    run: async (a, user) => {
      const acc = account(user, a.conta)
      const file = await email.getAttachment(acc, str(a.pasta) ?? 'INBOX', Number(a.uid), Number(a.indice))
      const dir = path.join(ATTACHMENTS, `${acc.id}-${Number(a.uid)}-${Number(a.indice)}`)
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
      const out = path.join(dir, path.basename(file.fileName).replace(/[/\\]/g, '_') || 'anexo')
      fs.writeFileSync(out, file.content, { mode: 0o600 })
      return `${out}\n${file.contentType}, ${Math.ceil(file.content.length / 1024)} KB`
    },
  },
]

// A chave da origem fica no studio: o agente lê a demanda por aqui e nunca recebe a credencial.
function demandaTexto(d: DemandaDetail) {
  const descricao = d.description
    .replace(/!\[([^\]]*)\]\(\/api\/demandas\/anexos\/(\d+)\)/g, (_, alt, id) => `(imagem${alt ? ` "${alt}"` : ''}: anexo ${id}, veja com ler_anexo_demanda)`)
    .trim()
  const comentarios = d.activities
    .filter((a) => a.comment.trim())
    .map((a) => `**${a.author ?? 'Alguém'}** (${when(a.createdAt)}) · comentário ${a.id}${a.edit ? ' · editável' : ''}:\n\n${a.comment.trim()}`)
  return [
    `# Demanda ${d.label}: ${d.subject}`,
    d.url,
    [
      d.project && `Projeto: ${d.project.name}`,
      d.type && `Tipo: ${d.type.name}`,
      d.status && `Status: ${d.status.name}`,
      d.priority && `Prioridade: ${d.priority.name}`,
      d.assignee && `Atribuída a: ${d.assignee.name}`,
      d.responsible && `Responsável: ${d.responsible.name}`,
      d.dueDate && `Prazo: ${d.dueDate}`,
    ].filter(Boolean).join('\n'),
    descricao && `## Descrição\n\n${descricao}`,
    d.attachments.length > 0 && `## Anexos (use ler_anexo_demanda com o id)\n\n${d.attachments.map((x) => `- ${x.id}: ${x.fileName} (${x.contentType}, ${Math.ceil(x.size / 1024)} KB)`).join('\n')}`,
    comentarios.length > 0 && `## Comentários\n\n${comentarios.join('\n\n---\n\n')}`,
  ]
    .filter((x) => typeof x === 'string' && x)
    .join('\n\n')
}

const MENCAO =
  'Para notificar alguém no OpenProject, escreva "@Nome" no texto e ponha o nome em mencionar (o nome pode ser parcial, se só uma pessoa do projeto bater). No GitHub, basta "@login" no texto.'
const MENCIONAR = { type: 'array', items: { type: 'string' }, description: 'Nomes de quem mencionar, como escritos depois do @ no texto.' }
const idDemanda = (v: unknown) => {
  const id = String(v ?? '').trim().replace(/^#/, '')
  if (!id) throw new HttpError(400, 'Informe o id da demanda')
  return id
}
const semAcento = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

// Acha cada nome entre os membros do projeto e troca "@parcial" no texto pelo nome completo, que é o que vira marcação.
async function comMencoes(user: Owner, id: string, texto: string, mencionar: unknown) {
  const nomes = Array.isArray(mencionar) ? mencionar.map(str).filter((x): x is string => !!x) : []
  if (!nomes.length || demandas.origem(id) === 'github') return { texto, mentions: [] as DemandaPerson[] }
  const pessoas = await demandas.demandaPeople(user, id)
  const mentions: DemandaPerson[] = []
  for (const nome of nomes) {
    const n = semAcento(nome.replace(/^@/, ''))
    const exata = pessoas.filter((p) => semAcento(p.name) === n)
    const achadas = exata.length ? exata : pessoas.filter((p) => semAcento(p.name).includes(n))
    if (achadas.length !== 1) {
      const lista = (achadas.length ? achadas : pessoas).map((p) => p.name).join(', ')
      throw new HttpError(400, `${achadas.length ? 'Mais de uma pessoa' : 'Ninguém do projeto'} bate com "${nome}". Pessoas: ${lista}`)
    }
    const p = achadas[0]
    const curto = nome.replace(/^@/, '')
    if (!texto.includes(`@${p.name}`)) {
      if (!texto.includes(`@${curto}`)) throw new HttpError(400, `Escreva "@${p.name}" no texto onde quer a menção`)
      texto = texto.split(`@${curto}`).join(`@${p.name}`)
    }
    mentions.push(p)
  }
  return { texto, mentions }
}

export const DEMANDA_TOOLS: Tool<Owner>[] = [
  {
    name: 'ler_demanda',
    description:
      'Lê uma demanda do OpenProject ou do GitHub pela conexão do david the studio: campos, descrição, anexos e comentários. ' +
      'id: o número do OpenProject (1869 ou #1869) ou o id do GitHub como aparece no studio.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    run: async (a, user) => {
      const id = idDemanda(a.id)
      return demandaTexto(await demandas.getDemanda(user, id))
    },
  },
  {
    name: 'comentar_demanda',
    description:
      'Posta um comentário (markdown) numa demanda do OpenProject ou do GitHub, em nome da pessoa, visível para o time. ' +
      'Antes de chamar, mostre o texto exato à pessoa e só poste depois que ela aprovar. ' + MENCAO,
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, texto: { type: 'string' }, mencionar: MENCIONAR }, required: ['id', 'texto'] },
    run: async (a, user) => {
      const id = idDemanda(a.id)
      const { texto, mentions } = await comMencoes(user, id, String(a.texto ?? '').trim(), a.mencionar)
      if (!texto) throw new HttpError(400, 'Escreva o comentário')
      await demandas.addDemandaComment(user, id, texto, mentions)
      return `Comentário postado na demanda ${id}${mentions.length ? `, mencionando ${mentions.map((p) => p.name).join(', ')}` : ''}.`
    },
  },
  {
    name: 'editar_comentario_demanda',
    description:
      'Troca o texto de um comentário de uma demanda (o id do comentário vem em ler_demanda; só os marcados como editáveis). ' +
      'Manda o texto inteiro, não só a mudança; as menções que já estavam continuam valendo. No OpenProject, texto vazio apaga o comentário. ' +
      'Antes de chamar, mostre o texto novo à pessoa e só grave depois que ela aprovar. ' + MENCAO,
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' }, comentario: { type: 'string' }, texto: { type: 'string' }, mencionar: MENCIONAR },
      required: ['id', 'comentario', 'texto'],
    },
    run: async (a, user) => {
      const id = idDemanda(a.id)
      const atividade = (await demandas.getDemanda(user, id)).activities.find((x) => x.id === String(a.comentario ?? '').trim())
      if (!atividade?.edit) throw new HttpError(404, 'Comentário não encontrado ou não editável por você')
      const { texto, mentions } = await comMencoes(user, id, String(a.texto ?? '').trim(), a.mencionar)
      const todas = [...atividade.edit.mentions.filter((p) => !mentions.some((m) => m.id === p.id)), ...mentions]
      await demandas.editDemandaComment(user, id, atividade.id, texto, todas)
      return `Comentário ${atividade.id} da demanda ${id} ${texto ? 'editado' : 'apagado'}.`
    },
  },
  {
    name: 'anexar_arquivo_demanda',
    description:
      'Anexa um arquivo local a uma demanda do OpenProject (o GitHub não aceita anexo pela API), em nome da pessoa, visível para o time. ' +
      'caminho: absoluto. Antes de chamar, diga à pessoa qual arquivo vai anexar e só anexe depois que ela aprovar.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, caminho: { type: 'string' }, nome: { type: 'string', description: 'Nome do anexo; sem ele, o do arquivo.' } }, required: ['id', 'caminho'] },
    run: async (a, user) => {
      const id = idDemanda(a.id)
      const caminho = (str(a.caminho) ?? '').replace(/^~(?=\/)/, os.homedir())
      if (!path.isAbsolute(caminho)) throw new HttpError(400, 'Informe o caminho absoluto do arquivo')
      const st = fs.statSync(caminho, { throwIfNoEntry: false })
      if (!st?.isFile()) throw new HttpError(404, `Arquivo não encontrado: ${caminho}`)
      if (st.size > MAX_ANEXO) throw new HttpError(400, `Arquivo grande demais (${Math.ceil(st.size / 1024 / 1024)} MB; o limite é ${MAX_ANEXO / 1024 / 1024} MB)`)
      const fileName = str(a.nome) ?? path.basename(caminho)
      const d = await demandas.attachToDemanda(user, id, { fileName, contentType: guessType(fileName, 'application/octet-stream'), data: fs.readFileSync(caminho).toString('base64') })
      const novo = d.attachments.filter((x) => x.fileName === fileName).at(-1)
      return `Arquivo ${fileName} anexado à demanda ${d.label}${novo ? ` (anexo ${novo.id})` : ''}.`
    },
  },
  {
    name: 'ler_anexo_demanda',
    description: 'Salva um anexo de demanda do OpenProject num arquivo temporário e devolve o caminho, para abrir com a leitura de arquivos.',
    inputSchema: { type: 'object', properties: { anexo: { type: 'string', description: 'id do anexo (veja ler_demanda)' } }, required: ['anexo'] },
    run: async (a, user) => {
      const id = String(a.anexo ?? '').trim()
      const res = await downloadAttachment(user, id)
      const content = Buffer.from(await res.arrayBuffer())
      const name = /filename\*?=(?:UTF-8'')?"?([^";]+)/i.exec(res.headers.get('content-disposition') ?? '')?.[1]
      const dir = path.join(ATTACHMENTS, `demanda-${id}`)
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
      const out = path.join(dir, path.basename(name ? decodeURIComponent(name) : 'anexo').replace(/[/\\]/g, '_') || 'anexo')
      fs.writeFileSync(out, content, { mode: 0o600 })
      return `${out}\n${res.headers.get('content-type') ?? ''}, ${Math.ceil(content.length / 1024)} KB`
    },
  },
]

function userOfToken(token: unknown): Owner | null {
  if (typeof token !== 'string' || !token) return null
  const got = Buffer.from(token)
  for (const { user_id } of db.prepare("SELECT user_id FROM credentials WHERE kind = 'claude-code'").all() as { user_id: string }[]) {
    const want = Buffer.from(credential(user_id, 'claude-code')?.secret ?? '')
    if (want.length === got.length && timingSafeEqual(want, got)) {
      const u = db.prepare('SELECT id, admin FROM users WHERE id = ? AND disabled_at IS NULL').get(user_id) as { id: string; admin: number } | undefined
      return u ? { id: u.id, admin: !!u.admin } : null
    }
  }
  return null
}

export async function serve() {
  fs.mkdirSync(RUN_DIR, { recursive: true, mode: 0o700 })
  fs.rmSync(SOCKET, { force: true })
  // A cópia fica num caminho fixo: o registro no Claude Code sobrevive a reinstalar o app.
  fs.copyFileSync(BRIDGE, BRIDGE_COPY)
  await listenTools(SOCKET, NAME, [...EMAIL_TOOLS, ...DEMANDA_TOOLS, ...LOUSA_TOOLS.map((t): Tool<Owner> => ({ ...t, run: (a, user) => t.run(a, { userId: user.id }) })), ...MEMORIA_TOOLS.map((t): Tool<Owner> => ({ ...t, run: (a, user) => t.run(a, { userId: user.id, origem: 'Claude Code' }) })), ...(NAVEGADOR_TOOLS as Tool<Owner>[])], (first) => userOfToken(first.token))
}

export const claudeCodeStatus = (user: Owner) => ({ connected: !!credential(user.id, 'claude-code') })

export async function connect(user: Owner) {
  if (CONTAINERS) throw new HttpError(400, 'Disponível só no studio rodando na própria máquina')
  const token = randomBytes(32).toString('hex')
  // O daemon do app é o binário do Electron; ELECTRON_RUN_AS_NODE o faz rodar como node.
  const config = { type: 'stdio', command: process.execPath, args: [BRIDGE_COPY, SOCKET], env: { ELECTRON_RUN_AS_NODE: '1', STUDIO_TOKEN: token } }
  await claudeCli(user, ['mcp', 'remove', NAME, '--scope', 'user'])
  const { code, out } = await claudeCli(user, ['mcp', 'add-json', NAME, JSON.stringify(config), '--scope', 'user'])
  if (code !== 0) throw new HttpError(500, `O Claude Code não aceitou o registro: ${out}`)
  saveCredential(user.id, 'claude-code', token, '')
  return claudeCodeStatus(user)
}

export async function disconnect(user: Owner) {
  if (!CONTAINERS) await claudeCli(user, ['mcp', 'remove', NAME, '--scope', 'user'])
  dropCredential(user.id, 'claude-code')
  return claudeCodeStatus(user)
}
