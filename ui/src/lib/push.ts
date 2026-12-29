import { useEffect, useState } from 'react'
import { api } from '@/lib/api'

// Avisos por Web Push: só fora do app do Mac (que avisa sozinho) e em endereço seguro (https ou localhost).
const disponivel = typeof window !== 'undefined' && !navigator.userAgent.includes('Electron') && window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window
// No iPhone, o Safari só libera o push para o studio instalado na tela de início.
export const precisaInstalar = /iPhone|iPad/.test(navigator.userAgent) && !('PushManager' in window)

export function registrarServiceWorker() {
  if (!disponivel) return
  navigator.serviceWorker.register('/sw.js').catch(() => {})
  // Clique numa notificação com o studio aberto: abre o aviso aqui, como o clique do app do Mac.
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (e.data?.studioAviso) window.dispatchEvent(new CustomEvent('studio-notification', { detail: e.data.studioAviso }))
  })
}

const chave = (base64: string) => {
  const b = atob(base64.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (base64.length % 4)) % 4))
  return Uint8Array.from(b, (c) => c.charCodeAt(0))
}

const aparelho = () => {
  const ua = navigator.userAgent
  return /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : 'Navegador'
}

export function usePush() {
  const [estado, setEstado] = useState<'indisponivel' | 'carregando' | 'desligado' | 'ligado' | 'bloqueado'>(disponivel ? 'carregando' : 'indisponivel')

  useEffect(() => {
    if (!disponivel) return
    navigator.serviceWorker.ready.then(async (reg) => {
      const sub = await reg.pushManager.getSubscription()
      if (Notification.permission === 'denied') return setEstado('bloqueado')
      if (!sub) return setEstado('desligado')
      const { inscrito } = await api<{ inscrito: boolean }>(`/push/inscrito?endpoint=${encodeURIComponent(sub.endpoint)}`)
      setEstado(inscrito ? 'ligado' : 'desligado')
    })
  }, [])

  const ligar = async () => {
    if ((await Notification.requestPermission()) !== 'granted') return setEstado('bloqueado')
    const reg = await navigator.serviceWorker.ready
    const { chave: publica } = await api<{ chave: string }>('/push/chave')
    const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: chave(publica) }))
    await api('/push/inscrever', { method: 'POST', body: { inscricao: sub.toJSON(), aparelho: aparelho() } })
    setEstado('ligado')
  }

  const desligar = async () => {
    const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription()
    if (sub) {
      await api('/push/sair', { method: 'POST', body: { endpoint: sub.endpoint } })
      await sub.unsubscribe()
    }
    setEstado('desligado')
  }

  return { estado, ligar, desligar }
}
