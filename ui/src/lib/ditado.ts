import { useEffect, useRef, useState } from 'react'
import type { VozEstado } from '@studio/shared'
import { ApiError, api } from '@/lib/api'

// O studio grava e o Whisper transcreve: no app do Mac, no próprio Mac (mesmo ligado a uma VPS); no celular e no
// navegador, na VPS. Sem o Whisper instalado onde o studio roda, vale o reconhecimento de voz do navegador.
const noApp = 'studioApp' in window
type VozLocal = { preparar: () => Promise<boolean>; transcrever: (data: string, vocabulario: string) => Promise<string> }
const local = (window as unknown as { studioApp?: { voz?: VozLocal } }).studioApp?.voz
const grava = noApp || (typeof MediaRecorder !== 'undefined' && window.isSecureContext)
let semWhisper = false
type Reconhecimento = {
  lang: string
  continuous: boolean
  interimResults: boolean
  onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void
  onend: () => void
  start: () => void
  stop: () => void
}
const w = window as unknown as { SpeechRecognition?: new () => Reconhecimento; webkitSpeechRecognition?: new () => Reconhecimento }
const Voz = w.SpeechRecognition ?? w.webkitSpeechRecognition

const TAXA = 16_000
const LIMITE = 10 * 60

async function emBase64(gravado: Blob): Promise<string> {
  const ctx = new OfflineAudioContext(1, 1, TAXA)
  const som = await ctx.decodeAudioData(await gravado.arrayBuffer())
  const canal = som.getChannelData(0)
  const pcm = Int16Array.from(canal, (v) => Math.max(-1, Math.min(1, v)) * 32767)
  return new Promise((ok, erro) => {
    const l = new FileReader()
    l.onload = () => ok((l.result as string).split(',')[1])
    l.onerror = () => erro(new Error('Não deu para ler a gravação'))
    l.readAsDataURL(new Blob([pcm]))
  })
}

type Gravacao = { gravador: MediaRecorder; som: AudioContext; analisador: AnalyserNode; fluxo: MediaStream; descartar: boolean }

export function useDitado({ folder, comecar, escrever, erro }: { folder: string; comecar: () => void; escrever: (falado: string) => void; erro: (m: string | null) => void }) {
  const [estado, setEstado] = useState<'parado' | 'preparando' | 'ouvindo' | 'escrevendo'>('parado')
  const [segundos, setSegundos] = useState(0)
  const navegador = useRef<Reconhecimento | null>(null)
  const atual = useRef<Gravacao | null>(null)
  const saiu = useRef(false)
  const desistiu = useRef(false)

  const parar = (descartar = false) => {
    navegador.current?.stop()
    desistiu.current = descartar
    const g = atual.current
    if (!g || g.gravador.state === 'inactive') return
    g.descartar = descartar
    g.gravador.stop()
  }
  useEffect(() => {
    saiu.current = false
    return () => {
      saiu.current = true
      const g = atual.current
      if (g) g.descartar = true
      if (g?.gravador.state === 'recording') g.gravador.stop()
      navegador.current?.stop()
    }
  }, [])
  useEffect(() => {
    if (estado !== 'ouvindo') return
    const inicio = Date.now()
    const t = setInterval(() => {
      const s = Math.floor((Date.now() - inicio) / 1000)
      setSegundos(s)
      if (s >= LIMITE) parar()
    }, 250)
    return () => clearInterval(t)
  }, [estado])

  const gravar = async () => {
    erro(null)
    setSegundos(0)
    desistiu.current = false
    setEstado('preparando')
    let fluxo: MediaStream | null = null
    try {
      const noMac = !!local && (await local.preparar())
      const { pronto, porcento } = noMac ? { pronto: true, porcento: 100 } : await api<VozEstado>('/voz/preparar', { method: 'POST' })
      if (!pronto) {
        erro(`Baixando o modelo de voz, só desta vez: ${porcento}%. Tente daqui a pouco.`)
        return setEstado('parado')
      }
      fluxo = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (saiu.current || desistiu.current) {
        fluxo.getTracks().forEach((t) => t.stop())
        return setEstado('parado')
      }
      const som = new AudioContext()
      const analisador = som.createAnalyser()
      analisador.fftSize = 512
      som.createMediaStreamSource(fluxo).connect(analisador)
      const gravador = new MediaRecorder(fluxo)
      const g: Gravacao = { gravador, som, analisador, fluxo, descartar: false }
      atual.current = g
      const partes: Blob[] = []
      gravador.ondataavailable = (e) => partes.push(e.data)
      gravador.onstop = async () => {
        g.fluxo.getTracks().forEach((t) => t.stop())
        void g.som.close()
        atual.current = null
        if (g.descartar) return saiu.current ? undefined : setEstado('parado')
        setEstado('escrevendo')
        try {
          const data = await emBase64(new Blob(partes, { type: gravador.mimeType }))
          const texto = noMac
            ? await local!.transcrever(data, (await api<{ texto: string }>(`/voz/vocabulario?folder=${encodeURIComponent(folder)}`)).texto)
            : (await api<{ texto: string }>('/voz/transcrever', { method: 'POST', body: { data, folder } })).texto
          if (saiu.current || desistiu.current) return
          if (texto) escrever(texto)
          else erro('Não ouvi nada. Confira o microfone escolhido no Mac.')
        } catch (e) {
          erro((e as Error).message)
        } finally {
          setEstado('parado')
        }
      }
      gravador.start()
      setEstado('ouvindo')
    } catch (e) {
      fluxo?.getTracks().forEach((t) => t.stop())
      setEstado('parado')
      // Studio sem o Whisper: daqui em diante usa o reconhecimento do navegador, se houver.
      if (e instanceof ApiError && e.status === 503 && !noApp && Voz) {
        semWhisper = true
        return ouvirNoNavegador()
      }
      const nome = (e as Error).name
      if (nome === 'NotAllowedError') erro('O studio está sem acesso ao microfone. Libere em Ajustes do Sistema, Privacidade e Segurança, Microfone.')
      else if (nome === 'NotFoundError') erro('Nenhum microfone encontrado.')
      else erro((e as Error).message)
    }
  }

  function ouvirNoNavegador() {
    const r = new Voz!()
    r.lang = 'pt-BR'
    r.continuous = true
    r.interimResults = true
    r.onresult = (e) => escrever(Array.from(e.results, (x) => x[0].transcript).join(''))
    r.onend = () => {
      navegador.current = null
      setEstado('parado')
    }
    navegador.current = r
    setEstado('ouvindo')
    r.start()
  }

  if (!grava && !Voz) return null
  return {
    estado,
    segundos,
    parar,
    // Volume de agora, de 0 a 1.
    volume() {
      const a = atual.current?.analisador
      if (!a) return 0
      const d = new Float32Array(a.fftSize)
      a.getFloatTimeDomainData(d)
      return Math.min(1, Math.sqrt(d.reduce((s, v) => s + v * v, 0) / d.length) * 7)
    },
    alternar() {
      if (estado === 'ouvindo') return parar()
      if (estado !== 'parado') return
      comecar()
      if (grava && !semWhisper) return void gravar()
      ouvirNoNavegador()
    },
  }
}
