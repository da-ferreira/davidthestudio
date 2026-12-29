import fs from 'node:fs'
import path from 'node:path'
import webpush from 'web-push'
import type { User } from '@studio/shared'
import { DATA_DIR, db } from './db.ts'
import { HttpError } from './http-error.ts'

// Avisos no celular e no navegador mesmo com o studio fechado (Web Push). As chaves VAPID nascem na
// primeira vez e ficam na pasta de dados; trocar as chaves invalida as inscrições dos aparelhos.
const ARQUIVO = path.join(DATA_DIR, 'vapid.json')
let chaves: { publicKey: string; privateKey: string } | null = null
function vapid() {
  if (chaves) return chaves
  if (fs.existsSync(ARQUIVO)) chaves = JSON.parse(fs.readFileSync(ARQUIVO, 'utf8'))
  else {
    chaves = webpush.generateVAPIDKeys()
    fs.writeFileSync(ARQUIVO, JSON.stringify(chaves), { mode: 0o600 })
  }
  // A Apple exige um contato https: ou mailto: no "sub" e recusa localhost (BadJwtToken).
  webpush.setVapidDetails(process.env.STUDIO_URL || 'mailto:studio@example.com', chaves!.publicKey, chaves!.privateKey)
  return chaves!
}

export const chavePublica = () => ({ chave: vapid().publicKey })

type Inscricao = { endpoint: string; keys: { p256dh: string; auth: string } }

export function inscrever(user: User, i: Inscricao, aparelho: string) {
  if (!i?.endpoint?.startsWith('https://') || !i.keys?.p256dh || !i.keys?.auth) throw new HttpError(400, 'Inscrição inválida')
  db.prepare('INSERT INTO push_inscricoes (endpoint, user_id, p256dh, auth, aparelho) VALUES (?, ?, ?, ?, ?) ON CONFLICT (endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth')
    .run(i.endpoint, user.id, i.keys.p256dh, i.keys.auth, aparelho.slice(0, 120))
}

export function sair(user: User, endpoint: string) {
  db.prepare('DELETE FROM push_inscricoes WHERE user_id = ? AND endpoint = ?').run(user.id, endpoint ?? '')
}

export const inscrito = (user: User, endpoint: string) => ({ inscrito: !!db.prepare('SELECT 1 FROM push_inscricoes WHERE user_id = ? AND endpoint = ?').get(user.id, endpoint ?? '') })

export function enviar(userId: string, aviso: { id: string; title: string; body: string; link: string | null }) {
  const rows = db.prepare('SELECT endpoint, p256dh, auth FROM push_inscricoes WHERE user_id = ?').all(userId) as { endpoint: string; p256dh: string; auth: string }[]
  if (!rows.length) return
  vapid()
  const corpo = JSON.stringify(aviso)
  for (const r of rows)
    webpush.sendNotification({ endpoint: r.endpoint, keys: { p256dh: r.p256dh, auth: r.auth } }, corpo, { TTL: 3600 }).catch((e: { statusCode?: number; body?: string; message?: string }) => {
      // 404/410: o aparelho saiu (desinstalou, limpou os dados); as outras falhas são passageiras.
      if (e.statusCode === 404 || e.statusCode === 410) db.prepare('DELETE FROM push_inscricoes WHERE endpoint = ?').run(r.endpoint)
      else console.error('Web Push recusado:', e.statusCode, e.body ?? e.message)
    })
}
