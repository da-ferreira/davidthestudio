import { useEffect } from 'react'
import { Outlet, useLocation, useNavigate } from 'react-router'
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar'
import { TooltipProvider } from '@/components/ui/tooltip'
import { AppSidebar, firstMenuPage, MENU_LARGURA } from '@/components/app-sidebar'
import { ErrorBoundary } from '@/components/error-boundary'
import { NotificationsProvider } from '@/lib/notifications'
import { useLousaMontador } from '@/lib/lousa'
import { navegador } from '@/lib/navegador'

// No app do Mac quem monta os desenhos da IA é uma janela escondida (/lousa-montador); no navegador, a própria tela.
const inApp = navigator.userAgent.includes('Electron')

function Montador() {
  useLousaMontador()
  return null
}

export function Layout() {
  const navigate = useNavigate()
  const { pathname } = useLocation()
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
    if (pathname === '/' && firstMenuPage() !== '/') navigate(firstMenuPage(), { replace: true })
  }, [])

  return (
    <TooltipProvider>
      <NotificationsProvider>
        {/* O menu volta como a pessoa deixou (aberto ou só ícones); o shadcn grava no cookie mas não lê. */}
        <SidebarProvider defaultOpen={!document.cookie.includes('sidebar_state=false')} style={{ '--sidebar-width': `${Number(localStorage.getItem(MENU_LARGURA)) || 264}px` } as React.CSSProperties}>
          <AppSidebar />
          <SidebarInset className="min-w-0">
            <ErrorBoundary resetKey={pathname}>
              <Outlet />
            </ErrorBoundary>
          </SidebarInset>
          {!inApp && <Montador />}
        </SidebarProvider>
      </NotificationsProvider>
    </TooltipProvider>
  )
}
