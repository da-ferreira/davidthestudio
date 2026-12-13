import { randomBytes, randomUUID } from 'node:crypto'
import dns from 'node:dns/promises'
import { ImapFlow, type FetchMessageObject, type MessageStructureObject } from 'imapflow'
import { simpleParser, type AddressObject, type ParsedMail } from 'mailparser'
import nodemailer from 'nodemailer'
import MailComposer from 'nodemailer/lib/mail-composer'
import type { EmailAddress, EmailFolder, EmailMessage, EmailOutgoing, EmailPage, EmailRef, EmailServer, EmailStatus, EmailSummary, EmailTriagem, User } from '@studio/shared'
import { triarEmail } from './apple-ia.ts'
import { run as draftWithClaude } from './comment-draft.ts'
import { parseInvite } from './ics.ts'
import { db } from './db.ts'
import * as microsoft from './email-microsoft.ts'
import { HttpError } from './http-error.ts'
import { guessType } from './preview.ts'
import * as notifications from './notifications.ts'
import { open as unseal, seal } from './secrets.ts'

type Owner = { id: string; admin: boolean }
// password nas contas com senha; refreshToken nas da Microsoft.
type Conf = { imap: EmailServer; smtp: EmailServer; password?: string; refreshToken?: string }
export type Account = { id: string; userId: string; address: string; conf: Conf }

// --- Contas ---

// Provedores conhecidos pelo MX do domínio; o resto tenta imap./smtp. do próprio domínio.
const PRESETS: { mx: RegExp; imap: EmailServer; smtp: EmailServer }[] = [
  { mx: /locaweb\.com\.br\.?$/i, imap: { host: 'email-ssl.com.br', port: 993 }, smtp: { host: 'email-ssl.com.br', port: 465 } },
  { mx: /(google|googlemail)\.com\.?$/i, imap: { host: 'imap.gmail.com', port: 993 }, smtp: { host: 'smtp.gmail.com', port: 465 } },
  { mx: /outlook\.com\.?$/i, imap: microsoft.IMAP, smtp: microsoft.SMTP },
  { mx: /zoho\.(com|eu)\.?$/i, imap: { host: 'imap.zoho.com', port: 993 }, smtp: { host: 'smtp.zoho.com', port: 465 } },
  { mx: /hostinger\.com\.?$/i, imap: { host: 'imap.hostinger.com', port: 993 }, smtp: { host: 'smtp.hostinger.com', port: 465 } },
]

// Endereço da mensagem no webmail, pelo servidor IMAP conectado.
function webLink(acc: Account, pasta: string, uid: number, messageId: string | undefined): EmailMessage['web'] {
  if (acc.conf.imap.host === 'email-ssl.com.br')
    return { name: 'Locaweb', url: `https://webmail-seguro.com.br/?_task=mail&_action=show&_uid=${uid}&_mbox=${encodeURIComponent(pasta)}` }
  if (acc.conf.imap.host === 'imap.gmail.com' && messageId)
    return { name: 'Gmail', url: `https://mail.google.com/mail/u/${encodeURIComponent(acc.address)}/#search/${encodeURIComponent(`rfc822msgid:${messageId.replace(/^<|>$/g, '')}`)}` }
  return null
}

async function detect(domain: string): Promise<{ imap: EmailServer; smtp: EmailServer }> {
  const mx = await dns.resolveMx(domain).catch(() => [])
  const hit = PRESETS.find((p) => mx.some((m) => p.mx.test(m.exchange)))
  return hit ?? { imap: { host: `imap.${domain}`, port: 993 }, smtp: { host: `smtp.${domain}`, port: 465 } }
}

type Row = { id: string; user_id: string; address: string; secret: string }
const toAccount = (r: Row): Account => ({ id: r.id, userId: r.user_id, address: r.address, conf: JSON.parse(unseal(r.secret)) })

const accountsOf = (userId: string) => (db.prepare('SELECT * FROM email_accounts WHERE user_id = ? ORDER BY created_at, rowid').all(userId) as Row[]).map(toAccount)

function byId(id: string): Account | null {
  const r = db.prepare('SELECT * FROM email_accounts WHERE id = ?').get(id) as Row | undefined
  return r ? toAccount(r) : null
}

// Sem conta indicada (links antigos, um e-mail só), a primeira conectada.
export function account(user: Owner, conta?: string): Account {
  const all = accountsOf(user.id)
  if (!all.length) throw new HttpError(400, 'Conecte um e-mail na tela Conexões')
  if (!conta) return all[0]
  const acc = all.find((a) => a.id === conta)
  if (!acc) throw new HttpError(404, 'Conta de e-mail não encontrada')
  return acc
}

