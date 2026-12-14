import { useEffect, useState } from 'react'
import { destacada } from '@/lib/painel'

export type NavTab = { id: string; title: string; url: string; loading: boolean }
export type NavEstado = { tabs: NavTab[]; ativa: string | null; voltar: boolean; avancar: boolean; agente: boolean; log: string[]; erros: number }

type Bridge = {
  acao: (op: string, arg?: string) => Promise<NavEstado>
  layout: (l: { visivel: boolean; area?: { x: number; y: number; width: number; height: number } }) => void
  onEstado: (fn: (s: NavEstado) => void) => () => void
  onRevelar: (fn: () => void) => () => void
}

// Só existe no app do Mac (app/preload.cjs), e só na janela principal: a view nativa mora nela.
export const navegador = destacada ? null : (window as unknown as { studioApp?: { navegador: Bridge } }).studioApp?.navegador ?? null

export const NAV_REVELAR = 'studio-nav-revelar'

export function useNavEstado() {
  const [estado, setEstado] = useState<NavEstado | null>(null)
  useEffect(() => {
    if (!navegador) return
    navegador.acao('estado').then(setEstado)
    return navegador.onEstado(setEstado)
  }, [])
  return estado
}
