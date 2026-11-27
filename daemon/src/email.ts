import { randomUUID } from 'node:crypto'
import dns from 'node:dns/promises'
import { ImapFlow, type FetchMessageObject, type MessageStructureObject } from 'imapflow'
import { simpleParser, type AddressObject, type ParsedMail } from 'mailparser'
import nodemailer from 'nodemailer'
import MailComposer from 'nodemailer/lib/mail-composer'
import type { EmailAddress, EmailFolder, EmailMessage, EmailOutgoing, EmailPage, EmailRef, EmailServer, EmailStatus, EmailSummary, User } from '@studio/shared'
import { run as draftWithClaude } from './comment-draft.ts'
import { parseInvite } from './ics.ts'
import { credential, dropCredential, saveCredential } from './connections.ts'
import { db } from './db.ts'
import { HttpError } from './http-error.ts'
import { guessType } from './preview.ts'
import * as notifications from './notifications.ts'

type Owner = { id: string; admin: boolean }
type Conf = { password: string; imap: EmailServer; smtp: EmailServer }

// --- Conexão ---

// Provedores conhecidos pelo MX do domínio; o resto tenta imap./smtp. do próprio domínio.
const PRESETS: { mx: RegExp; imap: EmailServer; smtp: EmailServer }[] = [
  { mx: /locaweb\.com\.br\.?$/i, imap: { host: 'email-ssl.com.br', port: 993 }, smtp: { host: 'email-ssl.com.br', port: 465 } },
  { mx: /(google|googlemail)\.com\.?$/i, imap: { host: 'imap.gmail.com', port: 993 }, smtp: { host: 'smtp.gmail.com', port: 465 } },
  { mx: /outlook\.com\.?$/i, imap: { host: 'outlook.office365.com', port: 993 }, smtp: { host: 'smtp.office365.com', port: 587 } },
  { mx: /zoho\.(com|eu)\.?$/i, imap: { host: 'imap.zoho.com', port: 993 }, smtp: { host: 'smtp.zoho.com', port: 465 } },
  { mx: /hostinger\.com\.?$/i, imap: { host: 'imap.hostinger.com', port: 993 }, smtp: { host: 'smtp.hostinger.com', port: 465 } },
]

// Endereço da mensagem no webmail, pelo servidor IMAP conectado.
function webLink(imapHost: string, address: string, pasta: string, uid: number, messageId: string | undefined): EmailMessage['web'] {
  if (imapHost === 'email-ssl.com.br')
    return { name: 'Locaweb', url: `https://webmail-seguro.com.br/?_task=mail&_action=show&_uid=${uid}&_mbox=${encodeURIComponent(pasta)}` }
  if (imapHost === 'imap.gmail.com' && messageId)
    return { name: 'Gmail', url: `https://mail.google.com/mail/u/${encodeURIComponent(address)}/#search/${encodeURIComponent(`rfc822msgid:${messageId.replace(/^<|>$/g, '')}`)}` }
  return null
}

async function detect(domain: string): Promise<{ imap: EmailServer; smtp: EmailServer }> {
  const mx = await dns.resolveMx(domain).catch(() => [])
  const hit = PRESETS.find((p) => mx.some((m) => p.mx.test(m.exchange)))
  return hit ?? { imap: { host: `imap.${domain}`, port: 993 }, smtp: { host: `smtp.${domain}`, port: 465 } }
}

function conf(user: Owner) {
  const c = credential(user.id, 'email')
  if (!c) throw new HttpError(400, 'Conecte o seu e-mail na tela Conexões')
  return { address: c.account, ...(JSON.parse(c.secret) as Conf) }
}

export function emailStatus(user: Owner): EmailStatus {
  const c = credential(user.id, 'email')
  if (!c) return { connected: false, address: null, imap: null, smtp: null }
  const { imap, smtp } = JSON.parse(c.secret) as Conf
  return { connected: true, address: c.account, imap, smtp }
}

const server = (s: EmailServer | undefined) => (s?.host?.trim() ? { host: s.host.trim(), port: Number(s.port) || 0 } : undefined)

const newImap = (address: string, c: Conf) =>
  new ImapFlow({ host: c.imap.host, port: c.imap.port, secure: c.imap.port === 993, auth: { user: address, pass: c.password }, logger: false })

const transport = (address: string, c: Conf) =>
  nodemailer.createTransport({ host: c.smtp.host, port: c.smtp.port, secure: c.smtp.port === 465, auth: { user: address, pass: c.password } })

