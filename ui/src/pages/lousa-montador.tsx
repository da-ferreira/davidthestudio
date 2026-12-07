import { useEffect, useState } from 'react'
import type { WsMessage } from '@studio/shared'
import { LOUSA_EVENT, useLousaMontador } from '@/lib/lousa'

// Janela escondida do app do Mac: monta os desenhos da IA mesmo com a janela principal fechada.
export function LousaMontador() {
  // Sem sessão (ainda não entrou) o socket cai; a cada reconexão o montador relê o que ficou pendente.
  const [round, setRound] = useState(0)
  useEffect(() => {
    let retry: ReturnType<typeof setTimeout> | undefined
    const proto = location.protocol === 'https:' ? 'wss' : 'ws'
    const sock = new WebSocket(`${proto}://${location.host}/ws/notifications`)
    sock.onmessage = (msg) => {
      const m = JSON.parse(msg.data) as WsMessage
      if (m.kind === 'lousa') window.dispatchEvent(new CustomEvent(LOUSA_EVENT, { detail: m.id }))
    }
    sock.onclose = () => (retry = setTimeout(() => setRound((r) => r + 1), 5000))
    return () => {
      clearTimeout(retry)
      sock.onclose = null
      sock.close()
    }
  }, [round])
  return <Montador key={round} />
}

function Montador() {
  useLousaMontador()
  return null
}
