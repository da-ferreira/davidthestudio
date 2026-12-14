import { Fragment, useState, type ReactNode } from 'react'
import { ArrowLeftRight, ChevronRight, PictureInPicture2, Pin, PinOff, X } from 'lucide-react'
import { SidebarTrigger } from '@/components/ui/sidebar'
import { Button } from '@/components/ui/button'
import { UsageButton } from '@/components/usage'
import { NotificationsButton } from '@/components/notifications'
import { avisarJanelaDeCima, destacada, naJanela, noLado, ponteJanela } from '@/lib/painel'

export function Topbar({ crumbs, actions }: { crumbs: string[]; actions?: ReactNode }) {
  return (
    <header data-topbar className="flex h-12 shrink-0 items-center gap-3 border-b border-sidebar-border px-3">
      {!destacada && <SidebarTrigger className="text-muted-foreground" />}
      <nav className="flex min-w-0 items-center gap-2 whitespace-nowrap text-muted-foreground">
        {crumbs.map((c, i) => (
          <Fragment key={c}>
            {i > 0 && <ChevronRight className="size-4 text-faint" />}
            <span className={i === crumbs.length - 1 ? 'truncate font-medium text-foreground' : 'shrink-0'}>{c}</span>
          </Fragment>
        ))}
      </nav>
      <div className="ml-auto flex shrink-0 items-center gap-2 whitespace-nowrap">
        {!destacada && <UsageButton />}
        {!destacada && <NotificationsButton />}
        {actions}
        {noLado && <ControlesDoLado />}
        {naJanela && ponteJanela && <FixarNoTopo />}
      </div>
    </header>
  )
}

function ControlesDoLado() {
  const aqui = () => location.pathname + location.search
  return (
    <span className="flex items-center gap-0.5 border-l pl-2 text-muted-foreground">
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

function FixarNoTopo() {
  const [fixa, setFixa] = useState(false)
  return (
    <Button
      size="sm"
      variant={fixa ? 'secondary' : 'ghost'}
      className="text-muted-foreground"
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
