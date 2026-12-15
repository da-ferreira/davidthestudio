import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Archive, ArchiveRestore, Check, ChevronDown, ChevronRight, Code, Copy, Globe, Link2, Maximize2, Minimize2, MoreHorizontal, PanelLeftClose, PanelLeftOpen, PanelRightOpen, Pencil, Play, Plus, Power, SquareTerminal, X } from 'lucide-react'
import type { DemandaDetail, StudioTerminal, TerminalProject } from '@studio/shared'
import { Topbar } from '@/components/topbar'
import { TerminalPanel } from '@/components/terminal-panel'
import { OficinaPanel } from '@/components/oficina-panel'
import { NavegadorPane } from '@/components/navegador-pane'
import { useSidebar } from '@/components/ui/sidebar'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { navegador, useNavEstado } from '@/lib/navegador'
import { AddProjectDialog, LinkDemandaDialog, NewTerminalDialog, RenameDialog } from '@/components/terminal-dialogs'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { timeAgo } from '@/components/notifications'
import { api } from '@/lib/api'
import { demandaClipboard } from '@/lib/demanda'
import { cn } from '@/lib/utils'
import { destacada, naJanela, noLado, ponteJanela } from '@/lib/painel'
import { ControlesDoLado, FixarNoTopo } from '@/components/topbar'
import { aparencia, ocultar, recarregarTerminais, setProjetoAtual, useProjetos, useTerminais } from '@/lib/projetos'

const LAST_PROJECT = 'studio.terminais.projeto'
const LAST_TERMINAL = 'studio.terminais.ultimo:'
const COLLAPSED = 'studio.terminais.lista-recolhida'
const SIDE = 'studio.oficina.painel'
const PARADOS_VISIVEIS = 4

type DialogState = { kind: 'new'; folder: string; demanda: string | null } | { kind: 'project' } | { kind: 'rename' | 'link'; terminal: StudioTerminal } | null

const Dot = ({ running }: { running: boolean }) => <span className={cn('size-2 shrink-0 rounded-full', running ? 'bg-green-500' : 'bg-line-strong')} />