const writeConf = (acc: Account) => db.prepare('UPDATE email_accounts SET secret = ? WHERE id = ?').run(seal(JSON.stringify(acc.conf)), acc.id)

// Conectar de novo um endereço que já está no studio troca a senha ou o login dele.
function draftAccount(userId: string, address: string, conf: Conf): Account {
  const found = db.prepare('SELECT id FROM email_accounts WHERE user_id = ? AND address = ?').get(userId, address) as { id: string } | undefined
  return { id: found?.id ?? randomBytes(4).toString('hex'), userId, address, conf }
}

function store(acc: Account) {
  db.prepare('INSERT INTO email_accounts (id, user_id, address, secret) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET secret = excluded.secret').run(
    acc.id,
    acc.userId,
    acc.address,
    seal(JSON.stringify(acc.conf)),
  )
  close(acc.id)
  watch(acc)
}

export function emailStatus(user: Owner): EmailStatus {
  return {
    accounts: accountsOf(user.id).map((a) => ({
      id: a.id,
      address: a.address,
      login: a.conf.refreshToken ? 'microsoft' : 'senha',
      imap: a.conf.imap,
      smtp: a.conf.smtp,
      unread: watchers.get(a.id)?.unread ?? 0,
    })),
    microsoft: { available: microsoft.available(), login: microsoft.loginState(user.id) },
  }
}

const server = (s: EmailServer | undefined) => (s?.host?.trim() ? { host: s.host.trim(), port: Number(s.port) || 0 } : undefined)

async function auth(acc: Account) {
  if (!acc.conf.refreshToken) return { user: acc.address, pass: acc.conf.password ?? '' }
  const accessToken = await microsoft.accessToken(acc.id, acc.conf.refreshToken, (refreshToken) => {
    acc.conf.refreshToken = refreshToken
    writeConf(acc)
  })
  return { user: acc.address, accessToken }
}

const newImap = async (acc: Account) =>
  new ImapFlow({ host: acc.conf.imap.host, port: acc.conf.imap.port, secure: acc.conf.imap.port === 993, auth: await auth(acc), logger: false })

async function transport(acc: Account) {
  const a = await auth(acc)
  const { host, port } = acc.conf.smtp
  return nodemailer.createTransport({ host, port, secure: port === 465, auth: 'accessToken' in a ? { type: 'OAuth2', user: a.user, accessToken: a.accessToken } : a })
}

// Lê e envia de verdade antes de gravar. smtpOptional: grava mesmo sem envio e devolve o motivo como aviso.
async function test(acc: Account, smtpOptional = false): Promise<string | null> {
  const imap = await newImap(acc)
  imap.on('error', () => {})
  try {
    await imap.connect()
    await imap.logout()
  } catch (e) {
    const err = e as { authenticationFailed?: boolean; message?: string }
    throw new HttpError(400, err.authenticationFailed ? 'O servidor recusou o e-mail ou a senha' : `Não conectou em ${acc.conf.imap.host}:${acc.conf.imap.port} (${err.message ?? 'erro'})`)
  }
  try {
    await (await transport(acc)).verify()
  } catch (e) {
    const msg = `A leitura funcionou, mas o envio não: ${acc.conf.smtp.host}:${acc.conf.smtp.port} (${(e as Error).message})`
    if (!smtpOptional) throw new HttpError(400, msg)
    return msg
  }
  return null
}

export async function saveEmail(user: Owner, input: { address?: string; password?: string; imap?: EmailServer; smtp?: EmailServer }) {
  const address = input.address?.trim().toLowerCase() ?? ''
  const domain = address.match(/^[^@\s]+@([^@\s]+\.[^@\s]+)$/)?.[1]
  if (!domain) throw new HttpError(400, 'Endereço de e-mail inválido')
  if (!input.password) throw new HttpError(400, 'Digite a senha')
  const found = await detect(domain)
  const conf: Conf = { password: input.password, imap: server(input.imap) ?? found.imap, smtp: server(input.smtp) ?? found.smtp }
  if (conf.imap.host === microsoft.IMAP.host && !input.imap)
    throw new HttpError(400, 'Esse e-mail é do Microsoft 365, que não aceita senha: use "Entrar com Microsoft"')
  const acc = draftAccount(user.id, address, conf)
  await test(acc)
  store(acc)
}

export function startMicrosoft(user: Owner) {
  return microsoft.startLogin(user.id, async (address, refreshToken) => {
    const acc = draftAccount(user.id, address, { imap: microsoft.IMAP, smtp: microsoft.SMTP, refreshToken })
    microsoft.forget(acc.id)
    const warning = await test(acc, true)
    store(acc)
    return warning
  })
}

