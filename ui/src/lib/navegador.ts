import { useEffect, useState } from 'react'
import type { NavEstado, NavRemotoIn, NavRemotoOut } from '@studio/shared'
import { destacada } from '@/lib/painel'

export type { NavEstado, NavTab } from '@studio/shared'

type Bridge = {
  acao: (op: string, arg?: string) => Promise<NavEstado | null>
  layout: (l: { visivel: boolean; area?: { x: number; y: number; width: number; height: number } }) => void
  onEstado: (fn: (s: NavEstado) => void) => () => void
}

// Na VPS o navegador é o Chromium do daemon: a tela recebe a imagem da aba ativa e manda mouse e teclado.
type Remoto = Bridge & {
  remoto: true
  onQuadro: (fn: (jpeg: string) => void) => () => void
  enviar: (m: NavRemotoIn) => void
  indisponivel: () => boolean
}

function remoto(): Remoto {
  let sock: WebSocket | null = null
  let ultimo: NavEstado | null = null
  let fora = false
  const estados = new Set<(s: NavEstado) => void>()
  const quadros = new Set<(jpeg: string) => void>()
  const fila: NavRemotoIn[] = []
  // Ao reconectar, a tela volta a pedir a imagem do tamanho que tinha.
  const fixos: Partial<Record<'ver' | 'tamanho', NavRemotoIn>> = {}
  const abrir = () => {
    if (sock || fora) return
    const s = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws/navegador`)
    sock = s
    s.onopen = () => [...Object.values(fixos), ...fila.splice(0)].forEach((m) => s.send(JSON.stringify(m)))
    s.onmessage = (e) => {
      const m = JSON.parse(e.data) as NavRemotoOut
      if (m.tipo === 'estado') {
        ultimo = m.estado
        estados.forEach((f) => f(m.estado))
      } else quadros.forEach((f) => f(m.jpeg))
    }
    s.onclose = (e) => {
      sock = null
      // 4409: o daemon roda dentro do app do Mac, que tem o navegador dele.
      if (e.code === 4409) fora = true
      else if (estados.size || quadros.size) setTimeout(abrir, 2000)
    }
  }
  const enviar = (m: NavRemotoIn) => {
    if (m.tipo === 'ver' || m.tipo === 'tamanho') fixos[m.tipo] = m
    abrir()
    if (sock?.readyState === WebSocket.OPEN) sock.send(JSON.stringify(m))
    else if (m.tipo !== 'ver' && m.tipo !== 'tamanho') fila.push(m)
  }
  const ouvir = <T,>(set: Set<(v: T) => void>, fn: (v: T) => void) => {
    set.add(fn)
    abrir()
    return () => {
      set.delete(fn)
      if (!estados.size && !quadros.size) sock?.close()
    }
  }
  return {
    remoto: true,
    acao: async (op, arg) => {
      if (op !== 'estado') enviar({ tipo: 'acao', op, arg })
      return ultimo
    },
    layout: () => {},
    onEstado: (fn) => ouvir(estados, fn),
    onQuadro: (fn) => ouvir(quadros, fn),
    enviar,
    indisponivel: () => fora,
  }
}

const doApp = (window as unknown as { studioApp?: { navegador?: Bridge } }).studioApp?.navegador
// O do app só existe na janela principal (a view nativa mora nela); o remoto também fica só nela.
export const navegador: Bridge | Remoto | null = destacada ? null : (doApp ?? remoto())
export const navRemoto = navegador && 'remoto' in navegador ? (navegador as Remoto) : null

export function useNavEstado() {
  const [estado, setEstado] = useState<NavEstado | null>(null)
  useEffect(() => {
    if (!navegador) return
    navegador.acao('estado').then((e) => e && setEstado(e))
    return navegador.onEstado(setEstado)
  }, [])
  return estado
}