export function Terminais() {
  const [params, setParams] = useSearchParams()
  const { data, error: erroLista } = useTerminais()
  const [erro, setError] = useState<string | null>(null)
  const error = erro ?? erroLista
  const [dialog, setDialog] = useState<DialogState>(null)
  // Ao lado a tela é estreita: abre só com o terminal, sem mexer na preferência da janela principal.
  const [collapsed, setCollapsed] = useState(() => destacada || localStorage.getItem(COLLAPSED) === '1')
  const [showArchived, setShowArchived] = useState(false)
  const [full, setFull] = useState(false)
  const [side, setSide] = useState(() => !destacada && localStorage.getItem(SIDE) !== '0')
  const toggleSide = () => {
    if (!destacada) localStorage.setItem(SIDE, side ? '0' : '1')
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

  // O terminal que está montado continua na tela depois de encerrado, até trocar de terminal.
  const [opened, setOpened] = useState<string | null>(null)

  const fail = (e: Error) => setError(e.message)
  const load = recarregarTerminais

  const asked = data?.terminals.find((t) => t.id === params.get('t'))
  // Removido da lista volta sozinho se tiver terminal aberto ou se alguém pedir um terminal dele.
  const { todos: all, projetos: projects, rodando: runningIn } = useProjetos(asked?.folder)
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
  const soTerminal = destacada && !!selected && collapsed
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

  // O menu mostra os projetos e destaca o que está aqui.
  useEffect(() => {
    setProjetoAtual(project?.folder ?? null)
  }, [project?.folder])
  useEffect(() => () => setProjetoAtual(null), [])

  const unhide = (folder: string) => ocultar(folder, false)
  const remove = (folder: string) => {
    ocultar(folder, true)
    if (folder === project?.folder) setParams({}, { replace: true })
  }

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
    if (!destacada) localStorage.setItem(COLLAPSED, collapsed ? '0' : '1')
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
    <div className="flex h-[var(--tela)] min-h-0 flex-col overflow-hidden">
      {/* Ao lado e na janela destacada, o terminal ocupa tudo e o cabeçalho preto leva os controles, como no Figma. */}
      {!soTerminal && (
      <Topbar
        crumbs={['Oficina', ...(project ? [project.name] : []), ...(selected && modo === 'terminal' ? [selected.title] : [])]}
        actions={
          <>
            {navegador && (
              <Tabs value={modo} onValueChange={(v) => setModo(v as typeof modo)}>
                <TabsList>
                  <TabsTrigger value="terminal" title="⌘⇧B alterna">
                    <SquareTerminal />
                    <span className="hidden @2xl/topbar:inline">Terminal</span>
                  </TabsTrigger>
                  <TabsTrigger value="navegador" title="⌘⇧B alterna">
                    <Globe />
                    <span className="hidden @2xl/topbar:inline">Navegador</span>
                    {nav?.agente && modo !== 'navegador' && <span className="size-1.5 rounded-full bg-violet-500" />}
                  </TabsTrigger>
                </TabsList>
              </Tabs>
            )}
          </>
        }
      />
      )}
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
        <div className={cn('@container/oficina flex min-h-0 flex-1', modo === 'navegador' && 'hidden')}>
          {!collapsed && project && (
            <div className="flex min-h-0 w-[272px] shrink-0 flex-col border-r bg-background">
              <div className="flex items-start gap-2 px-4 pt-4 pb-3">
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <TrocarProjeto projects={projects} current={project} onPick={(f) => select(f)} onAdd={() => setDialog({ kind: 'project' })} />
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
              {/* Cartão preto com borda, como no Figma; em tela cheia volta a ocupar tudo. */}
              <div className={cn('flex min-w-0 flex-1 flex-col overflow-hidden bg-black', !full && !soTerminal && 'my-2 ml-2 rounded-[14px] border border-[#1f1f1f]', !full && !soTerminal && (side ? '@max-3xl/oficina:mr-2' : 'mr-2'))}>
                <header data-terminal-header={soTerminal || undefined} className="flex h-[52px] shrink-0 items-center gap-2.5 border-b border-[#1f1f1f] bg-black px-4 whitespace-nowrap text-white [&_button]:text-neutral-400 [&_button:hover]:bg-white/10 [&_button:hover]:text-white">
                  {collapsed && !full && (
                    <Button size="sm" variant="ghost" className="-ml-1 size-8 shrink-0 p-0" aria-label="Mostrar os terminais" title="Mostrar os terminais" onClick={toggleList}>
                      <PanelLeftOpen />
                    </Button>
                  )}
                  <SquareTerminal className="size-4 shrink-0 text-neutral-400" />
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
                  {soTerminal && noLado && <ControlesDoLado className="border-white/10" />}
                  {soTerminal && naJanela && ponteJanela && <FixarNoTopo className="bg-transparent" />}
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
              {/* Apertado, o painel de arquivos sai da frente do terminal (volta ao alargar). */}
              {side && (
                <div className="contents @max-3xl/oficina:hidden">
                <OficinaPanel
                  key={selected.id}
                  terminalId={selected.id}
                  place={{
                    name: project?.name ?? '',
                    path: project?.path ?? '',
                  }}
                  onClose={toggleSide}
                />
                </div>
              )}
            </div>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 text-muted-foreground">
              {collapsed && (
                <Button size="sm" variant="ghost" onClick={toggleList}>
                  <PanelLeftOpen />
                  Mostrar os terminais
                </Button>
              )}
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

// O nome do projeto troca de projeto: com o menu recolhido, é o caminho até os outros.
function TrocarProjeto({ projects, current, onPick, onAdd }: { projects: TerminalProject[]; current: TerminalProject; onPick: (folder: string) => void; onAdd: () => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="-ml-1 flex min-w-0 items-center gap-1 self-start rounded-md px-1 outline-none hover:bg-muted">
        <span className="truncate text-[16px] font-semibold tracking-[-0.01em]">{current.name}</span>
        <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        {projects.map((p) => {
          const { cor, Icone } = aparencia(p.folder)
          return (
            <DropdownMenuItem key={p.folder} onSelect={() => onPick(p.folder)}>
              <span className="flex size-4 items-center justify-center">{Icone ? <Icone className={cn('size-3.5', cor.text)} /> : <span className={cn('size-2 rounded-full', cor.dot)} />}</span>
              <span className="flex-1 truncate">{p.name}</span>
              {p.folder === current.folder && <Check className="text-muted-foreground" />}
            </DropdownMenuItem>
          )
        })}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onAdd}>
          <Plus />
          Adicionar projeto
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
