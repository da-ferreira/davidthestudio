import type { UploadedImage } from '@studio/shared'
import { api } from '@/lib/api'

// Os mesmos do daemon (daemon/src/images.ts).
export const ACCEPTED = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']
export const MAX_IMAGES = 10
// A API do Claude recusa imagem com mais de 5 MB já em base64 (3,75 MB de arquivo) e, em conversa com muitas, lado acima de 2000 px.
const MAX_BYTES = 3.75 * 1024 * 1024
const MAX_LADO = 2000

export const imageUrl = (id: string) => `/api/images/${id}`

// Mensagem de erro se o arquivo não pode ser anexado; null se pode.
export function checkFile(file: File): string | null {
  if (!ACCEPTED.includes(file.type)) return 'Só dá para anexar PNG, JPEG, GIF ou WebP'
  return null
}

async function reduzir(file: File): Promise<Blob> {
  if (file.size <= MAX_BYTES) return file
  const src = URL.createObjectURL(file)
  try {
    const img = new Image()
    img.src = src
    await img.decode()
    const escala = Math.min(1, MAX_LADO / Math.max(img.naturalWidth, img.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(img.naturalWidth * escala))
    canvas.height = Math.max(1, Math.round(img.naturalHeight * escala))
    const ctx = canvas.getContext('2d')!
    // JPEG não tem transparência: sem o fundo branco, ela sairia preta.
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.9))
    if (!blob) throw new Error()
    return blob
  } catch {
    throw new Error('Não deu para reduzir a imagem')
  } finally {
    URL.revokeObjectURL(src)
  }
}

export async function uploadImage(original: File): Promise<string> {
  const file = await reduzir(original)
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(new Error('Não deu para ler a imagem'))
    reader.readAsDataURL(file)
  })
  const { id } = await api<UploadedImage>('/images', { method: 'POST', body: { mediaType: file.type, data: url.slice(url.indexOf(',') + 1) } })
  return id
}
