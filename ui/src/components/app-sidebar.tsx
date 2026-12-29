import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, NavLink, useLocation, useNavigate } from 'react-router'
import {
  Bell,
  BookOpen,
  Brain,
  CaseSensitive,
  ChevronDown,
  Columns2,
  Dices,
  Search,
  Sparkles,
  FolderKanban,
  LogOut,
  Mail,
  Monitor,
  Moon,
  Palette,
  PictureInPicture2,
  Plug,
  Plus,
  Shapes,
  SquareTerminal,
  Sun,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react'
import { Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupContent, SidebarHeader, SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar } from '@/components/ui/sidebar'
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from '@/components/ui/context-menu'
import { AddProjectDialog } from '@/components/terminal-dialogs'
import { abrirAoLado, abrirJanela, cliqueEspecial } from '@/lib/painel'
import { aparencia, ocultar, recarregarTerminais, salvarVisual, sortear, useProjetoAtual, useProjetos } from '@/lib/projetos'
import { cn } from '@/lib/utils'
import { Busca } from '@/components/busca'
import { api } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { useNotifications } from '@/lib/notifications'
import { getTheme, setTheme, type Theme } from '@/lib/theme'
import { CachorroVivo } from '@/components/cachorro'

export function AppSidebar() {
  const { setOpen, isMobile, setOpenMobile } = useSidebar()
  // No celular o menu cobre a tela: fecha ao escolher para onde ir.
  const { pathname, search } = useLocation()
  useEffect(() => {
    if (isMobile) setOpenMobile(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, search])
  return (
    <Sidebar>
      <SidebarHeader className="px-4 pt-5 pb-3">
        <span className="flex items-center gap-2">
          <CachorroVivo festeja className="size-8" />
          <span className="flex-1 truncate font-semibold text-[17px] tracking-[-0.03em] text-foreground">david the studio</span>
        </span>
      </SidebarHeader>
      <SidebarContent>
        <GlobalNav />
      </SidebarContent>
      <AlcaLargura setOpen={setOpen} />
      <SidebarFooter className="px-3 pb-3">
        <Account />
      </SidebarFooter>
    </Sidebar>
  )
}

export const MENU_LARGURA = 'studio.menu.largura'
const LARGURA_MAX = 264
const LARGURA_MIN = 200
// Abaixo disso, o menu recolhe de vez (volta pelo botão do topo ou ⌘B).
const LARGURA_ICONES = 150

// Borda direita do menu: arrastar estreita até LARGURA_MIN, e mais para a esquerda recolhe; o máximo é o tamanho padrão.
function AlcaLargura({ setOpen }: { setOpen: (open: boolean) => void }) {
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    e.preventDefault()
    const wrapper = document.querySelector<HTMLElement>('[data-slot=sidebar-wrapper]')
    const sidebar = (e.currentTarget as HTMLElement).closest<HTMLElement>('[data-slot=sidebar-container]')
    if (!wrapper || !sidebar) return
    const startX = e.clientX
    const startW = sidebar.getBoundingClientRect().width
    wrapper.dataset.resizing = ''
    document.body.style.cursor = 'col-resize'
    const move = (ev: PointerEvent) => {
      const w = startW + ev.clientX - startX
      if (w < LARGURA_ICONES) return setOpen(false)
      setOpen(true)
      const final = Math.round(Math.min(LARGURA_MAX, Math.max(LARGURA_MIN, w)))
      wrapper.style.setProperty('--sidebar-width', `${final}px`)
      localStorage.setItem(MENU_LARGURA, String(final))
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      delete wrapper.dataset.resizing
      document.body.style.cursor = ''
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  return (
    <div
      onPointerDown={onPointerDown}
      title="Arraste para estreitar ou recolher o menu"
      className="absolute inset-y-0 -right-1.5 z-20 w-3 cursor-col-resize after:absolute after:inset-y-0 after:left-1/2 after:w-px after:transition-colors hover:after:bg-line-strong"
    />
  )
}

const GLOBAL_MENU = 'studio.menu.global'

// Página do primeiro item do menu na ordem arrumada pela pessoa; o id de cada item é o caminho dele.
export function firstMenuPage() {
  try {
    const order = JSON.parse(localStorage.getItem(GLOBAL_MENU) ?? '[]') as string[]
    // Ordem salva antes de o david existir: ele entra em primeiro.
    if (!order.includes('inicio')) return '/'
    const first = order[0]
    return first && first !== 'workspaces' && first !== 'inicio' ? `/${first === 'lousa' ? 'quadro' : first}` : '/'
  } catch {
    return '/'
  }
}

type NavItem = { id: string; to: string; end?: boolean; icon: LucideIcon; label: string; count?: number }

// A ordem fica salva neste aparelho; item novo (ou que a pessoa ainda não arrastou) entra no fim, menos o david, que entra no começo.
function useOrder(key: string, items: NavItem[]) {
  const [order, setOrder] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? '[]') as string[]
    } catch {
      return []
    }
  })
  const rank = (id: string) => (order.includes(id) ? order.indexOf(id) : id === 'inicio' ? -1 : order.length + items.findIndex((i) => i.id === id))
  const sorted = [...items].sort((a, b) => rank(a.id) - rank(b.id))
  const move = (from: string, to: string) => {
    const ids = sorted.map((i) => i.id).filter((id) => id !== from)
    ids.splice(ids.indexOf(to) + (sorted.findIndex((i) => i.id === from) < sorted.findIndex((i) => i.id === to) ? 1 : 0), 0, from)
    localStorage.setItem(key, JSON.stringify(ids))
    setOrder(ids)
  }
  return [sorted, move] as const
}