export async function saveEmail(user: Owner, input: { address?: string; password?: string; imap?: EmailServer; smtp?: EmailServer }) {
  const address = input.address?.trim().toLowerCase() ?? ''
  const domain = address.match(/^[^@\s]+@([^@\s]+\.[^@\s]+)$/)?.[1]
  if (!domain) throw new HttpError(400, 'Endereço de e-mail inválido')
  if (!input.password) throw new HttpError(400, 'Digite a senha')
  const found = await detect(domain)
  const c: Conf = { password: input.password, imap: server(input.imap) ?? found.imap, smtp: server(input.smtp) ?? found.smtp }

  const imap = newImap(address, c)
  imap.on('error', () => {})
  try {
    await imap.connect()
    await imap.logout()
  } catch (e) {
    const err = e as { authenticationFailed?: boolean; message?: string }
    throw new HttpError(400, err.authenticationFailed ? 'O servidor recusou o e-mail ou a senha' : `Não conectou em ${c.imap.host}:${c.imap.port} (${err.message ?? 'erro'})`)
  }
  try {
    await transport(address, c).verify()
  } catch (e) {
    throw new HttpError(400, `A leitura funcionou, mas o envio não: ${c.smtp.host}:${c.smtp.port} (${(e as Error).message})`)
  }
  saveCredential(user.id, 'email', JSON.stringify(c), address)
  close(user)
  watch(user.id)
}

export function removeEmail(user: Owner) {
  dropCredential(user.id, 'email')
  close(user)
  unwatch(user.id)
}

// Uma conexão IMAP aberta por pessoa; os pedidos esperam a vez na trava da pasta.
const clients = new Map<string, Promise<ImapFlow>>()

function close(user: Owner) {
  clients.get(user.id)?.then((c) => c.logout().catch(() => {})).catch(() => {})
  clients.delete(user.id)
}

async function imap(user: Owner): Promise<ImapFlow> {
  const open = clients.get(user.id)
  if (open) {
    const c = await open.catch(() => null)
    if (c?.usable) return c
    if (clients.get(user.id) === open) clients.delete(user.id)
  }
  const { address, ...c } = conf(user)
  const p = (async () => {
    const client = newImap(address, c)
    client.on('error', () => {})
    client.on('close', () => clients.get(user.id) === p && clients.delete(user.id))
    await client.connect()
    return client
  })()
  clients.set(user.id, p)
  try {
    return await p
  } catch (e) {
    clients.delete(user.id)
    const err = e as { authenticationFailed?: boolean }
    throw new HttpError(400, err.authenticationFailed ? 'O servidor recusou a senha do e-mail; conecte de novo em Conexões' : 'Não foi possível falar com o servidor de e-mail')
  }
}