export const cancelMicrosoft = (user: Owner) => microsoft.cancelLogin(user.id)

export function removeEmail(user: Owner, conta: string) {
  const acc = account(user, conta)
  db.prepare('DELETE FROM email_accounts WHERE id = ?').run(acc.id)
  db.prepare("DELETE FROM notifications WHERE user_id = ? AND source = 'email' AND substr(external_id, 1, ?) = ?").run(user.id, acc.id.length + 1, `${acc.id}:`)
  close(acc.id)
  unwatch(acc.id)
  microsoft.forget(acc.id)
  notifications.refresh(user.id)
}

// Uma conexão IMAP aberta por conta; os pedidos esperam a vez na trava da pasta.
const clients = new Map<string, Promise<ImapFlow>>()

function close(accountId: string) {
  clients.get(accountId)?.then((c) => c.logout().catch(() => {})).catch(() => {})
  clients.delete(accountId)
}

async function imap(acc: Account): Promise<ImapFlow> {
  const open = clients.get(acc.id)
  if (open) {
    const c = await open.catch(() => null)
    if (c?.usable) return c
    if (clients.get(acc.id) === open) clients.delete(acc.id)
  }
  const p = (async () => {
    const client = await newImap(acc)
    client.on('error', () => {})
    client.on('close', () => clients.get(acc.id) === p && clients.delete(acc.id))
    await client.connect()
    return client
  })()
  clients.set(acc.id, p)
  try {
    return await p
  } catch (e) {
    clients.delete(acc.id)
    if (e instanceof HttpError) throw e
    const err = e as { authenticationFailed?: boolean }
    throw new HttpError(400, err.authenticationFailed ? `O servidor recusou o acesso a ${acc.address}; conecte de novo em Conexões` : 'Não foi possível falar com o servidor de e-mail')
  }
}

async function inFolder<T>(acc: Account, path: string, fn: (c: ImapFlow) => Promise<T>): Promise<T> {
  if (!path) throw new HttpError(400, 'Diga a pasta')
  const c = await imap(acc)
  let lock
  try {
    lock = await c.getMailboxLock(path)
  } catch {
    throw new HttpError(404, `Pasta ${path} não encontrada`)
  }
  try {
    return await fn(c)
  } finally {
    lock.release()
  }
}

// --- Pastas ---

const SPECIAL: Record<string, EmailFolder['special']> = { '\\Inbox': 'inbox', '\\Drafts': 'drafts', '\\Sent': 'sent', '\\Junk': 'junk', '\\Trash': 'trash', '\\Archive': 'archive' }
// Servidores sem SPECIAL-USE: pelo nome.
const BY_NAME: [RegExp, NonNullable<EmailFolder['special']>][] = [
  [/^inbox$/i, 'inbox'],
  [/^(drafts|rascunhos)$/i, 'drafts'],
  [/^(sent|enviados|itens enviados|sent items)$/i, 'sent'],
  [/^(spam|junk|lixo eletr[oô]nico)$/i, 'junk'],
  [/^(trash|lixeira|deleted items|itens exclu[ií]dos)$/i, 'trash'],
  [/^(archive|arquivo)$/i, 'archive'],
]
const ORDER = ['inbox', 'drafts', 'sent', 'archive', 'junk', 'trash']

export async function listFolders(acc: Account): Promise<EmailFolder[]> {
  const c = await imap(acc)
  const all = await c.list({ statusQuery: { messages: true, unseen: true } })
  const taken = new Set<string>()
  const folders = all
    .filter((f) => !f.flags.has('\\Noselect'))
    .map((f) => {
      let special = (f.specialUse && SPECIAL[f.specialUse]) || null
      if (!special) special = BY_NAME.find(([re]) => re.test(f.name))?.[1] ?? null
      return { path: f.path, name: f.path.toUpperCase() === 'INBOX' ? 'Caixa de entrada' : f.name, special, unread: f.status?.unseen ?? 0, total: f.status?.messages ?? 0, fromFlag: !!f.specialUse }
    })
    // Com SPECIAL-USE, o papel fica só com a pasta que o servidor marcou (a Locaweb tem "Sent" e "Enviados").
    .sort((a, b) => Number(b.fromFlag) - Number(a.fromFlag))
    .map(({ fromFlag: _, ...f }) => {
      if (f.special && taken.has(f.special)) return { ...f, special: null }
      if (f.special) taken.add(f.special)
      return f
    })
  const rank = (f: EmailFolder) => (f.special ? ORDER.indexOf(f.special) : ORDER.length)
  return folders.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, 'pt-BR'))
}

async function folderOf(acc: Account, special: NonNullable<EmailFolder['special']>) {
  return (await listFolders(acc)).find((f) => f.special === special)?.path ?? null
}