// extra: altura dos projetos embaixo da Oficina, que somem durante o arrasto.
type Drag = { id: string; from: number; to: number; dy: number; step: number; tops: number[]; dropping: boolean; extra: number }

const EASE = 'transform 200ms cubic-bezier(0.2, 0, 0, 1)'

// Arrasto por ponteiro (não o drag nativo, que só mostra um fantasma): o item segue o mouse e os outros deslizam.
function SortableMenu({ storageKey, items, sub }: { storageKey: string; items: NavItem[]; sub?: Record<string, ReactNode> }) {
  const [sorted, move] = useOrder(storageKey, items)
  const [drag, setDrag] = useState<Drag | null>(null)
  const refs = useRef(new Map<string, HTMLLIElement>())
  const subRef = useRef<HTMLDivElement>(null)
  const justDragged = useRef(false)

  const onPointerDown = (e: React.PointerEvent, id: string, from: number) => {
    if (e.button !== 0 || drag) return
    const startY = e.clientY
    // Os projetos somem no arrasto: as posições já descontam a altura deles.
    const extra = subRef.current?.offsetHeight ?? 0
    const dono = sorted.findIndex((i) => sub?.[i.id])
    const tops = sorted.map((i, n) => refs.current.get(i.id)!.getBoundingClientRect().top - (extra && n > dono ? extra : 0))
    const step = tops.length > 1 ? Math.min(...tops.slice(1).map((t, n) => t - tops[n])) : refs.current.get(id)!.offsetHeight
    const desloca = extra && from > dono ? extra : 0
    let current: Drag | null = null
    const onMove = (ev: PointerEvent) => {
      const dy = ev.clientY - startY
      // Alguns pixels de folga: um clique com a mão tremendo continua sendo clique.
      if (!current && Math.abs(dy) < 4) return
      const to = Math.max(0, Math.min(tops.length - 1, Math.round(from + dy / step)))
      current = { id, from, to, dy, step, tops, dropping: false, extra: desloca }
      setDrag(current)
    }
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      if (!current) return
      justDragged.current = true
      const done = current
      // Desliza até a vaga e só então grava a ordem, para não pular.
      setDrag({ ...done, dy: done.tops[done.to] - done.tops[done.from], dropping: true })
      setTimeout(() => {
        if (done.to !== done.from) move(done.id, sorted[done.to].id)
        setDrag(null)
        justDragged.current = false
      }, 200)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
  }

  const styleFor = (id: string, index: number): React.CSSProperties | undefined => {
    if (!drag) return undefined
    if (id === drag.id)
      return {
        transform: `translateY(${drag.dropping ? drag.dy : drag.dy + drag.extra}px) scale(${drag.dropping ? 1 : 1.02})`,
        transition: drag.dropping ? `${EASE}, box-shadow 200ms` : 'box-shadow 200ms',
        zIndex: 10,
        boxShadow: drag.dropping ? 'none' : '0 6px 16px -6px rgb(0 0 0 / 0.18)',
        borderRadius: 8,
        background: 'var(--sidebar)',
        cursor: 'grabbing',
      }
    const shift = drag.from < drag.to && index > drag.from && index <= drag.to ? -drag.step : drag.from > drag.to && index < drag.from && index >= drag.to ? drag.step : 0
    return { transform: `translateY(${shift}px)`, transition: EASE }
  }

  return (
    <SidebarMenu className={cn(drag && 'select-none')}>
      {sorted.map((item, index) => (
        <SidebarMenuItem
          key={item.id}
          ref={(el) => {
            if (el) refs.current.set(item.id, el)
            else refs.current.delete(item.id)
          }}
          style={styleFor(item.id, index)}
          onPointerDown={(e) => onPointerDown(e, item.id, index)}
          onClickCapture={(e) => {
            if (!justDragged.current) return
            e.preventDefault()
            e.stopPropagation()
          }}
        >
          <AbrirEm path={item.to}>
            <NavLink to={item.to} end={item.end} draggable={false} onClick={(e) => cliqueEspecial(e, item.to)}>
              {({ isActive }) => (
                <SidebarMenuButton isActive={isActive} tooltip={item.label}>
                  <item.icon />
                  <span>{item.label}</span>
                  {!!item.count && <span className="ml-auto text-[12px] text-muted-foreground tabular-nums">{item.count}</span>}
                  {!!sub?.[item.id] && <ChevronDown className="ml-auto size-4! text-muted-foreground" />}
                </SidebarMenuButton>
              )}
            </NavLink>
          </AbrirEm>
          {!drag && sub?.[item.id] && (
            <div ref={subRef} onPointerDown={(e) => e.stopPropagation()}>
              {sub[item.id]}
            </div>
          )}
        </SidebarMenuItem>
      ))}
    </SidebarMenu>
  )
}

