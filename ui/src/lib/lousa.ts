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

// Fonte padrão da Lousa: Nunito (6), a "Normal" do Excalidraw, quando a IA não escolhe outra.
export const DEFAULT_FONT = 6
type Skel = { type?: string; fontFamily?: number; label?: { fontFamily?: number } }
function withFont<S extends Skel>(e: S): S {
  if (e.type === 'text' && e.fontFamily === undefined) return { ...e, fontFamily: DEFAULT_FONT }
  if (e.label && e.label.fontFamily === undefined) return { ...e, label: { ...e.label, fontFamily: DEFAULT_FONT } }
  return e
}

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

const FAMILY: Record<number, string> = { 1: 'Virgil', 2: 'Helvetica', 3: 'Cascadia', 5: 'Excalifont', 6: 'Nunito', 7: 'Lilita One', 8: 'Comic Shanns', 9: 'Liberation Sans' }

type Measurable = {
  id: string
  type: string
  x: number
  y: number
  width: number
  height: number
  version: number
  isDeleted?: boolean
  text?: string
  originalText?: string
  fontSize?: number
  fontFamily?: number
  lineHeight?: number
  textAlign?: string
  verticalAlign?: string
  containerId?: string | null
  autoResize?: boolean
}

// Folga do Excalidraw entre o texto e a borda da caixa.
const PADDING = 5
const fontOf = (e: { fontSize?: number; fontFamily?: number }) => `${e.fontSize ?? 20}px "${FAMILY[e.fontFamily ?? DEFAULT_FONT] ?? 'Nunito'}", Xiaolai, "Segoe UI Emoji"`

// A exportação registra as fontes do Excalidraw no documento; o fonts.load espera cada uma carregar.
async function carregarFontes(els: { type?: string; text?: string; fontSize?: number; fontFamily?: number }[]) {
  const texts = els.filter((e) => e.type === 'text' && e.text)
  if (!texts.length) return
  const { exportToCanvas } = await import('@excalidraw/excalidraw')
  await exportToCanvas({ elements: texts as never, appState: {}, files: {} }).catch(() => {})
  await Promise.all(texts.map((e) => document.fonts.load(fontOf(e), e.text).catch(() => [])))
}

// Quebra por palavras na largura dada, como o Excalidraw faz dentro das caixas.
function quebrar(ctx: CanvasRenderingContext2D, texto: string, max: number) {
  const linhas: string[] = []
  for (const par of texto.split('\n')) {
    let linha = ''
    for (const palavra of par.split(' ')) {
      const tentativa = linha ? `${linha} ${palavra}` : palavra
      if (linha && ctx.measureText(tentativa).width > max) {
        linhas.push(linha)
        linha = palavra
      } else linha = tentativa
    }
    linhas.push(linha)
  }
  return linhas
}

// O Excalidraw mede o texto num canvas só, e o navegador fica com a fonte resolvida na primeira medição:
// se ela veio antes das fontes carregarem, o texto sai cortado (solto ou dentro da caixa). Aqui mede de novo num canvas novo,
// quebra o texto das caixas na largura certa e aumenta a caixa quando as linhas não cabem.
export async function fitTexts<T extends Measurable>(els: T[]): Promise<T[]> {
  const texts = els.filter((e) => e.type === 'text' && !e.isDeleted && e.text)
  if (!texts.length) return els
  await carregarFontes(texts)
  const byId = new Map(els.map((e) => [e.id, e]))
  const ctx = document.createElement('canvas').getContext('2d')!
  const fix = new Map<string, T>()
  for (const e of texts) {
    ctx.font = fontOf(e)
    const box = e.containerId ? byId.get(e.containerId) : undefined
    // Rótulo de seta tem regra própria de largura: fica como o Excalidraw montou.
    if (box?.type === 'arrow') continue
    if (box && !box.isDeleted) {
      const util = box.type === 'diamond' ? Math.round(box.width / 2) : box.type === 'ellipse' ? Math.round((box.width / 2) * Math.SQRT2) : box.width
      const linhas = quebrar(ctx, e.originalText ?? e.text!, util - PADDING * 2)
      const text = linhas.join('\n')
      const width = Math.max(...linhas.map((l) => ctx.measureText(l).width))
      const height = linhas.length * (e.fontSize ?? 20) * (e.lineHeight ?? 1.25)
      if (text === e.text && Math.abs(width - e.width) < 0.5 && Math.abs(height - e.height) < 0.5) continue
      let caixa = fix.get(box.id) ?? box
      if (caixa.type === 'rectangle' && height + PADDING * 2 > caixa.height) {
        const h = height + PADDING * 2
        caixa = { ...caixa, y: caixa.y - (h - caixa.height) / 2, height: h, version: caixa.version + 1 }
        fix.set(caixa.id, caixa)
      }
      const x = e.textAlign === 'left' ? caixa.x + PADDING : e.textAlign === 'right' ? caixa.x + caixa.width - PADDING - width : caixa.x + (caixa.width - width) / 2
      const y = e.verticalAlign === 'top' ? caixa.y + PADDING : e.verticalAlign === 'bottom' ? caixa.y + caixa.height - PADDING - height : caixa.y + (caixa.height - height) / 2
      fix.set(e.id, { ...e, text, width, height, x, y, version: e.version + 1 })
      continue
    }
    if (e.containerId || e.autoResize === false) continue
    const width = Math.max(...e.text!.split('\n').map((l) => ctx.measureText(l).width))
    if (Math.abs(width - e.width) < 0.5) continue
    const shift = e.textAlign === 'center' ? (e.width - width) / 2 : e.textAlign === 'right' ? e.width - width : 0
    fix.set(e.id, { ...e, width, x: e.x + shift, version: e.version + 1 })
  }
  return fix.size ? els.map((e) => fix.get(e.id) ?? e) : els
}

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
    const skeleton = [...(op.elementos ?? [])] as (Skel & { x?: number })[]
    if (op.mermaid) {
      const { parseMermaidToExcalidraw } = await import('@excalidraw/mermaid-to-excalidraw')
      const m = await parseMermaidToExcalidraw(op.mermaid)
      const alive = els.filter((e) => !e.isDeleted)
      // Ao acrescentar, o diagrama vai à direita do que já existe, não por cima.
      const dx = alive.length ? Math.max(...alive.map((e) => e.x + e.width)) + 120 : 0
      skeleton.push(...m.elements.map((e) => ({ ...e, x: (e.x ?? 0) + dx })))
      Object.assign(files, m.files ?? {})
    }
    // Fontes carregadas antes de converter: a primeira medição (e a quebra das linhas) já sai na fonte certa.
    const comFonte = skeleton.map(withFont) as (Skel & { text?: string; fontSize?: number; label?: { text?: string; fontSize?: number; fontFamily?: number } })[]
    await carregarFontes(comFonte.flatMap((e) => (e.label?.text ? [{ type: 'text', ...e.label }] : e.type === 'text' ? [e] : [])))
    const fresh = convertToExcalidrawElements(comFonte as never, { regenerateIds: false }) as unknown as El[]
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
  els = await fitTexts(els)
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
