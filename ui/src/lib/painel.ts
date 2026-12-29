import { contarUso } from '@/lib/uso'

// Uma tela do studio pode abrir ao lado de outra (um iframe dentro da janela) ou numa janela própria do app.
// Nos dois casos ela roda sem o menu; o lado conversa com a janela de cima por postMessage.
const JANELA = 'studio.janela'
const url = new URL(location.href)
if (url.searchParams.has('janela')) {
  sessionStorage.setItem(JANELA, '1')
  url.searchParams.delete('janela')
  history.replaceState(history.state, '', url.pathname + url.search + url.hash)
}

// A moldura de celular do teste (iframe "celular") mostra a tela inteira, não um lado.
export const noLado = window.self !== window.top && window.name !== 'celular'
export const naJanela = !noLado && sessionStorage.getItem(JANELA) === '1'
export const destacada = noLado || naJanela

type Ponte = { abrir: (path: string) => void; fixar: (sim: boolean) => void }
// Só existe no app do Mac (app/preload.cjs).
export const ponteJanela = (window as unknown as { studioApp?: { janela?: Ponte } }).studioApp?.janela ?? null

export function abrirJanela(path: string) {
  contarUso('acao', 'Abrir em janela')
  const comFlag = path + (path.includes('?') ? '&' : '?') + 'janela=1'
  if (ponteJanela) ponteJanela.abrir(comFlag)
  else window.open(comFlag, '_blank', 'popup,width=1000,height=760')
}

export const ABRIR_AO_LADO = 'studio-abrir-ao-lado'

export function abrirAoLado(path: string) {
  contarUso('acao', 'Abrir ao lado')
  if (noLado) return window.parent.postMessage({ studioLado: 'abrir', path }, location.origin)
  window.dispatchEvent(new CustomEvent(ABRIR_AO_LADO, { detail: path }))
}

export type MsgLado = { studioLado: 'caminho' | 'fechar' | 'trocar' | 'janela' | 'abrir'; path?: string }

export function avisarJanelaDeCima(studioLado: MsgLado['studioLado'], path?: string) {
  window.parent.postMessage({ studioLado, path } satisfies MsgLado, location.origin)
}

// ⌘ clique abre ao lado; ⌥⌘ clique, numa janela. Devolve true quando tratou o clique.
export function cliqueEspecial(e: React.MouseEvent, path: string) {
  if (!e.metaKey) return false
  e.preventDefault()
  e.stopPropagation()
  if (e.altKey) abrirJanela(path)
  else abrirAoLado(path)
  return true
}
