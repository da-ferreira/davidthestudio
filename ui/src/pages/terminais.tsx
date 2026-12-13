import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import {
  Archive,
  ArchiveRestore,
  ChevronRight,
  Globe,
  SquareTerminal,
  Code,
  Copy,
  Link2,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightOpen,
  Pencil,
  Play,
  Plus,
  Power,
  X,
  Anchor,
  Atom,
  Bird,
  Bot,
  Box,
  Brain,
  Briefcase,
  CaseSensitive,
  Cat,
  Cherry,
  Cloud,
  Coffee,
  Compass,
  Cpu,
  Crown,
  Database,
  Dices,
  Dog,
  Feather,
  Fish,
  Flame,
  Gem,
  Ghost,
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
import type { DemandaDetail, StudioTerminal, TerminalList, TerminalProject } from '@studio/shared'
import { Topbar } from '@/components/topbar'
import { TerminalPanel } from '@/components/terminal-panel'
import { OficinaPanel } from '@/components/oficina-panel'
import { NavegadorPane } from '@/components/navegador-pane'
import { useSidebar } from '@/components/ui/sidebar'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from '@/components/ui/context-menu'
import { navegador, useNavEstado } from '@/lib/navegador'
import { AddProjectDialog, LinkDemandaDialog, NewTerminalDialog, RenameDialog } from '@/components/terminal-dialogs'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { timeAgo } from '@/components/notifications'
import { api } from '@/lib/api'
import { demandaClipboard } from '@/lib/demanda'
import { cn } from '@/lib/utils'

const LAST_PROJECT = 'studio.terminais.projeto'
const LAST_TERMINAL = 'studio.terminais.ultimo:'
const COLLAPSED = 'studio.terminais.lista-recolhida'
const HIDDEN = 'studio.terminais.removidos'
const SIDE = 'studio.oficina.painel'
const PARADOS_VISIVEIS = 4
const VISUAL = 'studio.oficina.visual'

const ICONES: Record<string, LucideIcon> = {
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

// Cor fixa por projeto (pela pasta), para reconhecer de relance no trilho.
const CORES = [
  'bg-violet-100 text-violet-700 dark:bg-violet-500/20 dark:text-violet-300',
  'bg-sky-100 text-sky-700 dark:bg-sky-500/20 dark:text-sky-300',
  'bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300',
  'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300',
  'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300',
  'bg-indigo-100 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300',
  'bg-teal-100 text-teal-700 dark:bg-teal-500/20 dark:text-teal-300',
  'bg-orange-100 text-orange-700 dark:bg-orange-500/20 dark:text-orange-300',
]
const corDe = (folder: string) => CORES[[...folder].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % CORES.length]
// "agentia" → A; "nwBuilder" → NB; "studio-teste" → ST.
const iniciais = (name: string) => (name[0] + (name.slice(1).match(/[A-Z]|(?<=[-_ ])\w/)?.[0] ?? '')).toUpperCase()

type DialogState = { kind: 'new'; folder: string; demanda: string | null } | { kind: 'project' } | { kind: 'rename' | 'link'; terminal: StudioTerminal } | null

const Dot = ({ running }: { running: boolean }) => <span className={cn('size-2 shrink-0 rounded-full', running ? 'bg-green-500' : 'bg-line-strong')} />

export function Terminais() {
  const [params, setParams] = useSearchParams()
  const [data, setData] = useState<TerminalList | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [dialog, setDialog] = useState<DialogState>(null)
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(COLLAPSED) === '1')
  const [showArchived, setShowArchived] = useState(false)
  const [hidden, setHidden] = useState<string[]>(() => JSON.parse(localStorage.getItem(HIDDEN) ?? '[]'))
  const [full, setFull] = useState(false)
  const [side, setSide] = useState(() => localStorage.getItem(SIDE) !== '0')
  const toggleSide = () => {
    localStorage.setItem(SIDE, side ? '0' : '1')
    setSide(!side)
  }
  // Navegador em tela cheia: esconde a Oficina (o terminal segue montado) e recolhe o menu, que volta ao sair.
  const [modo, setModo] = useState<'terminal' | 'navegador'>(() => (params.get('nav') && navegador ? 'navegador' : 'terminal'))
  const sidebar = useSidebar()
  const menuAntes = useRef<boolean | null>(null)
  const nav = useNavEstado()
  useEffect(() => {
    if (modo === 'navegador') {
      menuAntes.current ??= sidebar.open
      sidebar.setOpen(false)
    } else if (menuAntes.current !== null) {
      sidebar.setOpen(menuAntes.current)
      menuAntes.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modo])
  useEffect(() => {
    if (!params.get('nav') || !navegador) return
    setModo('navegador')
    const next = new URLSearchParams(params)
    next.delete('nav')
    setParams(next, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.get('nav')])
  useEffect(() => {
    if (!navegador) return
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey || !e.shiftKey || e.key.toLowerCase() !== 'b') return
      e.preventDefault()
      setModo((m) => (m === 'navegador' ? 'terminal' : 'navegador'))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const [verParados, setVerParados] = useState(false)
  // Ícone e cor escolhidos por projeto (só neste aparelho); sem escolha, iniciais e a cor da pasta.
  const [visual, setVisual] = useState<Record<string, { icone?: string; cor?: number }>>(() => JSON.parse(localStorage.getItem(VISUAL) ?? '{}'))
  const salvarVisual = (folder: string, v: { icone?: string; cor?: number } | null) =>
    setVisual((cur) => {
      const next = { ...cur }
      if (v) next[folder] = v
      else delete next[folder]
      localStorage.setItem(VISUAL, JSON.stringify(next))
      return next
    })
  const sortear = (folder: string, o: 'icone' | 'cor') => {
    const cur = visual[folder] ?? {}
    const outro = <T,>(lista: T[], atual: T | undefined) => {
      const opcoes = lista.filter((x) => x !== atual)
      return opcoes[Math.floor(Math.random() * opcoes.length)]
    }
    if (o === 'icone') salvarVisual(folder, { ...cur, icone: outro(Object.keys(ICONES), cur.icone) })
    else salvarVisual(folder, { ...cur, cor: outro([...CORES.keys()], cur.cor) })
  }

  // O terminal que está montado continua na tela depois de encerrado, até trocar de terminal.
  const [opened, setOpened] = useState<string | null>(null)

  const fail = (e: Error) => setError(e.message)
  const load = useCallback(() => api<TerminalList>('/terminais').then(setData).catch(fail), [])
  // O título e o estado mudam no daemon enquanto a tela está aberta.
  useEffect(() => {
    load()
    const timer = setInterval(load, 5000)
    return () => clearInterval(timer)
  }, [load])

  const asked = data?.terminals.find((t) => t.id === params.get('t'))
  const runningIn = (folder: string) => data?.terminals.filter((t) => t.folder === folder && t.running).length ?? 0
  const all = data?.projects ?? []
  // Removido da lista volta sozinho se tiver terminal aberto ou se alguém pedir um terminal dele.
  const projects = all.filter((p) => !hidden.includes(p.folder) || p.folder === asked?.folder || runningIn(p.folder) > 0)
  const remembered = params.get('p') ?? asked?.folder ?? localStorage.getItem(LAST_PROJECT)
  const project: TerminalProject | undefined = projects.find((p) => p.folder === remembered) ?? projects.find((p) => data?.terminals.some((t) => t.folder === p.folder && t.running)) ?? projects[0]
  const ofProject = data?.terminals.filter((t) => t.folder === project?.folder) ?? []
  const active = ofProject.filter((t) => !t.archived)
  const archived = ofProject.filter((t) => t.archived)
  const selected = asked && asked.folder === project?.folder ? asked : (active.find((t) => t.id === localStorage.getItem(LAST_TERMINAL + project?.folder)) ?? active[0])
  const live = !!selected && (selected.running || opened === selected.id)
  // Abertos em cima; dos parados, só os mais recentes até a pessoa pedir o resto.
  const abertosAgora = active.filter((t) => t.running)
  const parados = active.filter((t) => !t.running)
  // O app do Mac lê isto para não notificar o terminal que a pessoa já está olhando.
  const visivel = modo === 'terminal' ? selected?.id : undefined
  useEffect(() => {
    if (!visivel) return
    document.documentElement.dataset.terminal = visivel
    return () => {
      delete document.documentElement.dataset.terminal
    }
  }, [visivel])

  useEffect(() => {
    if (!selected) return
    localStorage.setItem(LAST_PROJECT, selected.folder)
    localStorage.setItem(LAST_TERMINAL + selected.folder, selected.id)
    // Escolher um terminal já o abre, retomando a conversa.
    setOpened(selected.id)
  }, [selected?.id, selected?.folder])

  // Vindo da demanda: abre o "Novo terminal" já ligado a ela.
  const novo = params.get('novo')
  useEffect(() => {
    if (!novo || !project) return
    setDialog({ kind: 'new', folder: project.folder, demanda: novo })
    setParams({}, { replace: true })
  }, [novo, project?.folder])

  const saveHidden = (next: string[]) => {
    localStorage.setItem(HIDDEN, JSON.stringify(next))
    setHidden(next)
  }
  const unhide = (folder: string) => hidden.includes(folder) && saveHidden(hidden.filter((f) => f !== folder))
  const remove = (folder: string) => {
    saveHidden([...hidden, folder])
    if (folder === project?.folder) setParams({}, { replace: true })
  }
  useEffect(() => {
    if (asked) unhide(asked.folder)
  }, [asked?.id])

  const select = (folder: string, id?: string) => {
    unhide(folder)
    localStorage.setItem(LAST_PROJECT, folder)
    setParams(id ? { p: folder, t: id } : { p: folder }, { replace: true })
  }
  // Clicar de novo num terminal encerrado também o reabre.
  const pick = (t: StudioTerminal) => {
    select(t.folder, t.id)
    setOpened(t.id)
  }
  const toggleList = () => {
    localStorage.setItem(COLLAPSED, collapsed ? '0' : '1')
    setCollapsed(!collapsed)
  }
  const act = (run: Promise<unknown>) => {
    setError(null)
    run.then(load).catch(fail)
  }
  const done = () => {
    setDialog(null)
    load()
  }
  const newHere = () => project && setDialog({ kind: 'new', folder: project.folder, demanda: null })

  const item = (t: StudioTerminal) => (
    <button
      key={t.id}
      type="button"
      onClick={() => pick(t)}
      className={cn('ml-5 flex shrink-0 items-start gap-2.5 rounded-xl px-2.5 py-2 text-left hover:bg-muted', t.id === selected?.id && 'bg-muted')}
    >
      <span className="flex h-5 items-center">
        <Dot running={t.running} />
      </span>
      <span className="flex min-w-0 flex-col">
        <span className={cn('line-clamp-2 text-[13.5px] leading-snug break-words', t.id === selected?.id ? 'font-semibold' : 'font-medium')}>{t.title}</span>
        <span className="truncate text-[12px] text-muted-foreground">
          {t.demanda ? `${t.demanda.label} · ` : ''}
          {t.atencao ? (t.atencao.kind === 'permissao' ? 'pediu permissão' : 'esperando você') : t.running ? 'Aberto' : `Parado · ${timeAgo(t.updatedAt)}`}
        </span>
      </span>
    </button>
  )

  // Presa à altura da janela: a lista de projetos rola por dentro e o terminal não passa da tela.
  return (
    <div className="flex h-svh min-h-0 flex-col overflow-hidden">
      <Topbar
        crumbs={['Oficina', ...(project ? [project.name] : []), ...(selected && modo === 'terminal' ? [selected.title] : [])]}
        actions={
          <>
            {navegador && (
              <Tabs value={modo} onValueChange={(v) => setModo(v as typeof modo)}>
                <TabsList>
                  <TabsTrigger value="terminal" title="⌘⇧B alterna">
                    <SquareTerminal />
                    Terminal
                  </TabsTrigger>
                  <TabsTrigger value="navegador" title="⌘⇧B alterna">
                    <Globe />
                    Navegador
                    {nav?.agente && modo !== 'navegador' && <span className="size-1.5 rounded-full bg-violet-500" />}
                  </TabsTrigger>
                </TabsList>
              </Tabs>
            )}
          </>
        }
      />
      {modo === 'navegador' && <NavegadorPane onTerminal={() => setModo('terminal')} />}
      {error && <p className="border-b px-4 py-2 text-[13px] text-destructive">{error}</p>}
      {data && !project ? (
        <div className={cn('m-auto flex flex-col items-center gap-3 text-muted-foreground', modo === 'navegador' && 'hidden')}>
          Adicione uma pasta para abrir o primeiro terminal.
          <Button onClick={() => setDialog({ kind: 'project' })}>
            <Plus />
            Adicionar projeto
          </Button>
        </div>
      ) : (
        <div className={cn('flex min-h-0 flex-1', modo === 'navegador' && 'hidden')}>
          <div className="flex w-[76px] shrink-0 flex-col items-center gap-2.5 overflow-y-auto border-r bg-surface py-4">
            {projects.map((p) => {
              const current = p.folder === project?.folder
              const running = runningIn(p.folder)
              const espera = data?.terminals.some((t) => t.folder === p.folder && t.atencao)
              const v = visual[p.folder]
              const cor = v?.cor !== undefined ? CORES[v.cor % CORES.length] : corDe(p.folder)
              const Icone = v?.icone ? ICONES[v.icone] : undefined
              return (
                <ContextMenu key={p.folder}>
                  <ContextMenuTrigger asChild>
                    <div className="shrink-0">
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <button
                            type="button"
                            onClick={() => {
                              select(p.folder)
                              if (collapsed) toggleList()
                            }}
                            className="group/proj relative shrink-0"
                            aria-label={p.name}
                          >
                            <span className={cn('absolute top-1/2 -left-[14px] h-0 w-1 -translate-y-1/2 rounded-r-full bg-foreground transition-all', current ? 'h-7' : 'group-hover/proj:h-3')} />
                            <span
                              className={cn(
                                'flex size-11 items-center justify-center rounded-[14px] text-[15px] font-bold tracking-[-0.02em] transition-all',
                                cor,
                                current ? 'shadow-[0_0_0_2px_var(--background),0_0_0_4px_var(--foreground)]' : 'opacity-80 group-hover/proj:rounded-[12px] group-hover/proj:opacity-100',
                              )}
                            >
                              {Icone ? <Icone className="size-5" strokeWidth={2.2} /> : iniciais(p.name)}
                            </span>
                            {running > 0 && (
                              <span className="absolute -top-1.5 -right-1.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full border-2 border-surface bg-green-500 px-1 text-[10.5px] font-bold text-white tabular-nums">
                                {running}
                              </span>
                            )}
                            {espera && <span className="absolute -right-1 -bottom-1 size-3 rounded-full border-2 border-surface bg-amber-500" />}
                          </button>
                        </TooltipTrigger>
                        <TooltipContent side="right">
                          {p.name} · <span className="font-mono">{p.path}</span>
                        </TooltipContent>
                      </Tooltip>
                    </div>
                  </ContextMenuTrigger>
                  <ContextMenuContent>
                    <ContextMenuItem onSelect={() => sortear(p.folder, 'icone')}>
                      <Dices />
                      Sortear ícone
                    </ContextMenuItem>
                    <ContextMenuItem onSelect={() => sortear(p.folder, 'cor')}>
                      <Palette />
                      Sortear cor
                    </ContextMenuItem>
                    {v && (
                      <ContextMenuItem onSelect={() => salvarVisual(p.folder, null)}>
                        <CaseSensitive />
                        Voltar às letras
                      </ContextMenuItem>
                    )}
                  </ContextMenuContent>
                </ContextMenu>
              )
            })}
            <button
              type="button"
              onClick={() => setDialog({ kind: 'project' })}
              title="Adicionar projeto"
              aria-label="Adicionar projeto"
              className="flex size-11 shrink-0 items-center justify-center rounded-[14px] border border-dashed border-line-strong text-muted-foreground hover:border-foreground/40 hover:text-foreground"
            >
              <Plus className="size-4" />
            </button>
            {/* Com um terminal aberto, o botão fica no cabeçalho dele. */}
            {collapsed && !selected && (
              <button
                type="button"
                onClick={toggleList}
                title="Mostrar os terminais"
                aria-label="Mostrar os terminais"
                className="mt-auto flex size-9 shrink-0 items-center justify-center rounded-xl text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <PanelLeftOpen className="size-[18px]" />
              </button>
            )}
          </div>
          {!collapsed && project && (
            <div className="flex min-h-0 w-[272px] shrink-0 flex-col border-r bg-background">
              <div className="flex items-start gap-2 px-4 pt-4 pb-3">
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-[16px] font-semibold tracking-[-0.01em]">{project.name}</span>
                    <button
                      type="button"
                      onClick={() => sortear(project.folder, 'icone')}
                      title="Sortear outro ícone (botão direito no trilho tem mais opções)"
                      aria-label="Sortear ícone"
                      className="shrink-0 rounded-md p-1 text-faint hover:bg-muted hover:text-foreground"
                    >
                      <Dices className="size-3.5" />
                    </button>
                  </span>
                  <span className="truncate font-mono text-[11.5px] text-muted-foreground" title={project.path}>
                    {project.path}
                  </span>
                </div>
                <Button size="icon-sm" aria-label="Novo terminal" title={`Novo terminal em ${project.name}`} onClick={newHere}>
                  <Plus />
                </Button>
                <Button size="icon-sm" variant="ghost" className="text-muted-foreground" aria-label="Recolher a lista" title="Recolher a lista" onClick={toggleList}>
                  <PanelLeftClose />
                </Button>
              </div>
              <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2.5 pb-2">
                {!active.length && (
                  <button
                    type="button"
                    onClick={newHere}
                    className="mx-1.5 mt-2 flex flex-col items-center gap-1.5 rounded-[16px] border border-dashed py-6 text-[13px] text-muted-foreground hover:border-foreground/30 hover:text-foreground"
                  >
                    <Plus className="size-4" />
                    Abrir o primeiro terminal
                  </button>
                )}
                {abertosAgora.map(item)}
                {parados.slice(0, verParados ? undefined : PARADOS_VISIVEIS).map(item)}
                {parados.length > PARADOS_VISIVEIS && (
                  <button
                    type="button"
                    onClick={() => setVerParados(!verParados)}
                    className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-3 text-[12.5px] font-medium text-muted-foreground hover:text-foreground"
                  >
                    <ChevronRight className={cn('size-3.5 transition-transform', verParados && 'rotate-90')} />
                    {verParados ? 'Mostrar menos' : `${parados.length - PARADOS_VISIVEIS} parados`}
                  </button>
                )}
              </div>
              {archived.length > 0 && (
                <div className="flex max-h-[40%] shrink-0 flex-col border-t px-2.5 py-2">
                  <button
                    type="button"
                    className="flex h-8 shrink-0 items-center gap-2 rounded-lg px-2 text-left text-[13px] text-muted-foreground hover:text-foreground"
                    onClick={() => setShowArchived(!showArchived)}
                  >
                    <Archive className="size-4" />
                    <span className="flex-1">Arquivados</span>
                    <span className="text-faint tabular-nums">{archived.length}</span>
                  </button>
                  <div className="overflow-y-auto">
                    {showArchived &&
                      archived.map((t) => (
                        <div key={t.id} className="flex items-center gap-2 py-1 pr-1 pl-8 text-[13px] text-muted-foreground">
                          <span className="truncate">{t.title}</span>
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            className="ml-auto shrink-0"
                            title="Desarquivar"
                            aria-label="Desarquivar"
                            onClick={() => act(api(`/terminais/${t.id}`, { method: 'PATCH', body: { archived: false } }))}
                          >
                            <ArchiveRestore />
                          </Button>
                        </div>
                      ))}
                  </div>
                </div>
              )}
            </div>
          )}
          {selected ? (
            <div data-full-terminal={full || undefined} className={cn('flex min-w-0 flex-1', full && 'fixed inset-0 z-40 bg-background')}>
              <div className="flex min-w-0 flex-1 flex-col">
                <header className="flex h-[58px] shrink-0 items-center gap-2.5 border-b border-[#1f1f1f] bg-black px-4 whitespace-nowrap text-white [&_button]:text-neutral-400 [&_button:hover]:bg-white/10 [&_button:hover]:text-white">
                  {collapsed && !full && (
                    <Button size="sm" variant="ghost" className="-ml-1 size-8 shrink-0 p-0" aria-label="Mostrar os terminais" title="Mostrar os terminais" onClick={toggleList}>
                      <PanelLeftOpen />
                    </Button>
                  )}
                  <div className="flex min-w-0 flex-col">
                    <span className="truncate text-[14px] font-semibold">{selected.title}</span>
                    <span className="truncate text-[12px] text-neutral-500">
                      {selected.demanda ? (
                        <Link to={`/demandas/${selected.demanda.id}`} className="hover:text-neutral-300">
                          {selected.demanda.label} {selected.demanda.subject}
                        </Link>
                      ) : (
                        <span className="font-mono">{project?.path}</span>
                      )}
                    </span>
                  </div>
                  <span
                    className={cn(
                      'inline-flex h-[26px] shrink-0 items-center gap-1.5 rounded-full bg-[#1a1a1a] px-2.5 text-[12px] font-medium',
                      selected.running ? 'text-neutral-300' : 'text-neutral-500',
                    )}
                  >
                    <span className={cn('size-[7px] rounded-full', selected.running ? 'bg-green-500' : 'bg-neutral-600')} />
                    {selected.running ? 'aberto' : 'parado'}
                  </span>
                  {!side && (
                    <Button size="sm" variant="ghost" className="ml-auto size-8 shrink-0 p-0" aria-label="Abrir o painel" title="Arquivos, alterações, instruções e memória" onClick={toggleSide}>
                      <PanelRightOpen />
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    className={cn('size-8 shrink-0 p-0', side && 'ml-auto')}
                    aria-label={full ? 'Recolher' : 'Expandir'}
                    title={full ? 'Recolher' : 'Expandir'}
                    onClick={() => setFull(!full)}
                  >
                    {full ? <Minimize2 /> : <Maximize2 />}
                  </Button>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button size="sm" variant="ghost" className="size-8 shrink-0 p-0" aria-label="Ações do terminal">
                        <MoreHorizontal />
                      </Button>
                    </DropdownMenuTrigger>
                    {/* O foco volta ao terminal ou ao diálogo, não ao botão dos três pontinhos. */}
                    <DropdownMenuContent align="end" onCloseAutoFocus={(e) => e.preventDefault()}>
                      <DropdownMenuItem onSelect={() => setDialog({ kind: 'rename', terminal: selected })}>
                        <Pencil />
                        Renomear
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => setDialog({ kind: 'link', terminal: selected })}>
                        <Link2 />
                        Ligar a uma demanda
                      </DropdownMenuItem>
                      {selected.demanda && (
                        <DropdownMenuItem onSelect={() => act(api<DemandaDetail>(`/demandas/${selected.demanda!.id}`).then((d) => navigator.clipboard.writeText(demandaClipboard(d))))}>
                          <Copy />
                          Copiar demanda
                        </DropdownMenuItem>
                      )}
                      <DropdownMenuItem onSelect={() => window.open(`vscode://file${encodeURI(selected.folder)}`)}>
                        <Code />
                        Abrir no VS Code
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem disabled={runningIn(selected.folder) > 0} onSelect={() => remove(selected.folder)}>
                        <X />
                        {runningIn(selected.folder) > 0 ? 'Encerre os terminais para remover o projeto' : `Remover ${project?.name} da lista`}
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        onSelect={() =>
                          act(
                            api(`/terminais/${selected.id}`, {
                              method: 'PATCH',
                              body: { archived: true },
                            }).then(() => select(selected.folder)),
                          )
                        }
                      >
                        <Archive />
                        Arquivar
                      </DropdownMenuItem>
                      {selected.running && (
                        <DropdownMenuItem
                          variant="destructive"
                          onSelect={() =>
                            act(
                              api(`/terminais/${selected.id}/encerrar`, {
                                method: 'POST',
                              }).then(() => setOpened(null)),
                            )
                          }
                        >
                          <Power />
                          Encerrar
                        </DropdownMenuItem>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </header>
                <div className="flex min-h-0 flex-1 flex-col">
                  {live ? (
                    <TerminalPanel key={selected.id} bare query={`id=${selected.id}`} onState={load} />
                  ) : (
                    <div className="flex flex-1 flex-col items-center justify-center gap-3 bg-black text-[13px] text-neutral-400">
                      Terminal parado. A conversa continua guardada.
                      <Button className="bg-white text-black hover:bg-neutral-200" onClick={() => setOpened(selected.id)}>
                        <Play />
                        Continuar
                      </Button>
                    </div>
                  )}
                </div>
              </div>
              {side && (
                <OficinaPanel
                  key={selected.id}
                  terminalId={selected.id}
                  place={{
                    name: project?.name ?? '',
                    path: project?.path ?? '',
                  }}
                  onClose={toggleSide}
                />
              )}
            </div>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 text-muted-foreground">
              {data ? 'Nenhum terminal neste projeto ainda.' : 'Carregando…'}
              {data && project && (
                <button type="button" className="text-[12px] underline-offset-2 hover:text-foreground hover:underline" onClick={() => remove(project.folder)}>
                  Remover {project.name} da lista
                </button>
              )}
            </div>
          )}
        </div>
      )}
      {dialog?.kind === 'new' && (
        <NewTerminalDialog
          projects={all}
          folder={dialog.folder}
          demandaId={dialog.demanda}
          onClose={() => setDialog(null)}
          onCreated={(id, folder) => {
            setDialog(null)
            load().then(() => {
              select(folder, id)
              setOpened(id)
            })
          }}
        />
      )}
      {dialog?.kind === 'project' && (
        <AddProjectDialog
          removed={all.filter((p) => !projects.includes(p))}
          onClose={() => setDialog(null)}
          onAdded={(folder) => {
            setDialog(null)
            load().then(() => select(folder))
          }}
        />
      )}
      {dialog?.kind === 'rename' && <RenameDialog terminal={dialog.terminal} onClose={() => setDialog(null)} onDone={done} />}
      {dialog?.kind === 'link' && <LinkDemandaDialog terminal={dialog.terminal} onClose={() => setDialog(null)} onDone={done} />}
    </div>
  )
}
