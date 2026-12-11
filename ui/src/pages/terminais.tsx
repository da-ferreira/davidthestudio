import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Archive, ArchiveRestore, ChevronRight, Folder, FolderPlus, Globe, SquareTerminal, Code, Copy, Link2, Maximize2, Minimize2, MoreHorizontal, PanelLeftClose, PanelLeftOpen, PanelRightOpen, Pencil, Play, Plus, Power, X } from 'lucide-react'
import type { DemandaDetail, StudioTerminal, TerminalList, TerminalProject } from '@studio/shared'
import { Topbar } from '@/components/topbar'
import { TerminalPanel } from '@/components/terminal-panel'
import { OficinaPanel } from '@/components/oficina-panel'
import { NavegadorPane } from '@/components/navegador-pane'
import { useSidebar } from '@/components/ui/sidebar'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { navegador, useNavEstado } from '@/lib/navegador'
import { AddProjectDialog, LinkDemandaDialog, NewTerminalDialog, RenameDialog } from '@/components/terminal-dialogs'
import { Badge } from '@/components/ui/badge'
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
const ABERTOS = 'studio.oficina.abertos'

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

  // Projeto aberto ou fechado na árvore; sem escolha, abre o atual e os que têm terminal rodando.
  const [abertos, setAbertos] = useState<Record<string, boolean>>(() => JSON.parse(localStorage.getItem(ABERTOS) ?? '{}'))
  const setAberto = (folder: string, open: boolean) =>
    setAbertos((a) => {
      const next = { ...a, [folder]: open }
      localStorage.setItem(ABERTOS, JSON.stringify(next))
      return next
    })

  // O terminal que está montado continua na tela depois de encerrado, até trocar de terminal.
  const [opened, setOpened] = useState<string | null>(null)

  const fail = (e: Error) => setError(e.message)
  const load = useCallback(
    () =>
      api<TerminalList>('/terminais')
        .then(setData)
        .catch(fail),
    [],
  )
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
        <span className={cn('truncate text-[13.5px]', t.id === selected?.id ? 'font-semibold' : 'font-medium')}>{t.title}</span>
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
          {collapsed ? (
            <div className="flex w-[52px] shrink-0 flex-col items-center gap-1 overflow-y-auto border-r py-2">
              <Button size="sm" variant="ghost" className="size-8 p-0 text-muted-foreground" aria-label="Mostrar a lista" onClick={toggleList}>
                <PanelLeftOpen />
              </Button>
              <Button size="sm" variant="ghost" className="size-8 p-0 text-muted-foreground" aria-label="Novo terminal" onClick={newHere}>
                <Plus />
              </Button>
              {active.map((t) => (
                <button key={t.id} type="button" title={t.title} aria-label={t.title} onClick={() => pick(t)} className={cn('flex size-8 shrink-0 items-center justify-center rounded-lg hover:bg-muted', t.id === selected?.id && 'bg-muted')}>
                  <Dot running={t.running} />
                </button>
              ))}
            </div>
          ) : (
            <div className="flex min-h-0 w-[264px] shrink-0 flex-col border-r bg-background">
              <div className="flex items-center gap-1.5 px-4 pt-4 pb-2">
                <span className="flex-1 text-[15px] font-semibold">Projetos</span>
                <Button size="icon-sm" variant="secondary" aria-label="Adicionar projeto" title="Adicionar projeto" onClick={() => setDialog({ kind: 'project' })}>
                  <FolderPlus />
                </Button>
                <Button size="icon-sm" aria-label="Novo terminal" title={project ? `Novo terminal em ${project.name}` : 'Novo terminal'} disabled={!project} onClick={newHere}>
                  <Plus />
                </Button>
                <Button size="icon-sm" variant="ghost" className="text-muted-foreground" aria-label="Recolher a lista" title="Recolher a lista" onClick={toggleList}>
                  <PanelLeftClose />
                </Button>
              </div>
              <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2.5 pb-2">
                {projects.map((p) => {
                  const current = p.folder === project?.folder
                  const running = runningIn(p.folder)
                  const isOpen = abertos[p.folder] ?? (current || running > 0)
                  const ts = data?.terminals.filter((t) => t.folder === p.folder && !t.archived) ?? []
                  return (
                    <div key={p.folder} className="flex shrink-0 flex-col gap-0.5">
                      <button
                        type="button"
                        title={p.path}
                        onClick={() => {
                          if (!current) select(p.folder)
                          setAberto(p.folder, current ? !isOpen : true)
                        }}
                        className="flex h-9 items-center gap-2 rounded-xl px-2 text-left hover:bg-muted"
                      >
                        <ChevronRight className={cn('size-3.5 shrink-0 text-faint transition-transform', isOpen && 'rotate-90')} />
                        <Folder className="size-4 shrink-0" />
                        <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">{p.name}</span>
                        {running > 0 && <Badge className="bg-green-500/15 px-1.5 text-green-700 tabular-nums dark:text-green-400">{running}</Badge>}
                      </button>
                      {isOpen && ts.map(item)}
                      {isOpen && !ts.length && (
                        <button type="button" onClick={() => setDialog({ kind: 'new', folder: p.folder, demanda: null })} className="ml-7 flex h-8 items-center gap-1.5 rounded-lg px-2 text-[12.5px] text-muted-foreground hover:bg-muted hover:text-foreground">
                          <Plus className="size-3.5" />
                          Novo terminal
                        </button>
                      )}
                    </div>
                  )
                })}
              </div>
              {archived.length > 0 && (
                <div className="flex max-h-[40%] shrink-0 flex-col border-t px-2.5 py-2">
                  <button type="button" className="flex h-8 shrink-0 items-center gap-2 rounded-lg px-2 text-left text-[13px] text-muted-foreground hover:text-foreground" onClick={() => setShowArchived(!showArchived)}>
                    <Archive className="size-4" />
                    <span className="flex-1">Arquivados em {project?.name}</span>
                    <span className="text-faint tabular-nums">{archived.length}</span>
                  </button>
                  <div className="overflow-y-auto">
                    {showArchived &&
                      archived.map((t) => (
                        <div key={t.id} className="flex items-center gap-2 py-1 pr-1 pl-8 text-[13px] text-muted-foreground">
                          <span className="truncate">{t.title}</span>
                          <Button size="icon-sm" variant="ghost" className="ml-auto shrink-0" title="Desarquivar" aria-label="Desarquivar" onClick={() => act(api(`/terminais/${t.id}`, { method: 'PATCH', body: { archived: false } }))}>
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
            <div data-full-terminal={full || undefined} className={cn('flex min-w-0 flex-1 flex-col', full && 'fixed inset-0 z-40 bg-background')}>
              <header className="flex h-[58px] shrink-0 items-center gap-2.5 border-b border-[#1f1f1f] bg-black px-4 whitespace-nowrap text-white [&_button]:text-neutral-400 [&_button:hover]:bg-white/10 [&_button:hover]:text-white">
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
                <span className={cn('inline-flex h-[26px] shrink-0 items-center gap-1.5 rounded-full bg-[#1a1a1a] px-2.5 text-[12px] font-medium', selected.running ? 'text-neutral-300' : 'text-neutral-500')}>
                  <span className={cn('size-[7px] rounded-full', selected.running ? 'bg-green-500' : 'bg-neutral-600')} />
                  {selected.running ? 'aberto' : 'parado'}
                </span>
                {!side && (
                  <Button size="sm" variant="ghost" className="ml-auto size-8 shrink-0 p-0" aria-label="Abrir o painel" title="Arquivos, alterações, instruções e memória" onClick={toggleSide}>
                    <PanelRightOpen />
                  </Button>
                )}
                <Button size="sm" variant="ghost" className={cn('size-8 shrink-0 p-0', side && 'ml-auto')} aria-label={full ? 'Recolher' : 'Expandir'} title={full ? 'Recolher' : 'Expandir'} onClick={() => setFull(!full)}>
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
                    <DropdownMenuItem onSelect={() => act(api(`/terminais/${selected.id}`, { method: 'PATCH', body: { archived: true } }).then(() => select(selected.folder)))}>
                      <Archive />
                      Arquivar
                    </DropdownMenuItem>
                    {selected.running && (
                      <DropdownMenuItem variant="destructive" onSelect={() => act(api(`/terminais/${selected.id}/encerrar`, { method: 'POST' }).then(() => setOpened(null)))}>
                        <Power />
                        Encerrar
                      </DropdownMenuItem>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              </header>
              <div className="flex min-h-0 flex-1">
                <div className="flex min-w-0 flex-1 flex-col">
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
                {side && <OficinaPanel key={selected.id} terminalId={selected.id} place={{ name: project?.name ?? '', path: project?.path ?? '' }} onClose={toggleSide} />}
              </div>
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