async function inFolder<T>(user: Owner, path: string, fn: (c: ImapFlow) => Promise<T>): Promise<T> {
  if (!path) throw new HttpError(400, 'Diga a pasta')
  const c = await imap(user)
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

export async function listFolders(user: Owner): Promise<EmailFolder[]> {
  const c = await imap(user)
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

async function folderOf(user: Owner, special: NonNullable<EmailFolder['special']>) {
  return (await listFolders(user)).find((f) => f.special === special)?.path ?? null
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

export async function listMessages(user: Owner, q: { pasta: string; pagina?: string; q?: string }): Promise<EmailPage> {
  const page = Math.max(1, Number(q.pagina) || 1)
  const text = q.q?.trim()
  return inFolder(user, q.pasta, async (c) => {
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

export async function getMessage(user: Owner, pasta: string, uid: number | string): Promise<EmailMessage> {
  return inFolder(user, pasta, async (c) => {
    const { m, parsed } = await fetchParsed(c, uid)
    if (!m.flags?.has('\\Seen')) {
      await c.messageFlagsAdd(uidOf(uid), ['\\Seen'], { uid: true })
      m.flags?.add('\\Seen')
    }
    if (c.mailbox && c.mailbox.path.toUpperCase() === 'INBOX' && notifications.markReadExternal(user.id, 'email', [`${c.mailbox.uidValidity}:${m.uid}`])) notifications.refresh(user.id)
    const { html, used } = inline(parsed)
    const { address, imap: server } = conf(user)
    const cal = parsed.attachments.findIndex((a) => a.contentType === 'text/calendar' || /\.ics$/i.test(a.filename ?? ''))
    const invite = cal >= 0 ? parseInvite(parsed.attachments[cal].content.toString('utf8')) : null
    return {
      ...summary(m),
      web: webLink(server.host, address, pasta, m.uid, parsed.messageId),
      cc: list(parsed.cc),
      replyTo: list(parsed.replyTo),
      html,
      text: parsed.text ?? '',
      attachments: parsed.attachments
        .map((a, index) => ({ index, fileName: a.filename || `anexo-${index + 1}`, contentType: guessType(a.filename ?? '', a.contentType), size: a.size }))
        .filter((a) => !used.has(a.index) && !(invite && a.index === cal)),
      invite: invite && { ...invite, index: cal },
    }
  })
}

export async function getAttachment(user: Owner, pasta: string, uid: number | string, index: number) {
  return inFolder(user, pasta, async (c) => {
    const a = (await fetchParsed(c, uid)).parsed.attachments[index]
    if (!a) throw new HttpError(404, 'Anexo não encontrado')
    return { fileName: a.filename || (a.contentType === 'text/calendar' ? 'convite.ics' : `anexo-${index + 1}`), contentType: guessType(a.filename ?? '', a.contentType), content: a.content }
  })
}

export async function updateMessage(user: Owner, pasta: string, uid: number | string, p: { seen?: boolean; flagged?: boolean }) {
  await inFolder(user, pasta, async (c) => {
    for (const [flag, on] of [['\\Seen', p.seen], ['\\Flagged', p.flagged]] as const) {
      if (on === true) await c.messageFlagsAdd(uidOf(uid), [flag], { uid: true })
      if (on === false) await c.messageFlagsRemove(uidOf(uid), [flag], { uid: true })
    }
  })
}

// Vai para a Lixeira; quem já está nela é apagado de vez.
export async function deleteMessage(user: Owner, pasta: string, uid: number | string) {
  const trash = await folderOf(user, 'trash')
  await inFolder(user, pasta, async (c) => {
    if (!trash || trash === pasta) await c.messageDelete(uidOf(uid), { uid: true })
    else await c.messageMove(uidOf(uid), trash, { uid: true })
  })
}

// --- Enviar ---

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const who = (a: EmailAddress | null | undefined) => (a ? (a.name ? `${a.name} <${a.address}>` : a.address) : 'alguém')
const when = (d: Date | undefined) => (d ?? new Date()).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })

async function original(user: Owner, ref: EmailRef) {
  return inFolder(user, ref.pasta, async (c) => (await fetchParsed(c, ref.uid)).parsed)
}

export async function sendMessage(user: User, out: EmailOutgoing) {
  const { address, ...c } = conf(user)
  if (!out.to?.trim() && !out.cc?.trim() && !out.bcc?.trim()) throw new HttpError(400, 'Diga para quem vai o e-mail')
  const body = out.text ?? ''
  let text = body
  let html = `<div style="white-space:pre-wrap">${escapeHtml(body)}</div>`
  const headers: { inReplyTo?: string; references?: string[] } = {}
  const attachments: { filename: string; contentType: string; content: Buffer; cid?: string }[] = (out.files ?? []).map((f) => ({ filename: f.fileName, contentType: f.contentType, content: Buffer.from(f.data, 'base64') }))

  const ref = out.reply ?? out.forward
  if (ref) {
    const o = await original(user, ref)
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
    await transport(address, c).sendMail(mail)
  } catch (e) {
    throw new HttpError(400, `O servidor não enviou: ${(e as Error).message}`)
  }

  // O Gmail guarda sozinho em Enviados; os outros (Locaweb incluída) não.
  if (!/gmail\.com$/i.test(c.smtp.host)) {
    const sent = await folderOf(user, 'sent')
    if (sent) {
      const composer = new MailComposer(mail)
      const node = composer.compile()
      ;(node as unknown as { keepBcc: boolean }).keepBcc = true
      const raw = await node.build()
      await (await imap(user)).append(sent, raw, ['\\Seen']).catch(() => {})
    }
  }
  if (out.reply) await updateFlag(user, out.reply, '\\Answered').catch(() => {})
}

async function updateFlag(user: Owner, ref: EmailRef, flag: string) {
  await inFolder(user, ref.pasta, (c) => c.messageFlagsAdd(uidOf(ref.uid), [flag], { uid: true }))
}

// --- Escrever com IA ---

const INSTRUCTIONS = [
  'Você escreve e-mails em nome de quem vai revisar e enviar.',
  'Responda no idioma do e-mail original; sem original, em português do Brasil.',
  'Use só o que está na orientação e no e-mail original; não invente fatos, datas, valores nem compromissos.',
  'Tom profissional e direto, do tamanho que o assunto pede. Texto simples, sem markdown.',
  'Termine com uma despedida curta e o primeiro nome de quem envia.',
].join('\n')

export async function draftEmail(user: User, input: { hint?: string; subject?: string; reply?: EmailRef; forward?: EmailRef }): Promise<{ subject?: string; text: string }> {
  const ref = input.reply ?? input.forward
  const hint = input.hint?.trim() ?? ''
  if (!ref && !hint) throw new HttpError(400, 'Escreva no corpo a ideia do e-mail')
  const o = ref ? await original(user, ref) : null
  const parts = [
    `Quem envia: ${user.name} <${conf(user).address}>`,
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

// Conexão própria, parada na Caixa de entrada em IDLE: o servidor avisa na hora quando chega algo.
type Watcher = { client: ImapFlow | null; timer?: ReturnType<typeof setTimeout>; poll?: ReturnType<typeof setInterval>; lastUid: number; unread: number; primed: boolean; stopped: boolean }
const watchers = new Map<string, Watcher>()
const CATCH_UP_DAYS = 7

export function startWatching() {
  for (const { user_id } of db.prepare("SELECT user_id FROM credentials WHERE kind = 'email'").all() as { user_id: string }[]) watch(user_id)
}

export const inboxUnread = (userId: string) => watchers.get(userId)?.unread ?? 0

function unwatch(userId: string) {
  const w = watchers.get(userId)
  if (!w) return
  w.stopped = true
  clearTimeout(w.timer)
  clearInterval(w.poll)
  w.client?.logout().catch(() => {})
  watchers.delete(userId)
}

function watch(userId: string) {
  unwatch(userId)
  const w: Watcher = { client: null, lastUid: 0, unread: 0, primed: false, stopped: false }
  watchers.set(userId, w)
  connectWatcher(userId, w)
}

async function connectWatcher(userId: string, w: Watcher) {
  const retry = () => {
    if (w.stopped) return
    clearInterval(w.poll)
    w.client = null
    w.timer = setTimeout(() => connectWatcher(userId, w), 60_000)
  }
  let address: string, c: Conf
  try {
    ;({ address, ...c } = conf({ id: userId, admin: false }))
  } catch {
    return
  }
  const client = newImap(address, c)
  client.on('error', () => {})
  client.on('close', retry)
  let busy = false
  const check = async () => {
    if (busy || w.stopped) return
    busy = true
    try {
      await checkInbox(userId, w, client)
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

async function checkInbox(userId: string, w: Watcher, c: ImapFlow) {
  const box = c.mailbox
  if (!box) return
  const since = new Date(Date.now() - CATCH_UP_DAYS * 86_400_000)
  const unseen = ((await c.search({ seen: false }, { uid: true })) || []).sort((a, b) => a - b)
  const key = (uid: number) => `${box.uidValidity}:${uid}`
  // Primeira vez que este e-mail é vigiado: o que já está na caixa não vira aviso.
  const first = !w.primed && !notifications.hasAny(userId, 'email')
  let changed = notifications.syncRead(userId, 'email', unseen.map(key))

  const fresh = unseen.filter((u) => u > w.lastUid)
  if (fresh.length) {
    for await (const m of c.fetch(fresh.join(','), { uid: true, envelope: true, internalDate: true }, { uid: true })) {
      const date = m.envelope?.date ?? m.internalDate
      // Na primeira vez, o que já estava lá entra lido; depois de um reinício, só avisa o que chegou na última semana.
      const old = first || (date ? new Date(date) < since : false)
      const from = m.envelope?.from?.[0]
      const added = notifications.notify(userId, {
        source: 'email',
        externalId: key(m.uid),
        title: from ? from.name || from.address || 'E-mail novo' : 'E-mail novo',
        body: m.envelope?.subject || '(sem assunto)',
        link: `/email?pasta=INBOX&uid=${m.uid}`,
        createdAt: date ? new Date(date).toISOString() : undefined,
        read: old,
      })
      changed ||= added && old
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

// Lida no sino do studio: lida no servidor também.
export async function markSeen(user: Owner, externalIds: string[]) {
  await inFolder(user, 'INBOX', async (c) => {
    const uids = externalIds.filter((id) => id.split(':')[0] === String(c.mailbox && c.mailbox.uidValidity)).map((id) => id.split(':')[1])
    if (uids.length) await c.messageFlagsAdd(uids.join(','), ['\\Seen'], { uid: true })
  })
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

export async function askEmail(user: User, input: { pasta: string; uid: number; history?: EmailChatTurn[]; question?: string }) {
  const o = await inFolder(user, input.pasta, async (c) => (await fetchParsed(c, input.uid)).parsed)
  const question = input.question?.trim()
  const parts = [
    `Quem lê: ${user.name} <${conf(user).address}>`,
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
