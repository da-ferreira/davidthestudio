import { execFile, execFileSync } from 'node:child_process'
import type { AppleIaStatus } from '@studio/shared'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export type Triagem = { categoria: 'importante' | 'convite' | 'newsletter' | 'outro'; resumo: string }

// No app do Mac o executável vem compilado ao lado do daemon; rodando do código, compila na primeira vez.
let bin: string | null | undefined
function helper(): string | null {
  if (bin !== undefined) return bin
  bin = null
  if (process.platform !== 'darwin') return bin
  const bundled = path.join(import.meta.dirname, 'apple-ia')
  if (fs.existsSync(bundled)) return (bin = bundled)
  const src = path.join(import.meta.dirname, '../native/apple-ia.swift')
  const out = path.join(os.tmpdir(), 'studio-apple-ia')
  try {
    if (!fs.existsSync(out) || fs.statSync(out).mtimeMs < fs.statSync(src).mtimeMs) execFileSync('swiftc', ['-O', '-o', out, src], { stdio: 'ignore' })
    bin = out
  } catch {
    // Sem swiftc: segue sem a IA da Apple.
  }
  return bin
}

// null quando o modelo não está disponível (Apple Intelligence desligado, Mac sem suporte) ou falhou.
export function triarEmail(texto: string): Promise<Triagem | null> {
  const b = helper()
  if (!b) return Promise.resolve(null)
  return new Promise((resolve) => {
    // O modelo aceita uns 4 mil tokens somando instruções, esquema e resposta.
    const child = execFile(b, { timeout: 30_000 }, (err, stdout) => {
      if (err) return resolve(null)
      try {
        resolve(JSON.parse(stdout) as Triagem)
      } catch {
        resolve(null)
      }
    })
    child.stdin?.end(texto.slice(0, 3000))
  })
}

export function appleIaStatus(): Promise<AppleIaStatus> {
  const b = helper()
  if (!b) return Promise.resolve({ disponivel: false, motivo: process.platform === 'darwin' ? 'indisponivel' : 'so-mac' })
  return new Promise((resolve) =>
    execFile(b, ['--status'], { timeout: 10_000 }, (err, stdout) => {
      try {
        const { motivo } = JSON.parse(stdout) as { motivo: AppleIaStatus['motivo'] | null }
        resolve(err ? { disponivel: false, motivo: 'indisponivel' } : { disponivel: !motivo, motivo })
      } catch {
        resolve({ disponivel: false, motivo: 'indisponivel' })
      }
    }),
  )
}
