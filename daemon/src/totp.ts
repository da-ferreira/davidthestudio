import crypto from 'node:crypto'

// Código de 6 dígitos que muda a cada 30 s (RFC 6238), o dos apps autenticadores.
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const PASSO = 30

export function novoSegredo() {
  const bytes = crypto.randomBytes(20)
  let bits = ''
  for (const b of bytes) bits += b.toString(2).padStart(8, '0')
  return bits.match(/.{1,5}/g)!.map((c) => B32[parseInt(c.padEnd(5, '0'), 2)]).join('')
}

function chave(segredo: string) {
  let bits = ''
  for (const c of segredo.replace(/=+$/, '').toUpperCase()) bits += B32.indexOf(c).toString(2).padStart(5, '0')
  return Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)))
}

function codigo(segredo: string, passo: number) {
  const msg = Buffer.alloc(8)
  msg.writeBigUInt64BE(BigInt(passo))
  const h = crypto.createHmac('sha1', chave(segredo)).update(msg).digest()
  const o = h[h.length - 1] & 0xf
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}

export const uri = (segredo: string, conta: string) => `otpauth://totp/${encodeURIComponent(`david the studio:${conta}`)}?secret=${segredo}&issuer=${encodeURIComponent('david the studio')}`

// Aceita um passo antes ou depois (relógio do celular adiantado ou atrasado) e nunca o mesmo passo duas vezes.
const usados = new Map<string, number>()
export function confere(segredo: string, digitado: string, quem: string) {
  const d = (digitado ?? '').replace(/\s/g, '')
  if (!/^\d{6}$/.test(d)) return false
  const agora = Math.floor(Date.now() / 1000 / PASSO)
  for (const p of [agora - 1, agora, agora + 1]) {
    if (!crypto.timingSafeEqual(Buffer.from(codigo(segredo, p)), Buffer.from(d))) continue
    if ((usados.get(quem) ?? -1) >= p) return false
    usados.set(quem, p)
    return true
  }
  return false
}