function GlobalNav() {
  const { pathname } = useLocation()
  const { user } = useAuth()
  const { unread, items } = useNotifications()
  const [mail, setMail] = useState(0)
  // O daemon avisa pelo canal de notificações quando a caixa muda; a lista nova é o sinal para reler.
  useEffect(() => {
    api<{ unread: number }>('/email/nao-lidos')
      .then((r) => setMail(r.unread))
      .catch(() => {})
  }, [items])
  const [busca, setBusca] = useState(false)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Só ⌘: Ctrl+K apaga a linha no terminal da Oficina.
      if (!e.metaKey || e.key.toLowerCase() !== 'k') return
      e.preventDefault()
      setBusca(true)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  const nav: NavItem[] = [
    { id: 'inicio', to: '/', end: true, icon: Sparkles, label: 'david' },
    { id: 'demandas', to: '/demandas', icon: FolderKanban, label: 'Demandas' },
    { id: 'terminais', to: '/terminais', icon: SquareTerminal, label: 'Oficina' },
    { id: 'tutoriais', to: '/tutoriais', icon: BookOpen, label: 'Tutoriais' },
    { id: 'quadro', to: '/quadro', icon: Shapes, label: 'Quadro' },
    { id: 'email', to: '/email', icon: Mail, label: 'E-mail', count: mail },
    { id: 'notificacoes', to: '/notificacoes', icon: Bell, label: 'Notificações', count: unread },
    { id: 'memoria', to: '/memoria', icon: Brain, label: 'Memória' },
    { id: 'conexoes', to: '/conexoes', icon: Plug, label: 'Conexões' },
    ...(user.admin ? [{ id: 'usuarios', to: '/usuarios', icon: Users, label: 'Usuários' }] : []),
  ]
  return (
    <SidebarGroup className="gap-3">
      <button
        type="button"
        onClick={() => setBusca(true)}
        title="Buscar (⌘K)"
        className="flex h-10 items-center gap-2.5 rounded-xl border border-sidebar-border bg-background px-3 text-[14px] text-faint shadow-[0_1px_2px_rgb(0_0_0/0.03)] hover:text-muted-foreground"
      >
        <Search className="size-4 shrink-0" />
        <span className="flex-1 text-left">Buscar…</span>
        <span className="font-mono text-[12px]">⌘K</span>
      </button>
      <Busca open={busca} onOpenChange={setBusca} paginas={nav.map((i) => ({ to: i.to, label: i.label, icon: <i.icon /> }))} />
      <SidebarGroupContent>
        <SortableMenu storageKey={GLOBAL_MENU} items={nav} sub={pathname.startsWith('/terminais') ? { terminais: <ProjetosDaOficina /> } : undefined} />
      </SidebarGroupContent>
    </SidebarGroup>
  )
}

