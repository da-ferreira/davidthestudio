import { Fragment, useState, type ReactNode } from 'react'
import { ArrowLeftRight, ChevronRight, PictureInPicture2, Pin, PinOff, X } from 'lucide-react'
import { Link, useLocation } from 'react-router'
import { SidebarTrigger } from '@/components/ui/sidebar'
import { Button } from '@/components/ui/button'
import { UsageButton } from '@/components/usage'
import { NotificationsButton } from '@/components/notifications'
import { cn } from '@/lib/utils'
import { avisarJanelaDeCima, destacada, naJanela, noLado, ponteJanela } from '@/lib/painel'

export function Topbar({ crumbs, actions }: { crumbs: string[]; actions?: ReactNode }) {
  // O primeiro nome volta à lista da seção (ex.: de um quadro para /quadro); sem menu, é o único caminho de volta.
  const { pathname } = useLocation()
  const raiz = '/' + (pathname.split('/')[1] ?? '')
  const voltar = crumbs.length > 1 && pathname !== raiz ? raiz : null
  return (
    <header data-topbar className="@container/topbar flex h-12 shrink-0 items-center gap-3 border-b border-sidebar-border px-3">
      {!destacada && <SidebarTrigger className="text-muted-foreground" />}
      {/* Apertado, os nomes do caminho encolhem antes dos botões; os do começo, primeiro. */}
      <nav className="flex min-w-0 flex-1 items-center gap-2 whitespace-nowrap text-muted-foreground">
        {crumbs.map((c, i) => (
          <Fragment key={c}>
            {i > 0 && <ChevronRight className={cn('size-4 shrink-0 text-faint', !(i === 1 && voltar) && '@max-md/topbar:hidden')} />}
            {i === 0 && voltar ? (
              <Link to={voltar} className="min-w-0 shrink-[3] truncate hover:text-foreground">
                {c}
              </Link>
            ) : (
              <span className={i === crumbs.length - 1 ? 'min-w-[3rem] truncate font-medium text-foreground' : 'min-w-0 shrink-[3] truncate @max-md/topbar:hidden'}>{c}</span>
            )}
          </Fragment>
        ))}
      </nav>
      <div className="flex shrink-0 items-center gap-2 whitespace-nowrap">
        {!destacada && <UsageButton />}
        {!destacada && <NotificationsButton />}
        {actions}
        {noLado && <ControlesDoLado />}
        {naJanela && ponteJanela && <FixarNoTopo />}
      </div>
    </header>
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
