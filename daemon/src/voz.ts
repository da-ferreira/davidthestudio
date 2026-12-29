import { type ChildProcess, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { createInterface } from 'node:readline'
import type { VozEstado } from '@studio/shared'
import { DATA_DIR } from './db.ts'
import { HttpError } from './http-error.ts'

const MODELO = path.join(DATA_DIR, 'voz', 'ggml-large-v3-turbo-q5_0.bin')
const URL_MODELO = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin'
const SHA = '394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2'
const BYTES = 574_041_195
// O modelo ocupa uns 800 MB de memória: sem uso, sai.
const OCIOSO = 10 * 60_000

const BIN = [path.join(import.meta.dirname, 'voz'), path.join(import.meta.dirname, '../../app/voz/voz')].find((p) => fs.existsSync(p) && fs.statSync(p).isFile())

let baixados: number | null = null
let falha: string | null = null

async function baixar() {
  baixados = 0
  falha = null
  const parte = `${MODELO}.parte`
  try {
    fs.mkdirSync(path.dirname(MODELO), { recursive: true })
    const res = await fetch(URL_MODELO)
    if (!res.ok || !res.body) throw new Error(`erro ${res.status}`)
    const hash = createHash('sha256')
    const arq = await fs.promises.open(parte, 'w')
    try {
      for await (const pedaco of res.body) {
        hash.update(pedaco)
        await arq.writeFile(pedaco)
        baixados += pedaco.length
      }
    } finally {
      await arq.close()
    }
    if (hash.digest('hex') !== SHA) throw new Error('arquivo incompleto')
    fs.renameSync(parte, MODELO)
  } catch (e) {
    fs.rmSync(parte, { force: true })
    falha = `O modelo de voz não baixou (${(e as Error).message})`
  } finally {
    baixados = null
  }
}

let processo: ChildProcess | null = null
let descanso: NodeJS.Timeout | undefined
const espera: { ok: (t: string) => void; erro: (e: Error) => void }[] = []

function abrir(): ChildProcess {
  clearTimeout(descanso)
  descanso = setTimeout(() => processo?.stdin?.end(), OCIOSO)
  if (processo) return processo
  const p = spawn(BIN!, [MODELO], { stdio: ['pipe', 'pipe', 'ignore'] })
  processo = p
  createInterface({ input: p.stdout! }).on('line', (l) => {
    const r = JSON.parse(l) as { texto?: string; erro?: string }
    const quem = espera.shift()
    if (r.erro) quem?.erro(new HttpError(500, r.erro))
    else quem?.ok(r.texto ?? '')
  })
  const caiu = () => {
    if (processo !== p) return
    processo = null
    for (const q of espera.splice(0)) q.erro(new HttpError(500, 'A transcrição parou no meio. Tente de novo.'))
  }
  p.on('error', caiu)
  p.on('exit', caiu)
  p.stdin!.on('error', () => {})
  return p
}

// Chamado quando a gravação começa: o modelo carrega enquanto a pessoa fala.
export function preparar(): VozEstado {
  if (!BIN) throw new HttpError(503, 'A voz só funciona no app do Mac')
  if (fs.existsSync(MODELO)) {
    abrir()
    return { pronto: true, porcento: 100 }
  }
  if (falha) {
    const f = falha
    falha = null
    throw new HttpError(502, f)
  }
  if (baixados === null) void baixar()
  return { pronto: false, porcento: Math.floor(((baixados ?? 0) / BYTES) * 100) }
}

const bloco = (b: Buffer) => {
  const t = Buffer.alloc(4)
  t.writeUInt32LE(b.length)
  return Buffer.concat([t, b])
}

export async function transcrever(data: string, nomes: string[]): Promise<{ texto: string }> {
  if (!preparar().pronto) throw new HttpError(409, 'O modelo de voz ainda está baixando')
  const audio = Buffer.from(data ?? '', 'base64')
  if (!audio.length || audio.length % 2) throw new HttpError(400, 'Áudio inválido')
  // O Whisper escreve do jeito que lê aqui: por isso os termos do dia a dia e os nomes do projeto.
  const vocabulario = `Conversa sobre programação no studio: commit, push, pull request, branch, develop, merge, deploy, migration, layout, print, chat, Figma, Claude, CLAUDE.md, builder, VM da Hostinger, ${nomes.join(', ')}.`
  const texto = await new Promise<string>((ok, erro) => {
    const p = abrir()
    espera.push({ ok, erro })
    p.stdin!.write(Buffer.concat([bloco(Buffer.from(vocabulario)), bloco(audio)]))
  })
  return { texto }
}
