import { useEffect, useSyncExternalStore } from 'react'
import {
  Anchor,
  Atom,
  Bird,
  Bot,
  Box,
  Brain,
  Briefcase,
  Cat,
  Cherry,
  Cloud,
  Coffee,
  Compass,
  Cpu,
  Crown,
  Database,
  Dog,
  Feather,
  Fish,
  Flame,
  Gem,
  Ghost,
  Globe,
  Headphones,
  Heart,
  Leaf,
  Lightbulb,
  Mic,
  Moon,
  Mountain,
  Music,
  Palette,
  Phone,
  Pizza,
  Plane,
  Puzzle,
  Rabbit,
  Radio,
  Rocket,
  Sailboat,
  Shield,
  Smile,
  Snowflake,
  Star,
  Sun,
  Target,
  TreePine,
  Trophy,
  Turtle,
  Wand2,
  Zap,
  type LucideIcon,
} from 'lucide-react'
import type { TerminalList } from '@studio/shared'
import { api } from '@/lib/api'

// Lista de projetos e terminais da Oficina, lida por um só timer e dividida entre o menu e a tela.
let data: TerminalList | null = null
let error: string | null = null
let timer: ReturnType<typeof setInterval> | undefined
const subs = new Set<() => void>()
const emit = () => subs.forEach((fn) => fn())

export function recarregarTerminais() {
  return api<TerminalList>('/terminais').then(
    (d) => {
      data = d
      error = null
      emit()
    },
    (e: Error) => {
      error = e.message
      emit()
    },
  )
}

function subscribe(fn: () => void) {
  subs.add(fn)
  if (subs.size === 1) {
    recarregarTerminais()
    timer = setInterval(recarregarTerminais, 5000)
  }
  return () => {
    subs.delete(fn)
    if (!subs.size) clearInterval(timer)
  }
}

export function useTerminais() {
  const d = useSyncExternalStore(subscribe, () => data)
  const e = useSyncExternalStore(subscribe, () => error)
  return { data: d, error: e }
}

// Projetos tirados da lista e o visual escolhido, guardados neste aparelho.
const HIDDEN = 'studio.terminais.removidos'
const VISUAL = 'studio.oficina.visual'
export type Visual = { icone?: string; cor?: number }

const ler = <T,>(key: string, vazio: T): T => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? '') as T
  } catch {
    return vazio
  }
}
let hidden = ler<string[]>(HIDDEN, [])
let visual = ler<Record<string, Visual>>(VISUAL, {})
const local = new Set<() => void>()
const subLocal = (fn: () => void) => {
  local.add(fn)
  return () => local.delete(fn)
}
const mudou = () => local.forEach((fn) => fn())

export const useOcultos = () => useSyncExternalStore(subLocal, () => hidden)
export const useVisual = () => useSyncExternalStore(subLocal, () => visual)

export function ocultar(folder: string, sim: boolean) {
  if (sim === hidden.includes(folder)) return
  hidden = sim ? [...hidden, folder] : hidden.filter((f) => f !== folder)
  localStorage.setItem(HIDDEN, JSON.stringify(hidden))
  mudou()
}

export function salvarVisual(folder: string, v: Visual | null) {
  const next = { ...visual }
  if (v) next[folder] = v
  else delete next[folder]
  visual = next
  localStorage.setItem(VISUAL, JSON.stringify(visual))
  mudou()
}

export const ICONES: Record<string, LucideIcon> = {
  Rocket,
  Bot,
  Zap,
  Flame,
  Leaf,
  Coffee,
  Gem,
  Ghost,
  Cat,
  Dog,
  Bird,
  Fish,
  Mountain,
  Star,
  Heart,
  Music,
  Palette,
  Puzzle,
  Shield,
  Sun,
  Moon,
  Cloud,
  Compass,
  Anchor,
  Atom,
  Brain,
  Briefcase,
  Cpu,
  Database,
  Globe,
  Headphones,
  Lightbulb,
  Mic,
  Phone,
  Radio,
  Smile,
  Snowflake,
  Target,
  TreePine,
  Trophy,
  Wand: Wand2,
  Box,
  Feather,
  Cherry,
  Pizza,
  Plane,
  Sailboat,
  Rabbit,
  Turtle,
  Crown,
}

// A ordem é a das cores já sorteadas e guardadas pelo índice.
const CORES = [
  { dot: 'bg-violet-500', text: 'text-violet-600 dark:text-violet-400', balao: 'bg-violet-500/10 dark:bg-violet-500/20' },
  { dot: 'bg-sky-500', text: 'text-sky-600 dark:text-sky-400', balao: 'bg-sky-500/10 dark:bg-sky-500/20' },
  { dot: 'bg-amber-500', text: 'text-amber-600 dark:text-amber-400', balao: 'bg-amber-500/10 dark:bg-amber-500/20' },
  { dot: 'bg-emerald-500', text: 'text-emerald-600 dark:text-emerald-400', balao: 'bg-emerald-500/10 dark:bg-emerald-500/20' },
  { dot: 'bg-rose-500', text: 'text-rose-600 dark:text-rose-400', balao: 'bg-rose-500/10 dark:bg-rose-500/20' },
  { dot: 'bg-indigo-500', text: 'text-indigo-600 dark:text-indigo-400', balao: 'bg-indigo-500/10 dark:bg-indigo-500/20' },
  { dot: 'bg-teal-500', text: 'text-teal-600 dark:text-teal-400', balao: 'bg-teal-500/10 dark:bg-teal-500/20' },
  { dot: 'bg-orange-500', text: 'text-orange-600 dark:text-orange-400', balao: 'bg-orange-500/10 dark:bg-orange-500/20' },
]

// Sem escolha, a cor sai da pasta: o mesmo projeto tem sempre a mesma cor.
export function aparencia(folder: string) {
  const v = visual[folder]
  const i = v?.cor ?? [...folder].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7)
  return { cor: CORES[i % CORES.length], Icone: v?.icone ? ICONES[v.icone] : undefined, escolhido: !!v }
}

export function sortear(folder: string, o: 'icone' | 'cor') {
  const cur = visual[folder] ?? {}
  const outro = <T,>(lista: T[], atual: T | undefined) => {
    const opcoes = lista.filter((x) => x !== atual)
    return opcoes[Math.floor(Math.random() * opcoes.length)]
  }
  salvarVisual(folder, o === 'icone' ? { ...cur, icone: outro(Object.keys(ICONES), cur.icone) } : { ...cur, cor: outro([...CORES.keys()], cur.cor) })
}

// Projetos visíveis: os removidos voltam se tiverem terminal aberto.
export function useProjetos(pedido?: string | null) {
  const { data } = useTerminais()
  const ocultos = useOcultos()
  useVisual()
  const rodando = (folder: string) => data?.terminals.filter((t) => t.folder === folder && t.running).length ?? 0
  const todos = data?.projects ?? []
  const projetos = todos.filter((p) => !ocultos.includes(p.folder) || p.folder === pedido || rodando(p.folder) > 0)
  useEffect(() => {
    if (pedido) ocultar(pedido, false)
  }, [pedido])
  return { data, todos, projetos, rodando, esperando: (folder: string) => !!data?.terminals.some((t) => t.folder === folder && t.atencao) }
}

// Projeto que a Oficina está mostrando agora; o menu destaca ele.
let atual: string | null = null
export function setProjetoAtual(folder: string | null) {
  if (folder === atual) return
  atual = folder
  mudou()
}
export const useProjetoAtual = () => useSyncExternalStore(subLocal, () => atual)
