import { Fragment, useState, type ReactNode } from 'react'
import { ArrowLeftRight, ChevronRight, MoreHorizontal, PictureInPicture2, Pin, PinOff, X } from 'lucide-react'
import { Link, useLocation } from 'react-router'
import { SidebarTrigger } from '@/components/ui/sidebar'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useIsMobile } from '@/hooks/use-mobile'
import { useNotifications } from '@/lib/notifications'
import { UsageButton } from '@/components/usage'
import { NotificationsButton } from '@/components/notifications'
import { cn } from '@/lib/utils'
import { avisarJanelaDeCima, destacada, naJanela, noLado, ponteJanela } from '@/lib/painel'

export function Topbar({ crumbs, actions }: { crumbs: string[]; actions?: ReactNode }) {
  // O primeiro nome volta à lista da seção (ex.: de um quadro para /quadro); sem menu, é o único caminho de volta.
  const { pathname } = useLocation()
  const raiz = '/' + (pathname.split('/')[1] ?? '')
  const voltar = crumbs.length > 1 && pathname !== raiz ? raiz : null
  const mobile = useIsMobile()
  // No celular fica preso no topo, com fundo: sem isso, o iOS 27 desfoca o começo da página.
  return (
    <header data-topbar className="@container/topbar flex h-12 shrink-0 items-center gap-3 border-b border-sidebar-border px-3 max-md:sticky max-md:top-0 max-md:z-20 max-md:bg-background">
      {!destacada && <SidebarTrigger className="text-muted-foreground" />}
      {/* Apertado, os nomes do caminho encolhem antes dos botões; os do começo, primeiro. */}
      <nav className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden whitespace-nowrap text-muted-foreground">
        {crumbs.map((c, i) => (
          <Fragment key={c}>
            {i > 0 && <ChevronRight className={cn('size-4 shrink-0 text-faint', !(i === 1 && voltar) && '@max-md/topbar:hidden')} />}
            {i === 0 && voltar ? (
              <Link to={voltar} className="min-w-[3.5rem] shrink-[3] truncate hover:text-foreground">
                {c}
              </Link>
            ) : (
              <span className={i === crumbs.length - 1 ? 'min-w-[3rem] truncate font-medium text-foreground' : 'min-w-0 shrink-[3] truncate @max-md/topbar:hidden'}>{c}</span>
            )}
          </Fragment>
        ))}
      </nav>
      {mobile && !destacada ? (
        <MenuDoTopo actions={actions} />
      ) : (
      <div className="flex shrink-0 items-center gap-2 whitespace-nowrap">
        {!destacada && <UsageButton />}
        {!destacada && <NotificationsButton />}
        {actions}
        {noLado && <ControlesDoLado />}
        {naJanela && ponteJanela && <FixarNoTopo />}
      </div>
      )}
    </header>
  )
}

// No celular os botões do topo ficam num menu, um por linha e com nome. Ele continua montado ao fechar,
// senão o diálogo que um botão abriu sumiria junto.
function MenuDoTopo({ actions }: { actions?: ReactNode }) {
  const [open, setOpen] = useState(false)
  const { unread } = useNotifications()
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="icon-sm" variant="ghost" aria-label="Mais opções" className="relative shrink-0 text-muted-foreground">
          <MoreHorizontal />
          {unread > 0 && <span className="absolute top-1 right-1 size-2 rounded-full bg-primary" />}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        forceMount
        align="end"
        className="flex w-auto min-w-[220px] max-w-[calc(100vw-24px)] flex-col items-stretch gap-1.5 p-2 data-[state=closed]:hidden [&_[data-slot=button]]:justify-start [&_[data-slot=tabs]]:self-start [&>div]:flex-col [&>div]:items-stretch [&_button[aria-label]:not(:has(>span:not(.absolute)))]:after:content-[attr(aria-label)] [&_button[aria-label]]:w-full [&_button[aria-label]]:justify-start [&_button[aria-label]]:gap-2 [&_button[aria-label]]:px-3 [&_button[aria-label]]:text-sm"
        // Botão que abre outro menu deixa este aberto; os demais fecham ao clicar.
        onClick={(e) => {
          const alvo = (e.target as HTMLElement).closest('button, a')
          if (alvo && alvo.getAttribute('aria-haspopup') !== 'menu') setOpen(false)
        }}
      >
        {actions}
        <UsageButton />
        <NotificationsButton />
      </PopoverContent>
    </Popover>
  )
}

export function ControlesDoLado({ className }: { className?: string }) {
  const aqui = () => location.pathname + location.search
  return (
    <span className={cn('flex items-center gap-0.5 border-l pl-2 text-muted-foreground', className)}>
      <Button size="icon-sm" variant="ghost" title="Trocar de lado" aria-label="Trocar de lado" onClick={() => avisarJanelaDeCima('trocar', aqui())}>
        <ArrowLeftRight />
      </Button>
      <Button size="icon-sm" variant="ghost" title="Abrir em nova janela" aria-label="Abrir em nova janela" onClick={() => avisarJanelaDeCima('janela', aqui())}>
        <PictureInPicture2 />
      </Button>
      <Button size="icon-sm" variant="ghost" title="Fechar este lado" aria-label="Fechar este lado" onClick={() => avisarJanelaDeCima('fechar')}>
        <X />
      </Button>
    </span>
  )
}

export function FixarNoTopo({ className }: { className?: string }) {
  const [fixa, setFixa] = useState(false)
  return (
    <Button
      size="sm"
      variant={fixa ? 'secondary' : 'ghost'}
      className={cn('text-muted-foreground', className)}
      title={fixa ? 'Deixar de ficar por cima das outras janelas' : 'Manter esta janela por cima das outras'}
      onClick={() => {
        ponteJanela!.fixar(!fixa)
        setFixa(!fixa)
      }}
    >
      {fixa ? <PinOff /> : <Pin />}
      {fixa ? 'Sempre no topo' : 'Fixar'}
    </Button>
  )
}
