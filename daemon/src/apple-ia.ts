import { execFile, execFileSync } from 'node:child_process'
import { query } from '@anthropic-ai/claude-agent-sdk'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AppleIaStatus, EmailTriagem } from '@studio/shared'
import { HttpError } from './http-error.ts'

// O modelo aceita uns 4 mil tokens somando instruções, entrada e resposta.
export const LIMITE = 3000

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

// Fora do Mac (na VPS) as mesmas tarefas vão ao Claude Haiku: sem ferramentas, uma resposta só.
// Gasta um pouco do limite da assinatura, por isso fica só onde a IA da Apple não existe.
export const viaHaiku = process.platform !== 'darwin'

async function haiku(instrucoes: string, prompt: string): Promise<string | null> {
  try {
    const q = query({ prompt, options: { model: 'haiku', systemPrompt: instrucoes, tools: [], maxTurns: 1, persistSession: false, settingSources: [], cwd: os.tmpdir() } })
    for await (const m of q) if (m.type === 'result') return m.subtype === 'success' ? m.result.trim() || null : null
  } catch {
    // Sem login do Claude ou fora do ar: segue sem, como faria sem a IA da Apple.
  }
  return null
}

const TRIAGEM = `Você faz a triagem da caixa de entrada de um desenvolvedor brasileiro. Responda só com um JSON {"categoria": ..., "resumo": ...}.
categoria: "importante" (alguém escrevendo diretamente, pedido, prazo, problema ou resposta esperada), "convite" (convite de reunião ou evento), "newsletter" (newsletter, promoção, marketing, aviso automático ou notificação de sistema) ou "outro".
resumo: uma frase curta em português do Brasil dizendo o que o e-mail quer, sem repetir o remetente.`

// null quando o modelo não está disponível (Apple Intelligence desligado, Mac sem suporte) ou falhou.
function run(modo: string, entrada: string, timeout = 30_000): Promise<string | null> {
  const b = helper()
  if (!b) return Promise.resolve(null)
  return new Promise((resolve) => {
    const child = execFile(b, [modo], { timeout }, (err, stdout) => resolve(err ? null : stdout.trim()))
    child.stdin?.end(entrada)
  })
}

export async function triarEmail(texto: string): Promise<EmailTriagem | null> {
  const out = viaHaiku ? (await haiku(TRIAGEM, texto.slice(0, LIMITE)))?.match(/\{[\s\S]*\}/)?.[0] : await run('triagem', texto.slice(0, LIMITE))
  try {
    return out ? (JSON.parse(out) as EmailTriagem) : null
  } catch {
    return null
  }
}

export async function gerar(instrucoes: string, prompt: string): Promise<string | null> {
  if (viaHaiku) return haiku(instrucoes, prompt.slice(0, LIMITE))
  return (await run('texto', JSON.stringify({ instrucoes, prompt: prompt.slice(0, LIMITE) }))) || null
}

// Para as ações da tela: erro legível em vez de null.
export async function gerarOuFalhar(instrucoes: string, prompt: string) {
  if (prompt.length > LIMITE) throw new HttpError(400, 'Texto grande demais para a IA da Apple')
  const out = await gerar(instrucoes, prompt)
  if (!out) throw new HttpError(503, viaHaiku ? 'O Claude Haiku não respondeu (veja o login do Claude em Conexões)' : 'A IA da Apple não respondeu (veja o estado dela em Conexões)')
  return out
}

export async function appleIaStatus(): Promise<AppleIaStatus> {
  if (viaHaiku) return { disponivel: true, motivo: null, motor: 'haiku' }
  if (!helper()) return { disponivel: false, motivo: 'indisponivel', motor: 'apple' }
  const out = await run('status', '', 10_000)
  try {
    const { motivo } = JSON.parse(out ?? '') as { motivo: AppleIaStatus['motivo'] }
    return { disponivel: !motivo, motivo, motor: 'apple' }
  } catch {
    return { disponivel: false, motivo: 'indisponivel', motor: 'apple' }
  }
}

// Uma frase sobre o que mudou numa demanda (comentário, campos alterados), para o aviso.
export const resumirAviso = (contexto: string) =>
  gerar('Resuma em uma frase curta, em português do Brasil, o que este comentário ou alteração de uma tarefa diz ou pede. Responda só com a frase.', contexto)

export const revisar = (texto: string) =>
  gerarOuFalhar(
    'Você revisa textos em português do Brasil: corrige ortografia, gramática e pontuação e deixa mais claro, mantendo o tom, o sentido, os nomes e a formatação (parágrafos, listas, markdown). Responda só com o texto revisado, sem comentários.',
    texto,
  )