// --- Mensagens ---

const PAGE_SIZE = 50
const one = (a: { name?: string; address?: string }): EmailAddress => ({ name: a.name ?? '', address: a.address ?? '' })

function hasAttachments(s: MessageStructureObject | undefined): boolean {
  if (!s) return false
  if (s.disposition === 'attachment') return true
  return (s.childNodes ?? []).some(hasAttachments)
}

function summary(m: FetchMessageObject): EmailSummary {
  const e = m.envelope
  const date = e?.date ?? m.internalDate
  return {
    uid: m.uid,
    from: e?.from?.[0] ? one(e.from[0]) : null,
    to: (e?.to ?? []).map(one),
    subject: e?.subject ?? '',
    date: date ? new Date(date).toISOString() : '',
    seen: !!m.flags?.has('\\Seen'),
    flagged: !!m.flags?.has('\\Flagged'),
    answered: !!m.flags?.has('\\Answered'),
    hasAttachments: hasAttachments(m.bodyStructure),
  }
}

export async function listMessages(acc: Account, q: { pasta: string; pagina?: string; q?: string }): Promise<EmailPage> {
  const page = Math.max(1, Number(q.pagina) || 1)
  const text = q.q?.trim()
  return inFolder(acc, q.pasta, async (c) => {
    const exists = c.mailbox ? c.mailbox.exists : 0
    let range: string | null = null
    let total = exists
    if (text) {
      const uids = ((await c.search({ or: [{ subject: text }, { from: text }, { to: text }] }, { uid: true })) || []).sort((a, b) => b - a)
      total = uids.length
      const slice = uids.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
      range = slice.length ? slice.join(',') : null
    } else {
      // Sem busca, a página sai da posição na pasta: as últimas chegadas primeiro.
      const end = exists - (page - 1) * PAGE_SIZE
      if (end >= 1) range = `${Math.max(1, end - PAGE_SIZE + 1)}:${end}`
    }
    const items: EmailSummary[] = []
    if (range) for await (const m of c.fetch(range, { uid: true, envelope: true, flags: true, bodyStructure: true, internalDate: true }, { uid: !!text })) items.push(summary(m))
    items.sort((a, b) => b.uid - a.uid)
    if (c.mailbox && c.mailbox.path.toUpperCase() === 'INBOX' && items.length) {
      const ids = items.map((m) => `${acc.id}:${c.mailbox ? c.mailbox.uidValidity : ''}:${m.uid}`)
      const rows = db.prepare(`SELECT id, categoria, resumo FROM email_triagem WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids) as ({ id: string } & EmailTriagem)[]
      const byId = new Map(rows.map((r) => [r.id, { categoria: r.categoria, resumo: r.resumo }]))
      items.forEach((m, i) => (m.triagem = byId.get(ids[i])))
    }
    return { items, total, pageSize: PAGE_SIZE }
  })
}

const uidOf = (uid: number | string) => {
  const n = Number(uid)
  if (!Number.isInteger(n) || n < 1) throw new HttpError(404, 'Mensagem não encontrada')
  return String(n)
}

async function fetchParsed(c: ImapFlow, uid: number | string) {
  const m = await c.fetchOne(uidOf(uid), { uid: true, envelope: true, flags: true, bodyStructure: true, internalDate: true, source: true }, { uid: true })
  if (!m || !m.source) throw new HttpError(404, 'Mensagem não encontrada')
  return { m, parsed: await simpleParser(m.source) }
}

const list = (a: AddressObject | AddressObject[] | undefined): EmailAddress[] => (Array.isArray(a) ? a : a ? [a] : []).flatMap((x) => x.value.map(one))

// Imagens embutidas viram data: no próprio HTML; as que entram assim não aparecem como anexo.
function inline(p: ParsedMail) {
  let html = p.html || null
  const used = new Set<number>()
  if (html)
    p.attachments.forEach((a, i) => {
      const cid = a.contentId?.replace(/^<|>$/g, '')
      if (!cid || !html!.includes(`cid:${cid}`)) return
      html = html!.split(`cid:${cid}`).join(`data:${a.contentType};base64,${a.content.toString('base64')}`)
      used.add(i)
    })
  return { html, used }
}

// markSeen false: o Claude Code da pessoa lê sem tirar o "não lido" nem o aviso.
export async function getMessage(acc: Account, pasta: string, uid: number | string, markSeen = true): Promise<EmailMessage> {
  return inFolder(acc, pasta, async (c) => {
    const { m, parsed } = await fetchParsed(c, uid)
    if (markSeen && !m.flags?.has('\\Seen')) {
      await c.messageFlagsAdd(uidOf(uid), ['\\Seen'], { uid: true })
      m.flags?.add('\\Seen')
    }
    if (markSeen && c.mailbox && c.mailbox.path.toUpperCase() === 'INBOX' && notifications.markReadExternal(acc.userId, 'email', [`${acc.id}:${c.mailbox.uidValidity}:${m.uid}`])) notifications.refresh(acc.userId)
    const { html, used } = inline(parsed)
    const cal = parsed.attachments.findIndex((a) => a.contentType === 'text/calendar' || /\.ics$/i.test(a.filename ?? ''))
    const invite = cal >= 0 ? parseInvite(parsed.attachments[cal].content.toString('utf8')) : null
    return {
      ...summary(m),
      web: webLink(acc, pasta, m.uid, parsed.messageId),
      cc: list(parsed.cc),
      replyTo: list(parsed.replyTo),
      html,
      text: parsed.text ?? '',
      attachments: parsed.attachments
        .map((a, index) => ({ index, fileName: a.filename || `anexo-${index + 1}`, contentType: guessType(a.filename ?? '', a.contentType), size: a.size }))
        // related: imagem do corpo (assinatura, print), que o mailparser já põe no HTML.
        .filter((a) => !used.has(a.index) && !parsed.attachments[a.index].related && !(invite && a.index === cal)),
      invite: invite && { ...invite, index: cal },
    }
  })
}

export async function getAttachment(acc: Account, pasta: string, uid: number | string, index: number) {
  return inFolder(acc, pasta, async (c) => {
    const a = (await fetchParsed(c, uid)).parsed.attachments[index]
    if (!a) throw new HttpError(404, 'Anexo não encontrado')
    return { fileName: a.filename || (a.contentType === 'text/calendar' ? 'convite.ics' : `anexo-${index + 1}`), contentType: guessType(a.filename ?? '', a.contentType), content: a.content }
  })
}

export async function updateMessage(acc: Account, pasta: string, uid: number | string, p: { seen?: boolean; flagged?: boolean }) {
  await inFolder(acc, pasta, async (c) => {
    for (const [flag, on] of [['\\Seen', p.seen], ['\\Flagged', p.flagged]] as const) {
      if (on === true) await c.messageFlagsAdd(uidOf(uid), [flag], { uid: true })
      if (on === false) await c.messageFlagsRemove(uidOf(uid), [flag], { uid: true })
    }
  })
}

// Vai para a Lixeira; quem já está nela é apagado de vez.
export async function deleteMessage(acc: Account, pasta: string, uid: number | string) {
  const trash = await folderOf(acc, 'trash')
  await inFolder(acc, pasta, async (c) => {
    if (!trash || trash === pasta) await c.messageDelete(uidOf(uid), { uid: true })
    else await c.messageMove(uidOf(uid), trash, { uid: true })
  })
}

// --- Enviar ---

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const who = (a: EmailAddress | null | undefined) => (a ? (a.name ? `${a.name} <${a.address}>` : a.address) : 'alguém')
const when = (d: Date | undefined) => (d ?? new Date()).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })

async function original(acc: Account, ref: EmailRef) {
  return inFolder(acc, ref.pasta, async (c) => (await fetchParsed(c, ref.uid)).parsed)
}

export async function sendMessage(user: User, acc: Account, out: EmailOutgoing) {
  const { address } = acc
  if (!out.to?.trim() && !out.cc?.trim() && !out.bcc?.trim()) throw new HttpError(400, 'Diga para quem vai o e-mail')
  const body = out.text ?? ''
  let text = body
  let html = `<div style="white-space:pre-wrap">${escapeHtml(body)}</div>`
  const headers: { inReplyTo?: string; references?: string[] } = {}
  const attachments: { filename: string; contentType: string; content: Buffer; cid?: string }[] = (out.files ?? []).map((f) => ({ filename: f.fileName, contentType: f.contentType, content: Buffer.from(f.data, 'base64') }))

  const ref = out.reply ?? out.forward
  if (ref) {
    const o = await original(acc, ref)
    const from = o.from?.value[0] ? one(o.from.value[0]) : null
    const quotedHtml = o.html || `<div style="white-space:pre-wrap">${escapeHtml(o.text ?? '')}</div>`
    if (out.reply) {
      const intro = `Em ${when(o.date)}, ${who(from)} escreveu:`
      text += `\n\n${intro}\n${(o.text ?? '').split('\n').map((l) => `> ${l}`).join('\n')}`
      html += `<br><div>${escapeHtml(intro)}</div><blockquote style="margin:0 0 0 .8ex;border-left:1px solid #ccc;padding-left:1ex">${quotedHtml}</blockquote>`
      if (o.messageId) {
        headers.inReplyTo = o.messageId
        const prev = Array.isArray(o.references) ? o.references : o.references ? [o.references] : []
        headers.references = [...prev, o.messageId]
      }
    } else {
      const meta = [`De: ${who(from)}`, `Data: ${when(o.date)}`, `Assunto: ${o.subject ?? ''}`, `Para: ${list(o.to).map(who).join(', ')}`]
      text += `\n\n---------- Mensagem encaminhada ----------\n${meta.join('\n')}\n\n${o.text ?? ''}`
      html += `<br><div>---------- Mensagem encaminhada ----------<br>${meta.map(escapeHtml).join('<br>')}</div><br>${quotedHtml}`
      attachments.push(...o.attachments.map((a) => ({ filename: a.filename || 'anexo', contentType: a.contentType, content: a.content, ...(a.contentId && { cid: a.contentId.replace(/^<|>$/g, '') }) })))
    }
  }

  const mail = {
    from: { name: user.name, address },
    to: out.to,
    cc: out.cc || undefined,
    bcc: out.bcc || undefined,
    subject: out.subject ?? '',
    text,
    html,
    attachments,
    messageId: `<${randomUUID()}@${address.split('@')[1]}>`,
    date: new Date(),
    ...headers,
  }
  try {
    await (await transport(acc)).sendMail(mail)
  } catch (e) {
    throw new HttpError(400, `O servidor não enviou: ${(e as Error).message}`)
  }

  // O Gmail e o Microsoft 365 guardam sozinhos em Enviados; os outros (Locaweb incluída) não.
  if (!/gmail\.com$|office365\.com$/i.test(acc.conf.smtp.host)) {
    const sent = await folderOf(acc, 'sent')
    if (sent) {
      const composer = new MailComposer(mail)
      const node = composer.compile()
      ;(node as unknown as { keepBcc: boolean }).keepBcc = true
      const raw = await node.build()
      await (await imap(acc)).append(sent, raw, ['\\Seen']).catch(() => {})
    }
  }
  if (out.reply) await updateFlag(acc, out.reply, '\\Answered').catch(() => {})
}

async function updateFlag(acc: Account, ref: EmailRef, flag: string) {
  await inFolder(acc, ref.pasta, (c) => c.messageFlagsAdd(uidOf(ref.uid), [flag], { uid: true }))
}

// --- Escrever com IA ---

const INSTRUCTIONS = [
  'Você escreve e-mails em nome de quem vai revisar e enviar.',
  'Responda no idioma do e-mail original; sem original, em português do Brasil.',
  'Use só o que está na orientação e no e-mail original; não invente fatos, datas, valores nem compromissos.',
  'Tom profissional e direto, do tamanho que o assunto pede. Texto simples, sem markdown.',
  'Termine com uma despedida curta e o primeiro nome de quem envia.',
].join('\n')

export async function draftEmail(user: User, acc: Account, input: { hint?: string; subject?: string; reply?: EmailRef; forward?: EmailRef }): Promise<{ subject?: string; text: string }> {
  const ref = input.reply ?? input.forward
  const hint = input.hint?.trim() ?? ''
  if (!ref && !hint) throw new HttpError(400, 'Escreva no corpo a ideia do e-mail')
  const o = ref ? await original(acc, ref) : null
  const parts = [
    `Quem envia: ${user.name} <${acc.address}>`,
    o && `E-mail original (de ${who(o.from?.value[0] ? one(o.from.value[0]) : null)}, ${when(o.date)}), assunto "${o.subject ?? ''}":\n${(o.text ?? '').slice(0, 8000)}`,
    !o && input.subject?.trim() && `Assunto já escolhido: ${input.subject.trim()}`,
    hint ? `O que o e-mail deve dizer (pode ser um rascunho para melhorar):\n${hint}` : 'Sem orientação: escreva uma resposta adequada ao original.',
    input.reply ? 'É uma resposta: escreva só o corpo, sem assunto e sem citar o original.' : input.forward ? 'É um encaminhamento: escreva só o texto que vai antes da mensagem encaminhada.' : input.subject?.trim() ? 'Escreva só o corpo.' : 'Na primeira linha, só o assunto (sem "Assunto:"); depois uma linha em branco e o corpo.',
  ]
  const out = await draftWithClaude(user, `email-${user.id}`, parts.filter(Boolean).join('\n\n'), INSTRUCTIONS)
  if (ref || input.subject?.trim()) return { text: out }
  const [first, ...rest] = out.split('\n')
  return { subject: first.replace(/^assunto:\s*/i, '').trim(), text: rest.join('\n').trim() }
}

// --- Aviso de e-mail novo ---

// Conexão própria por conta, parada na Caixa de entrada em IDLE: o servidor avisa na hora quando chega algo.
type Watcher = { userId: string; client: ImapFlow | null; timer?: ReturnType<typeof setTimeout>; poll?: ReturnType<typeof setInterval>; lastUid: number; unread: number; primed: boolean; stopped: boolean }
const watchers = new Map<string, Watcher>()
const CATCH_UP_DAYS = 7

export function startWatching() {
  for (const { id } of db.prepare('SELECT id FROM email_accounts').all() as { id: string }[]) {
    const acc = byId(id)
    if (acc) watch(acc)
  }
}

export const inboxUnread = (userId: string) => [...watchers.values()].filter((w) => w.userId === userId).reduce((n, w) => n + w.unread, 0)

function unwatch(accountId: string) {
  const w = watchers.get(accountId)
  if (!w) return
  w.stopped = true
  clearTimeout(w.timer)
  clearInterval(w.poll)
  w.client?.logout().catch(() => {})
  watchers.delete(accountId)
}

function watch(acc: Account) {
  unwatch(acc.id)
  const w: Watcher = { userId: acc.userId, client: null, lastUid: 0, unread: 0, primed: false, stopped: false }
  watchers.set(acc.id, w)
  connectWatcher(acc.id, w)
}

async function connectWatcher(accountId: string, w: Watcher) {
  const retry = () => {
    if (w.stopped) return
    clearInterval(w.poll)
    w.client = null
    w.timer = setTimeout(() => connectWatcher(accountId, w), 60_000)
  }
  // Lida de novo a cada conexão: o login da Microsoft troca o refresh token.
  const acc = byId(accountId)
  if (!acc) return
  let client: ImapFlow
  try {
    client = await newImap(acc)
  } catch (e) {
    // Login da Microsoft recusado não volta sozinho; falha de rede, sim.
    return e instanceof HttpError ? undefined : retry()
  }
  client.on('error', () => {})
  client.on('close', retry)
  let busy = false
  const check = async () => {
    if (busy || w.stopped) return
    busy = true
    try {
      await checkInbox(acc, w, client)
    } catch {
      // Falha passageira; a próxima chegada ou a próxima volta tenta de novo.
    } finally {
      busy = false
    }
  }
  try {
    await client.connect()
    await client.mailboxOpen('INBOX')
  } catch (e) {
    client.removeListener('close', retry)
    client.close()
    // Senha recusada: tentar de novo sozinho pode bloquear a conta no provedor.
    if ((e as { authenticationFailed?: boolean }).authenticationFailed) return
    return retry()
  }
  if (w.stopped) return client.logout().catch(() => {})
  w.client = client
  client.on('exists', check)
  client.on('flags', check)
  // Lido ou apagado em outro lugar (webmail, celular) nem sempre chega pelo IDLE.
  w.poll = setInterval(check, 5 * 60_000)
  await check()
}

async function checkInbox(acc: Account, w: Watcher, c: ImapFlow) {
  const box = c.mailbox
  if (!box) return
  const userId = acc.userId
  const since = new Date(Date.now() - CATCH_UP_DAYS * 86_400_000)
  const unseen = ((await c.search({ seen: false }, { uid: true })) || []).sort((a, b) => a - b)
  const prefix = `${acc.id}:`
  const key = (uid: number) => `${prefix}${box.uidValidity}:${uid}`
  // Primeira vez que esta conta é vigiada: o que já está na caixa não vira aviso.
  const first = !w.primed && !notifications.hasAny(userId, 'email', prefix)
  let changed = notifications.syncRead(userId, 'email', unseen.map(key), prefix)

  const fresh = unseen.filter((u) => u > w.lastUid)
  if (fresh.length) {
    // Junta antes de tratar: outro comando na conexão no meio do fetch trava o imapflow.
    const msgs: FetchMessageObject[] = []
    for await (const m of c.fetch(fresh.join(','), { uid: true, envelope: true, internalDate: true }, { uid: true })) msgs.push(m)
    for (const m of msgs) {
      const date = m.envelope?.date ?? m.internalDate
      // Na primeira vez, o que já estava lá entra lido; depois de um reinício, só avisa o que chegou na última semana.
      const old = first || (date ? new Date(date) < since : false)
      const from = m.envelope?.from?.[0]
      const sender = from ? from.name || from.address || 'E-mail novo' : 'E-mail novo'
      const subject = m.envelope?.subject || '(sem assunto)'
      const t = old ? null : await triar(c, m.uid, sender, subject)
      if (t) db.prepare('INSERT OR REPLACE INTO email_triagem (id, categoria, resumo) VALUES (?, ?, ?)').run(key(m.uid), t.categoria, t.resumo)
      const added = notifications.notify(userId, {
        source: 'email',
        externalId: key(m.uid),
        title: sender,
        body: t ? `${subject} — ${t.resumo}` : subject,
        link: `/email?conta=${acc.id}&pasta=INBOX&uid=${m.uid}`,
        createdAt: date ? new Date(date).toISOString() : undefined,
        read: old,
        // Newsletter e aviso automático entram no sino sem notificação do macOS.
        silent: t?.categoria === 'newsletter',
      })
      changed ||= added && (old || t?.categoria === 'newsletter')
    }
  }
  w.lastUid = Math.max(w.lastUid, Number(box.uidNext) - 1, ...unseen)
  w.primed = true
  if (w.unread !== unseen.length) {
    w.unread = unseen.length
    changed = true
  }
  if (changed) notifications.refresh(userId)
}

async function triar(c: ImapFlow, uid: number, sender: string, subject: string) {
  try {
    // Só o começo: basta para o texto e evita baixar anexos grandes.
    const m = await c.fetchOne(String(uid), { source: { start: 0, maxLength: 200_000 } }, { uid: true })
    if (!m || !m.source) return null
    const parsed = await simpleParser(m.source)
    return await triarEmail(`De: ${sender}\nAssunto: ${subject}\n\n${(parsed.text ?? '').replace(/\n{3,}/g, '\n\n')}`)
  } catch {
    return null
  }
}

// Lida no sino do studio: lida no servidor também. Os ids são "conta:uidValidity:uid".
export async function markSeen(user: Owner, externalIds: string[]) {
  const byAccount = new Map<string, string[]>()
  for (const id of externalIds) byAccount.set(id.split(':')[0], [...(byAccount.get(id.split(':')[0]) ?? []), id])
  for (const [conta, ids] of byAccount) {
    const acc = accountsOf(user.id).find((a) => a.id === conta)
    if (!acc) continue
    await inFolder(acc, 'INBOX', async (c) => {
      const uids = ids.map((id) => id.split(':')).filter(([, validity]) => validity === String(c.mailbox && c.mailbox.uidValidity)).map(([, , uid]) => uid)
      if (uids.length) await c.messageFlagsAdd(uids.join(','), ['\\Seen'], { uid: true })
    })
  }
}

// --- Resumo e conversa sobre um e-mail ---

export type EmailChatTurn = { role: 'eu' | 'ia'; text: string }

const ASK_INSTRUCTIONS = [
  'Você ajuda a entender e-mails longos, quase sempre com várias respostas citadas umas dentro das outras.',
  'Responda em português do Brasil, em markdown curto. Use só o que está no e-mail; se algo não estiver lá, diga que não está.',
  'Ao citar quem disse algo, use o nome da pessoa. Datas e números exatamente como no e-mail.',
].join('\n')

const SUMMARY = [
  'Resuma o e-mail e a conversa citada nele, do mais recente para o mais antigo quando a ordem importar. Formato:',
  '**Em uma frase:** o assunto e onde a conversa está agora.',
  '**Pontos principais:** até 6 itens.',
  '**O que pedem de quem recebeu:** pedidos, perguntas em aberto e prazos dirigidos a quem lê (ou "Nada direto").',
  '**Quem está envolvido:** pessoas e empresas, com o papel de cada uma quando der para saber.',
].join('\n')

export async function askEmail(user: User, acc: Account, input: { pasta: string; uid: number; history?: EmailChatTurn[]; question?: string }) {
  const o = await inFolder(acc, input.pasta, async (c) => (await fetchParsed(c, input.uid)).parsed)
  const question = input.question?.trim()
  const parts = [
    `Quem lê: ${user.name} <${acc.address}>`,
    `E-mail de ${who(o.from?.value[0] ? one(o.from.value[0]) : null)}, ${when(o.date)}`,
    `Para: ${list(o.to).map(who).join(', ')}`,
    list(o.cc).length ? `Cc: ${list(o.cc).map(who).join(', ')}` : '',
    `Assunto: ${o.subject ?? ''}`,
    o.attachments.length ? `Anexos: ${o.attachments.map((a) => a.filename || 'sem nome').join(', ')}` : '',
    `Corpo (com as mensagens anteriores citadas):\n${(o.text ?? '').slice(0, 120_000)}`,
    ...(input.history ?? []).map((t) => `${t.role === 'eu' ? 'Pergunta' : 'Sua resposta'}: ${t.text}`),
    question ? `Pergunta: ${question}` : SUMMARY,
  ]
  return { text: await draftWithClaude(user, `email-ia-${user.id}`, parts.filter(Boolean).join('\n\n'), ASK_INSTRUCTIONS) }
}
