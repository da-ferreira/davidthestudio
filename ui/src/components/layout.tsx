import { useEffect } from 'react'
import { Outlet, useLocation, useNavigate } from 'react-router'
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar'
import { TooltipProvider } from '@/components/ui/tooltip'
import { AppSidebar, firstMenuPage } from '@/components/app-sidebar'
import { ChatBubble } from '@/components/chat-bubble'
import { ErrorBoundary } from '@/components/error-boundary'
import { NotificationsProvider } from '@/lib/notifications'
import { useLousaMontador } from '@/lib/lousa'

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

  // Ao abrir o app, começa no primeiro item do menu, não sempre em Workspaces.
  useEffect(() => {
    if (pathname === '/' && firstMenuPage() !== '/') navigate(firstMenuPage(), { replace: true })
  }, [])

  return (
    <TooltipProvider>
      <NotificationsProvider>
        <SidebarProvider>
          <AppSidebar />
          <SidebarInset className="min-w-0">
            <ErrorBoundary resetKey={pathname}>
              <Outlet />
            </ErrorBoundary>
          </SidebarInset>
          <ChatBubble />
          {!inApp && <Montador />}
        </SidebarProvider>
      </NotificationsProvider>
    </TooltipProvider>
  )
}
