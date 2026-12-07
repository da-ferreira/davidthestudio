import { useEffect } from 'react'
import type { Lousa, LousaScene } from '@studio/shared'
import { api, ApiError } from '@/lib/api'

// Fontes e arquivos do Excalidraw saem do próprio studio (o vite copia para /excalidraw), sem CDN.
;(window as unknown as { EXCALIDRAW_ASSET_PATH: string }).EXCALIDRAW_ASSET_PATH = `${location.origin}/excalidraw/`

export const LOUSA_EVENT = 'studio-lousa'

type El = {
  id: string
  type: string
  x: number
  y: number
  width: number
  height: number
  version: number
  versionNonce: number
  isDeleted?: boolean
  containerId?: string | null
  points?: [number, number][]
  startBinding?: { elementId: string } | null
  endBinding?: { elementId: string } | null
}

const GAP = 8

// Ponto na borda da forma, na direção do centro da outra.
function edge(b: El, toward: { x: number; y: number }) {
  const cx = b.x + b.width / 2
  const cy = b.y + b.height / 2
  const dx = toward.x - cx
  const dy = toward.y - cy
  const len = Math.hypot(dx, dy)
  if (!len) return { x: cx, y: cy }
  const s = 1 / Math.max(Math.abs(dx) / (b.width / 2 || 1), Math.abs(dy) / (b.height / 2 || 1))
  return { x: cx + dx * s + (dx / len) * GAP, y: cy + dy * s + (dy / len) * GAP }
}

// O conversor liga a seta às formas mas mantém a posição chutada pela IA; aqui ela vai de borda a borda.
function route(a: El, byId: Map<string, El>): El {
  const from = a.startBinding && byId.get(a.startBinding.elementId)
  const to = a.endBinding && byId.get(a.endBinding.elementId)
  if (!from || !to || (a.points?.length ?? 0) > 2) return a
  const p = edge(from, { x: to.x + to.width / 2, y: to.y + to.height / 2 })
  const q = edge(to, { x: from.x + from.width / 2, y: from.y + from.height / 2 })
  return { ...a, x: p.x, y: p.y, points: [[0, 0], [q.x - p.x, q.y - p.y]], width: Math.abs(q.x - p.x), height: Math.abs(q.y - p.y) }
}

const kill = (e: El): El => (e.isDeleted ? e : { ...e, isDeleted: true, version: e.version + 1, versionNonce: Math.floor(Math.random() * 2 ** 31) })

export async function thumbnailOf(scene: LousaScene): Promise<string | null> {
  const { exportToBlob } = await import('@excalidraw/excalidraw')
  const elements = (scene.elements as El[]).filter((e) => !e.isDeleted)
  if (!elements.length) return null
  const blob = await exportToBlob({
    elements: elements as never,
    appState: { exportBackground: true, viewBackgroundColor: '#ffffff' },
    files: (scene.files ?? {}) as never,
    mimeType: 'image/png',
    maxWidthOrHeight: 480,
  })
  return new Promise((resolve) => {
    const r = new FileReader()
    r.onload = () => resolve(r.result as string)
    r.readAsDataURL(blob)
  })
}

// Converte o que a IA mandou (esqueleto e Mermaid) em elementos de verdade e grava na lousa.
async function apply(id: string) {
  const l = await api<Lousa>(`/lousas/${id}`)
  if (!l.ops.length) return
  const { convertToExcalidrawElements } = await import('@excalidraw/excalidraw')
  let els = [...((l.scene?.elements ?? []) as El[])]
  const files: Record<string, unknown> = { ...(l.scene?.files ?? {}) }
  for (const op of l.ops) {
    if (op.modo === 'substituir') els = els.map(kill)
    if (op.remover?.length) {
      const ids = new Set(op.remover)
      els = els.map((e) => (ids.has(e.id) || (e.containerId && ids.has(e.containerId)) ? kill(e) : e))
    }
    const skeleton = [...(op.elementos ?? [])] as { x?: number }[]
    if (op.mermaid) {
      const { parseMermaidToExcalidraw } = await import('@excalidraw/mermaid-to-excalidraw')
      const m = await parseMermaidToExcalidraw(op.mermaid)
      const alive = els.filter((e) => !e.isDeleted)
      // Ao acrescentar, o diagrama vai à direita do que já existe, não por cima.
      const dx = alive.length ? Math.max(...alive.map((e) => e.x + e.width)) + 120 : 0
      skeleton.push(...m.elements.map((e) => ({ ...e, x: (e.x ?? 0) + dx })))
      Object.assign(files, m.files ?? {})
    }
    const fresh = convertToExcalidrawElements(skeleton as never, { regenerateIds: false }) as unknown as El[]
    const freshIds = new Set(fresh.map((e) => e.id))
    const index = new Map(els.map((e, i) => [e.id, i]))
    for (const n of fresh) {
      const i = index.get(n.id)
      if (i === undefined) els.push(n)
      // Mesmo id substitui: a versão precisa passar a antiga para vencer na mesclagem.
      else els[i] = { ...n, version: els[i].version + n.version }
    }
    els = els.map((e) => (e.containerId && freshIds.has(e.containerId) && !freshIds.has(e.id) ? kill(e) : e))
    const byId = new Map(els.filter((e) => !e.isDeleted).map((e) => [e.id, e]))
    els = els.map((e) => (e.type === 'arrow' && freshIds.has(e.id) ? route(e, byId) : e))
  }
  const scene: LousaScene = { elements: els, appState: l.scene?.appState, files }
  try {
    await api(`/lousas/${id}/aplicar`, { method: 'POST', body: { scene, thumbnail: await thumbnailOf(scene), applied: l.ops.at(-1)!.id } })
  } catch (err) {
    // 409: outro montador chegou antes.
    if (!(err instanceof ApiError && err.status === 409)) throw err
  }
}

// Uma lousa por vez, e cada uma no máximo uma vez na fila.
const queued = new Set<string>()
let chain = Promise.resolve()
function enqueue(id: string) {
  if (queued.has(id)) return
  queued.add(id)
  chain = chain.then(() => {
    queued.delete(id)
    return apply(id).catch((err) => console.error(`Lousa ${id}: não montou o desenho da IA`, err))
  })
}

// Escuta os avisos de lousa (evento da janela) e monta o que estiver pendente.
export function useLousaMontador() {
  useEffect(() => {
    api<string[]>('/lousas/pendentes')
      .then((ids) => ids.forEach(enqueue))
      .catch(() => {})
    const on = (e: Event) => enqueue((e as CustomEvent<string>).detail)
    window.addEventListener(LOUSA_EVENT, on)
    return () => window.removeEventListener(LOUSA_EVENT, on)
  }, [])
}