// Botão direito em qualquer item do menu: abrir aqui, ao lado ou numa janela.
function AbrirEm({ path, children, extra }: { path: string; children: ReactNode; extra?: ReactNode }) {
  const navigate = useNavigate()
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent className="w-60">
        <ContextMenuItem onSelect={() => navigate(path)}>Abrir aqui</ContextMenuItem>
        <ContextMenuItem onSelect={() => abrirAoLado(path)}>
          <Columns2 />
          Abrir ao lado
          <span className="ml-auto font-mono text-[11.5px] text-faint">⌘ clique</span>
        </ContextMenuItem>
        <ContextMenuItem onSelect={() => abrirJanela(path)}>
          <PictureInPicture2 />
          Abrir em nova janela
          <span className="ml-auto font-mono text-[11.5px] text-faint">⌥⌘ clique</span>
        </ContextMenuItem>
        {extra}
      </ContextMenuContent>
    </ContextMenu>
  )
}

// Projetos da Oficina como subitens do menu, no lugar do antigo trilho de letras.
function ProjetosDaOficina() {
  const navigate = useNavigate()
  const atual = useProjetoAtual()
  const { todos, projetos, rodando, esperando } = useProjetos()
  const [adicionar, setAdicionar] = useState(false)
  return (
    <div className="relative mt-0.5 mb-1 ml-[22px] flex flex-col gap-px border-l border-sidebar-border pl-2">
      {projetos.map((p) => {
        const { cor, Icone, escolhido } = aparencia(p.folder)
        const path = `/terminais?p=${encodeURIComponent(p.folder)}`
        const n = rodando(p.folder)
        const ativo = p.folder === atual
        return (
          <AbrirEm
            key={p.folder}
            path={path}
            extra={
              <>
                <ContextMenuSeparator />
                <ContextMenuItem onSelect={() => sortear(p.folder, 'cor')}>
                  <Palette />
                  Sortear cor
                </ContextMenuItem>
                <ContextMenuItem onSelect={() => sortear(p.folder, 'icone')}>
                  <Dices />
                  Sortear ícone
                </ContextMenuItem>
                {escolhido && (
                  <ContextMenuItem onSelect={() => salvarVisual(p.folder, null)}>
                    <CaseSensitive />
                    Voltar ao padrão
                  </ContextMenuItem>
                )}
                <ContextMenuSeparator />
                <ContextMenuItem disabled={n > 0} onSelect={() => ocultar(p.folder, true)}>
                  <X />
                  {n > 0 ? 'Feche os temas para remover' : 'Remover da lista'}
                </ContextMenuItem>
              </>
            }
          >
            <button
              type="button"
              title={p.path}
              onClick={(e) => cliqueEspecial(e, path) || navigate(path)}
              className={cn(
                'flex h-8 items-center gap-2.5 rounded-[10px] px-2.5 text-left text-[13.5px] text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-foreground',
                ativo && 'bg-sidebar-accent font-semibold text-sidebar-foreground',
              )}
            >
              <span className="flex size-4 shrink-0 items-center justify-center">{Icone ? <Icone className={cn('size-3.5', cor.text)} strokeWidth={2.4} /> : <span className={cn('size-2 rounded-full', cor.dot)} />}</span>
              <span className="min-w-0 flex-1 truncate">{p.name}</span>
              {esperando(p.folder) && <span className="size-2 shrink-0 rounded-full bg-amber-500" title="Algum tema espera você" />}
              {n > 0 && (
                <span className="flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-full bg-green-100 px-1 text-[11px] font-semibold text-green-700 tabular-nums dark:bg-green-500/20 dark:text-green-300">
                  {n}
                </span>
              )}
            </button>
          </AbrirEm>
        )
      })}
      <button
        type="button"
        onClick={() => setAdicionar(true)}
        className="flex h-8 items-center gap-2.5 rounded-[10px] px-2.5 text-left text-[13.5px] text-faint hover:bg-sidebar-accent hover:text-muted-foreground"
      >
        <Plus className="size-4 shrink-0" />
        Adicionar projeto
      </button>
      {adicionar && (
        <AddProjectDialog
          removed={todos.filter((p) => !projetos.includes(p))}
          onClose={() => setAdicionar(false)}
          onAdded={(folder) => {
            setAdicionar(false)
            ocultar(folder, false)
            recarregarTerminais().then(() => navigate(`/terminais?p=${encodeURIComponent(folder)}`))
          }}
        />
      )}
    </div>
  )
}

