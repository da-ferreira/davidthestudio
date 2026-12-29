import { useEffect, useRef, useState } from 'react'
import { Outlet, useLocation, useNavigate } from 'react-router'
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar'
import { TooltipProvider } from '@/components/ui/tooltip'
import { AppSidebar, firstMenuPage, MENU_LARGURA } from '@/components/app-sidebar'
import { ErrorBoundary } from '@/components/error-boundary'
import { NotificationsProvider } from '@/lib/notifications'
import { useLousaMontador } from '@/lib/lousa'
import { navegador } from '@/lib/navegador'
import { cn } from '@/lib/utils'
import { contarUso, TELAS } from '@/lib/uso'
import { ABRIR_AO_LADO, abrirJanela, avisarJanelaDeCima, destacada, noLado, type MsgLado } from '@/lib/painel'

// No app do Mac quem monta os desenhos da IA é uma janela escondida (/lousa-montador); no navegador, a própria tela.
const inApp = navigator.userAgent.includes('Electron')

function Montador() {
  useLousaMontador()
  return null
}

export function Layout() {
  const navigate = useNavigate()
  const { pathname, search } = useLocation()
  // Item escolhido na janelinha do ícone no topo do Mac: o app traz esta janela e manda o link.
  useEffect(() => {
    const onOpen = (e: Event) => navigate((e as CustomEvent<string>).detail)
    window.addEventListener('studio-open', onOpen)
    return () => window.removeEventListener('studio-open', onOpen)
  }, [navigate])

  // O Claude abriu uma página no navegador do studio: a Oficina mostra o navegador, venha de onde vier.
  useEffect(() => navegador?.onRevelar(() => navigate('/terminais?nav=1')), [navigate])

  // Ao abrir o app, começa no primeiro item do menu, não sempre em Workspaces.
  useEffect(() => {
    if (!destacada && pathname === '/' && firstMenuPage() !== '/') navigate(firstMenuPage(), { replace: true })
  }, [])

  const tela = TELAS[pathname.split('/')[1] ?? '']
  useEffect(() => {
    if (tela) contarUso('tela', tela)
  }, [tela])

  // O lado conta à janela de cima onde está, para trocar de lado e voltar ao reabrir.
  useEffect(() => {
    if (noLado) avisarJanelaDeCima('caminho', pathname + search)
  }, [pathname, search])

  if (destacada)
    return (
      <TooltipProvider>
        <NotificationsProvider>
          <SidebarProvider defaultOpen={false}>
            <SidebarInset className="min-w-0">
              <ErrorBoundary resetKey={pathname}>
                <Outlet />
              </ErrorBoundary>
            </SidebarInset>
          </SidebarProvider>
        </NotificationsProvider>
      </TooltipProvider>
    )

  return (
    <TooltipProvider>
      <NotificationsProvider>
        {/* O menu volta como a pessoa deixou (aberto ou só ícones); o shadcn grava no cookie mas não lê. */}
        <SidebarProvider defaultOpen={!document.cookie.includes('sidebar_state=false')} style={{ '--sidebar-width': `${Number(localStorage.getItem(MENU_LARGURA)) || 264}px` } as React.CSSProperties}>
          <AppSidebar />
          <SidebarInset className="min-w-0 flex-row">
            <div data-principal className="flex min-w-0 flex-1 flex-col">
              <ErrorBoundary resetKey={pathname}>
                <Outlet />
              </ErrorBoundary>
            </div>
            <Lado />
          </SidebarInset>
          {!inApp && <Montador />}
        </SidebarProvider>
      </NotificationsProvider>
    </TooltipProvider>
  )
}

const LADO = 'studio.lado'
const LADO_LARGURA = 'studio.lado.largura'
const MIN = 360

