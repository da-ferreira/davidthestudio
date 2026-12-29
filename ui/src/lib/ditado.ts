import { useRef, useState } from 'react'

// No app, o ditado é o do próprio macOS; no navegador, o reconhecimento de voz dele, quando existe.
const nativo = (window as unknown as { studioApp?: { ditado?: () => void } }).studioApp?.ditado ?? null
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

export function useDitado(focar: () => void, escrever: (falado: string) => void) {
  const [ouvindo, setOuvindo] = useState(false)
  const atual = useRef<Reconhecimento | null>(null)
  if (!nativo && !Voz) return null
  return {
    ouvindo,
    alternar() {
      focar()
      // O clique tirou o foco da caixa; sem a espera, o macOS ainda não vê um campo de texto e recusa com um bipe.
      if (nativo) return void setTimeout(nativo, 200)
      if (atual.current) return atual.current.stop()
      const r = new Voz!()
      r.lang = 'pt-BR'
      r.continuous = true
      r.interimResults = true
      r.onresult = (e) => escrever(Array.from(e.results, (x) => x[0].transcript).join(''))
      r.onend = () => {
        atual.current = null
        setOuvindo(false)
      }
      atual.current = r
      setOuvindo(true)
      r.start()
    },
  }
}