function Account() {
  const { user, refresh } = useAuth()
  const logout = () => api('/auth/logout', { method: 'POST' }).then(refresh)

  return (
    <div className="flex items-center gap-2.5 rounded-[14px] border border-sidebar-border bg-background p-2.5 shadow-[0_1px_2px_rgb(0_0_0/0.03)]">
      <Link to="/conta" className="flex min-w-0 flex-1 items-center gap-2.5">
        <div className="flex size-[34px] shrink-0 items-center justify-center rounded-full bg-foreground text-[13px] font-semibold text-background">
          {user.name
            .split(' ')
            .filter(Boolean)
            .slice(0, 2)
            .map((p) => p[0]?.toUpperCase())
            .join('')}
        </div>
        <div className="flex min-w-0 flex-col">
          <span className="truncate text-[14px] font-semibold">{user.name}</span>
          <DaemonStatus />
        </div>
      </Link>
      <ThemeMenu />
      <button type="button" aria-label="Sair" title="Sair" onClick={logout} className="text-muted-foreground hover:text-foreground">
        <LogOut className="size-4" />
      </button>
    </div>
  )
}

const themeIcon = { light: Sun, dark: Moon, system: Monitor }

function ThemeMenu() {
  const [theme, setThemeState] = useState(getTheme)
  const Icon = themeIcon[theme]

  return (
    <DropdownMenu>
      <DropdownMenuTrigger aria-label="Aparência" title="Aparência" className="text-muted-foreground outline-none hover:text-foreground">
        <Icon className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="end" className="w-36">
        <DropdownMenuRadioGroup
          value={theme}
          onValueChange={(v) => {
            setTheme(v as Theme)
            setThemeState(v as Theme)
          }}
        >
          <DropdownMenuRadioItem value="light">Claro</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="dark">Escuro</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="system">Sistema</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function DaemonStatus() {
  const [ok, setOk] = useState<boolean | null>(null)

  useEffect(() => {
    fetch('/api/health')
      .then((r) => setOk(r.ok))
      .catch(() => setOk(false))
  }, [])

  return (
    <span className="flex items-center gap-1.5 text-[12.5px] text-muted-foreground">
      <span className={cn('size-[7px] shrink-0 rounded-full', ok === null ? 'bg-line-strong' : ok ? 'bg-green-500' : 'bg-red-500')} />
      <span className="truncate">{ok === false ? 'fora do ar' : 'conectado'}</span>
    </span>
  )
}
