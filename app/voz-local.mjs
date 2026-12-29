// Microfone do app do Mac ligado a uma VPS: transcreve aqui, com o mesmo executável e o mesmo modelo
// que o daemon do Mac usa (daemon/src/voz.ts); sem o modelo baixado, a tela manda o áudio para a VPS.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { createInterface } from 'node:readline'

const OCIOSO = 5 * 60_000

export function vozLocal({ bin, modelo }) {
  let processo = null
  let descanso
  const espera = []

  const pronto = () => fs.existsSync(bin) && fs.existsSync(modelo)

  function abrir() {
    clearTimeout(descanso)
    descanso = setTimeout(() => processo?.stdin.end(), OCIOSO)
    if (processo) return processo
    const p = spawn(bin, [modelo], { stdio: ['pipe', 'pipe', 'ignore'] })
    processo = p
    createInterface({ input: p.stdout }).on('line', (l) => {
      const r = JSON.parse(l)
      const quem = espera.shift()
      if (r.erro) quem?.erro(new Error(r.erro))
      else quem?.ok(r.texto ?? '')
    })
    const caiu = () => {
      if (processo !== p) return
      processo = null
      for (const q of espera.splice(0)) q.erro(new Error('A transcrição parou no meio. Tente de novo.'))
    }
    p.on('error', caiu)
    p.on('exit', caiu)
    p.stdin.on('error', () => {})
    return p
  }

  const bloco = (b) => {
    const t = Buffer.alloc(4)
    t.writeUInt32LE(b.length)
    return Buffer.concat([t, b])
  }

  return {
    // Chamado quando a gravação começa: o modelo carrega enquanto a pessoa fala.
    preparar() {
      if (!pronto()) return false
      abrir()
      return true
    },
    transcrever(data, vocabulario) {
      const audio = Buffer.from(data ?? '', 'base64')
      return new Promise((ok, erro) => {
        const p = abrir()
        espera.push({ ok, erro })
        p.stdin.write(Buffer.concat([bloco(Buffer.from(String(vocabulario ?? ''))), bloco(audio)]))
      })
    },
  }
}

export const caminhosVoz = (here, dados) => ({ bin: path.join(here, 'daemon', 'voz'), modelo: path.join(dados, 'voz', 'ggml-large-v3-q5_0.bin') })