// Segunda tela ao lado da principal, num iframe do próprio studio (roteador e estado separados).
function Lado() {
  const navigate = useNavigate()
  const { pathname, search } = useLocation()
  const [inicial, setInicial] = useState<{ path: string; n: number } | null>(() => {
    const p = localStorage.getItem(LADO)
    return p ? { path: p, n: 0 } : null
  })
  const [largura, setLargura] = useState(() => Number(localStorage.getItem(LADO_LARGURA)) || Math.round(window.innerWidth * 0.42))
  const [arrastando, setArrastando] = useState(false)
  const atual = useRef(inicial?.path ?? '')
  // Oficina ao lado é o cartão preto do terminal: a borda acompanha.
  const [oficina, setOficina] = useState(() => !!inicial?.path.startsWith('/terminais'))
  const principal = useRef('')
  useEffect(() => {
    principal.current = pathname + search
  }, [pathname, search])

  const abrir = (path: string) => {
    atual.current = path
    setOficina(path.startsWith('/terminais'))
    localStorage.setItem(LADO, path)
    setInicial((cur) => ({ path, n: (cur?.n ?? 0) + 1 }))
  }
  const fechar = () => {
    localStorage.removeItem(LADO)
    setInicial(null)
  }

  useEffect(() => {
    const onAbrir = (e: Event) => abrir((e as CustomEvent<string>).detail)
    const onMsg = (e: MessageEvent<MsgLado>) => {
      if (e.origin !== location.origin || !e.data?.studioLado) return
      const { studioLado: op, path } = e.data
      if (op === 'caminho' && path) {
        atual.current = path
    setOficina(path.startsWith('/terminais'))
        localStorage.setItem(LADO, path)
      } else if (op === 'fechar') fechar()
      else if (op === 'abrir' && path) abrir(path)
      else if (op === 'janela' && path) {
        abrirJanela(path)
        fechar()
      } else if (op === 'trocar' && path) {
        const antes = principal.current
        navigate(path)
        abrir(antes)
      }
    }
    window.addEventListener(ABRIR_AO_LADO, onAbrir)
    window.addEventListener('message', onMsg)
    return () => {
      window.removeEventListener(ABRIR_AO_LADO, onAbrir)
      window.removeEventListener('message', onMsg)
    }
  }, [navigate])

  useEffect(() => {
    if (!inicial) return
    const html = document.documentElement
    // O lado ocupa a largura dele mais a margem de 8 px em volta dos cartões.
    html.style.setProperty('--lado-largura', `${largura + 8}px`)
    html.dataset.lado = ''
    return () => {
      html.style.removeProperty('--lado-largura')
      delete html.dataset.lado
    }
  }, [inicial, largura])

  if (!inicial) return null

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    e.preventDefault()
    const startX = e.clientX
    const startW = largura
    const max = () => window.innerWidth - 420
    setArrastando(true)
    document.body.style.cursor = 'col-resize'
    let w = startW
    const move = (ev: PointerEvent) => {
      w = Math.round(Math.min(max(), Math.max(MIN, startW - (ev.clientX - startX))))
      setLargura(w)
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      document.body.style.cursor = ''
      setArrastando(false)
      localStorage.setItem(LADO_LARGURA, String(w))
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  return (
    <div className="relative flex shrink-0" style={{ width: largura }}>
      <div
        onPointerDown={onPointerDown}
        title="Arraste para mudar a largura"
        className="absolute inset-y-0 -left-2 z-20 w-2 cursor-col-resize after:absolute after:top-1/2 after:left-1/2 after:h-9 after:w-1 after:-translate-x-1/2 after:-translate-y-1/2 after:rounded-full after:bg-line-strong after:transition-colors hover:after:bg-muted-foreground"
      />
      <div className={cn('flex size-full overflow-hidden rounded-[14px] border', oficina ? 'border-black bg-black' : 'border-sidebar-border bg-background')}>
      {/* Sem isto o iframe engole o ponteiro e o arrasto para no meio. */}
        <iframe key={inicial.n} src={inicial.path} title="Tela ao lado" className={arrastando ? 'pointer-events-none size-full' : 'size-full'} />
      </div>
    </div>
  )
}
