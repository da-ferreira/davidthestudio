import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import type { EmailServer, MicrosoftLogin } from '@studio/shared'
import { HttpError } from './http-error.ts'

// O Microsoft 365 não aceita senha no IMAP/SMTP: entra pela conta Microsoft (OAuth com PKCE, sem segredo),
// num aplicativo registrado no Entra da empresa. Os IDs dele ficam no microsoft.txt, fora do git:
// junto do daemon no app do Mac, ou na raiz do repo rodando do código.
const FILES = [path.join(import.meta.dirname, 'microsoft.txt'), path.join(import.meta.dirname, '../../microsoft.txt')]
const GUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i

function app(): { clientId: string; tenant: string } | null {
  const file = FILES.find((f) => fs.existsSync(f))
  if (!file) return null
  const lines = fs.readFileSync(file, 'utf8').split('\n')
  const id = (label: RegExp) => lines.find((l) => label.test(l))?.match(GUID)?.[0]
  const clientId = id(/aplicativo|client/i)
  const tenant = id(/locat|tenant|diret/i)
  return clientId && tenant ? { clientId, tenant } : null
}

export const available = () => !!app()

export const IMAP: EmailServer = { host: 'outlook.office365.com', port: 993 }
export const SMTP: EmailServer = { host: 'smtp.office365.com', port: 587 }
const SCOPE = 'https://outlook.office.com/IMAP.AccessAsUser.All https://outlook.office.com/SMTP.Send offline_access openid profile email'

type Tokens = { access_token: string; refresh_token?: string; expires_in: number; id_token?: string }
class OAuthError extends Error {}

async function token(body: Record<string, string>): Promise<Tokens> {
  const a = app()
  if (!a) throw new HttpError(400, 'Falta o microsoft.txt com os IDs do aplicativo da Microsoft')
  const res = await fetch(`https://login.microsoftonline.com/${a.tenant}/oauth2/v2.0/token`, {
    method: 'POST',
    body: new URLSearchParams({ client_id: a.clientId, scope: SCOPE, ...body }),
  })
  const json = (await res.json()) as Tokens & { error?: string; error_description?: string }
  if (!res.ok) throw new OAuthError(json.error_description?.split('\n')[0] ?? json.error ?? `A Microsoft respondeu ${res.status}`)
  return json
}

// O token de acesso vale ~1 h; o refresh token gera outro e a Microsoft pode trocá-lo a cada uso (save grava o novo).
const cache = new Map<string, Promise<{ token: string; until: number }>>()

export async function accessToken(accountId: string, refreshToken: string, save: (refreshToken: string) => void): Promise<string> {
  const hit = cache.get(accountId)
  if (hit) {
    const t = await hit.catch(() => null)
    if (t && t.until > Date.now()) return t.token
    if (cache.get(accountId) === hit) cache.delete(accountId)
  }
  const p = token({ grant_type: 'refresh_token', refresh_token: refreshToken }).then((t) => {
    if (t.refresh_token && t.refresh_token !== refreshToken) save(t.refresh_token)
    return { token: t.access_token, until: Date.now() + (t.expires_in - 300) * 1000 }
  })
  cache.set(accountId, p)
  try {
    return (await p).token
  } catch (e) {
    cache.delete(accountId)
    // Recusa da Microsoft (login revogado ou vencido) não se resolve sozinha; falha de rede, sim.
    if (e instanceof OAuthError) throw new HttpError(400, `O login da Microsoft expirou (${e.message}); entre de novo em Conexões`)
    throw e
  }
}

export const forget = (accountId: string) => cache.delete(accountId)

// --- Login ---

// O navegador volta para um servidor local de uso único (http://localhost:<porta>, como cadastrado no Entra).
type Pending = MicrosoftLogin & { server: http.Server; timer?: ReturnType<typeof setTimeout> }
const pending = new Map<string, Pending>()

// O resultado (erro ou aviso) é entregue uma vez e some.
export function loginState(userId: string): MicrosoftLogin | null {
  const p = pending.get(userId)
  if (!p) return null
  if (!p.waiting) pending.delete(userId)
  return { waiting: p.waiting, error: p.error, warning: p.warning }
}

export function cancelLogin(userId: string) {
  const p = pending.get(userId)
  if (!p) return
  clearTimeout(p.timer)
  p.server.close()
  pending.delete(userId)
}

const page = (error: string | null) =>
  `<!doctype html><meta charset="utf-8"><title>david the studio</title><body style="font-family:Inter,system-ui,sans-serif;display:grid;place-items:center;height:90vh;color:#0a0a0a"><div style="max-width:480px;text-align:center"><p style="font-size:18px;font-weight:600">${error ? 'Não deu certo' : 'E-mail conectado'}</p><p style="color:#737373">${error ? error.replace(/</g, '&lt;') : 'Pode fechar esta aba e voltar ao david the studio.'}</p></div>`

// finish testa e grava a conta; devolve um aviso (ex.: o envio não funcionou) ou lança o erro.
export async function startLogin(userId: string, finish: (address: string, refreshToken: string) => Promise<string | null>): Promise<{ url: string }> {
  const a = app()
  if (!a) throw new HttpError(400, 'Falta o microsoft.txt com os IDs do aplicativo da Microsoft')
  cancelLogin(userId)
  const verifier = crypto.randomBytes(32).toString('base64url')
  const state = crypto.randomBytes(16).toString('base64url')
  const p: Pending = { waiting: true, error: null, warning: null, server: http.createServer() }
  const done = (error: string | null, warning: string | null = null) => {
    Object.assign(p, { waiting: false, error, warning })
    clearTimeout(p.timer)
    p.server.close()
  }
  let redirect = ''

  p.server.on('request', async (req, res) => {
    const u = new URL(req.url ?? '/', redirect)
    if (u.pathname !== '/' || !p.waiting || u.searchParams.get('state') !== state) return res.writeHead(404).end()
    let error = u.searchParams.get('error_description')?.split('\n')[0] ?? u.searchParams.get('error')
    let warning: string | null = null
    if (!error)
      try {
        const t = await token({ grant_type: 'authorization_code', code: u.searchParams.get('code') ?? '', redirect_uri: redirect, code_verifier: verifier })
        const claims = JSON.parse(Buffer.from(t.id_token?.split('.')[1] ?? '', 'base64url').toString() || '{}') as { email?: string; preferred_username?: string }
        const address = (claims.email ?? claims.preferred_username ?? '').toLowerCase()
        if (!address.includes('@') || !t.refresh_token) throw new Error('A Microsoft não devolveu o e-mail da conta')
        warning = await finish(address, t.refresh_token)
      } catch (e) {
        error = (e as Error).message
      }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(page(error))
    done(error, warning)
  })
  await new Promise<void>((resolve, reject) => {
    p.server.once('error', reject)
    p.server.listen(0, '127.0.0.1', resolve)
  })
  redirect = `http://localhost:${(p.server.address() as AddressInfo).port}`
  p.timer = setTimeout(() => done('O login não terminou em 10 minutos; comece de novo'), 10 * 60_000)
  pending.set(userId, p)

  const q = new URLSearchParams({
    client_id: a.clientId,
    response_type: 'code',
    redirect_uri: redirect,
    response_mode: 'query',
    scope: SCOPE,
    state,
    code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    prompt: 'select_account',
  })
  return { url: `https://login.microsoftonline.com/${a.tenant}/oauth2/v2.0/authorize?${q}` }
}
