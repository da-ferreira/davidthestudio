import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

// Tipos que o navegador mostra sozinho; o resto passa pelo Quick Look.
export const nativelyViewable = (type: string) =>
  /^image\/(png|jpe?g|gif|webp|svg\+xml|bmp|avif|x-icon)$/.test(type) || /^(text\/|audio\/|video\/)/.test(type) || type === 'application/pdf' || type === 'application/json'

const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', tiff: 'image/tiff', svg: 'image/svg+xml', css: 'text/css' }

// Anexos chegam muitas vezes como octet-stream; a extensão diz mais.
const BY_EXT: Record<string, string> = {
  pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml',
  txt: 'text/plain', csv: 'text/csv', json: 'application/json', html: 'text/html', htm: 'text/html', mp3: 'audio/mpeg', mp4: 'video/mp4', mov: 'video/quicktime',
}
export const guessType = (fileName: string, type: string) =>
  type && type !== 'application/octet-stream' ? type : (BY_EXT[path.extname(fileName).slice(1).toLowerCase()] ?? type ?? 'application/octet-stream')

const page = (text: string) =>
  `<!doctype html><meta charset="utf-8"><body style="font:14px Inter,system-ui,sans-serif;color:#737373;display:flex;height:90vh;align-items:center;justify-content:center;text-align:center">${text}</body>`

const semPrevia = { contentType: 'text/html', content: page('Esse tipo de arquivo não tem pré-visualização.<br>Use Baixar para abrir no seu aparelho.') }

// Na VPS não há Quick Look: o LibreOffice converte Word, Excel, PowerPoint, OpenDocument e afins em PDF.
// Cada conversão tem o próprio perfil, senão duas ao mesmo tempo brigam pelo do usuário.
async function libreOffice(content: Buffer, fileName: string) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-previa-'))
  try {
    const file = path.join(dir, path.basename(fileName).replace(/[^\w.\- ]/g, '_') || 'anexo')
    await fs.writeFile(file, content)
    const args = [`-env:UserInstallation=file://${dir}/perfil`, '--headless', '--convert-to', 'pdf', '--outdir', path.join(dir, 'out'), file]
    await new Promise<void>((resolve) => execFile('soffice', args, { timeout: 60_000 }, () => resolve()))
    const pdf = (await fs.readdir(path.join(dir, 'out')).catch(() => [])).find((f) => f.endsWith('.pdf'))
    return pdf ? { contentType: 'application/pdf', content: await fs.readFile(path.join(dir, 'out', pdf)) } : semPrevia
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

// O Quick Look do macOS (o da barra de espaço no Finder) gera HTML ou PDF para Office, Pages, Keynote, TIFF, HEIC…
export async function quickLook(content: Buffer, fileName: string): Promise<{ contentType: string; content: Buffer | string }> {
  const fallback = semPrevia
  if (process.platform !== 'darwin') return libreOffice(content, fileName)
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-previa-'))
  try {
    const file = path.join(dir, path.basename(fileName).replace(/[^\w.\- ]/g, '_') || 'anexo')
    await fs.writeFile(file, content)
    const out = path.join(dir, 'out')
    await fs.mkdir(out)
    await new Promise<void>((resolve) => execFile('qlmanage', ['-p', '-o', out, file], { timeout: 30_000 }, () => resolve()))
    const bundle = (await fs.readdir(out)).find((f) => f.endsWith('.qlpreview'))
    if (bundle) {
      const files = await fs.readdir(path.join(out, bundle))
      const main = files.find((f) => f.startsWith('Preview.'))
      if (main?.endsWith('.html')) {
        let html = await fs.readFile(path.join(out, bundle, main), 'utf8')
        // As imagens do documento vêm como arquivos ao lado, citados por cid:.
        for (const f of files.filter((x) => x !== main && !x.endsWith('.plist'))) {
          const data = await fs.readFile(path.join(out, bundle, f))
          html = html.split(`cid:${f}`).join(`data:${MIME[path.extname(f).slice(1).toLowerCase()] ?? 'application/octet-stream'};base64,${data.toString('base64')}`)
        }
        return { contentType: 'text/html', content: html }
      }
      if (main?.endsWith('.pdf')) return { contentType: 'application/pdf', content: await fs.readFile(path.join(out, bundle, main)) }
      if (main && /\.(png|jpe?g|gif|tiff?)$/i.test(main)) return { contentType: MIME[path.extname(main).slice(1).toLowerCase()] ?? 'image/png', content: await fs.readFile(path.join(out, bundle, main)) }
    }
    // Sem pré-visualização completa: pelo menos a miniatura grande (ex.: HEIC, vídeos de outros formatos).
    await new Promise<void>((resolve) => execFile('qlmanage', ['-t', '-s', '1600', '-o', out, file], { timeout: 30_000 }, () => resolve()))
    const thumb = (await fs.readdir(out)).find((f) => f.endsWith('.png'))
    if (thumb) {
      const img = await fs.readFile(path.join(out, thumb))
      return { contentType: 'text/html', content: `<!doctype html><body style="margin:0;display:flex;min-height:100vh;align-items:center;justify-content:center;background:#f7f7f7"><img style="max-width:100%" src="data:image/png;base64,${img.toString('base64')}">` }
    }
    return fallback
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}
