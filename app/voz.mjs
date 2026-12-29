// Compila o executável de voz (daemon/native/voz.swift) com o whisper.cpp publicado por eles. Fica em app/voz, fora do git.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const WHISPER = { url: 'https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-b5907-xcframework.zip', sha: '2482ad38f3c8f25a0521d284c9ad3e5838aaa812f57c936f32624b9b7b1bc36c' }
const SILERO = { url: 'https://huggingface.co/ggml-org/whisper-vad/resolve/main/ggml-silero-v5.1.2.bin', sha: '29940d98d42b91fbd05ce489f3ecf7c72f0a42f027e4875919a28fb4c04ea2cf' }
const DIR = path.join(import.meta.dirname, 'voz')
const SRC = path.join(import.meta.dirname, '../daemon/native/voz.swift')
const FW = path.join(DIR, 'fw/build-apple/whisper.xcframework/macos-arm64_x86_64')
const run = (cmd, ...args) => execFileSync(cmd, args, { stdio: 'inherit' })

async function baixar({ url, sha }, destino) {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${url} não baixou: ${res.status}`)
  const dados = Buffer.from(await res.arrayBuffer())
  if (createHash('sha256').update(dados).digest('hex') !== sha) throw new Error(`${url} não confere`)
  fs.writeFileSync(destino, dados)
}

export async function compilarVoz() {
  const bin = path.join(DIR, 'voz')
  const lib = path.join(DIR, 'libwhisper.dylib')
  if (!fs.existsSync(FW)) {
    fs.mkdirSync(DIR, { recursive: true })
    const zip = path.join(DIR, 'fw.zip')
    await baixar(WHISPER, zip)
    run('unzip', '-q', '-o', zip, '-d', path.join(DIR, 'fw'))
    fs.rmSync(zip)
  }
  const silero = path.join(DIR, 'silero.bin')
  if (!fs.existsSync(silero)) await baixar(SILERO, silero)
  if (!fs.existsSync(bin) || fs.statSync(bin).mtimeMs < fs.statSync(SRC).mtimeMs) {
    run('lipo', path.join(FW, 'whisper.framework/Versions/A/whisper'), '-thin', 'arm64', '-output', lib)
    run('install_name_tool', '-id', '@rpath/libwhisper.dylib', lib)
    run('codesign', '--force', '--sign', '-', lib)
    run('swiftc', '-O', '-F', FW, '-framework', 'whisper', '-Xlinker', '-rpath', '-Xlinker', '@executable_path', '-o', bin, SRC)
    run('install_name_tool', '-change', '@rpath/whisper.framework/Versions/Current/whisper', '@rpath/libwhisper.dylib', bin)
    run('codesign', '--force', '--sign', '-', bin)
  }
  return [bin, lib, silero]
}

if (process.argv[1] === import.meta.filename) await compilarVoz()
