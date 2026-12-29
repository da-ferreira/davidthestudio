import { useState } from 'react'
import type { StudioNotification } from '@studio/shared'
import { Button } from '@/components/ui/button'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Topbar } from '@/components/topbar'
import { NotificationRow } from '@/components/notifications'
import { useNotifications } from '@/lib/notifications'
import { Cachorro } from '@/components/cachorro'
import { precisaInstalar, usePush } from '@/lib/push'

type Filter = 'todas' | 'nao-lidas' | StudioNotification['source']

export function Notificacoes() {
  const { items, unread, markRead, open, permission, askPermission } = useNotifications()
  const [filter, setFilter] = useState<Filter>('todas')
  const push = usePush()
  const caixa = 'flex max-w-[860px] flex-wrap items-center gap-3 rounded-[14px] border border-line px-5 py-3.5'
  const shown = items.filter((n) => (filter === 'todas' ? true : filter === 'nao-lidas' ? !n.read : n.source === filter))

  return (
    <>
      <Topbar crumbs={['Notificações']} />
      <div className="flex flex-1 flex-col gap-6 px-4 py-5 md:px-8 md:py-7">
        <div className="flex items-center gap-3">
          <div className="flex flex-col gap-1">
            <h1 className="text-[30px] font-semibold tracking-[-0.03em]">Notificações</h1>
            <span className="text-muted-foreground">Avisos do studio, do OpenProject e dos kanbans do GitHub num lugar só.</span>
          </div>
          {unread > 0 && (
            <Button size="sm" variant="outline" className="ml-auto" onClick={() => markRead()}>
              Marcar todas como lidas
            </Button>
          )}
        </div>
        {push.estado === 'desligado' && (
          <div className={caixa}>
            <span className="text-[13px] text-muted-foreground">Receba os avisos neste aparelho mesmo com o studio fechado: tema que terminou ou espera você, e-mail importante, demandas.</span>
            <Button size="sm" className="ml-auto" onClick={push.ligar}>
              Avisar neste aparelho
            </Button>
          </div>
        )}
        {push.estado === 'ligado' && (
          <div className={caixa}>
            <span className="text-[13px] text-muted-foreground">Este aparelho recebe os avisos, mesmo com o studio fechado.</span>
            <Button size="sm" variant="ghost" className="ml-auto text-muted-foreground" onClick={push.desligar}>
              Parar neste aparelho
            </Button>
          </div>
        )}
        {push.estado === 'bloqueado' && <span className="text-[13px] text-muted-foreground">Os avisos estão bloqueados para o studio neste aparelho; libere nos ajustes do navegador ou do sistema.</span>}
        {precisaInstalar && (
          <span className="text-[13px] text-muted-foreground">Para receber avisos no iPhone, instale o studio na tela de início: no Safari, Compartilhar → Adicionar à Tela de Início, e abra por lá.</span>
        )}
        {push.estado === 'indisponivel' && !precisaInstalar && permission === 'default' && (
          <div className="flex max-w-[860px] items-center gap-3 rounded-[14px] border border-line px-5 py-3.5">
            <span className="text-[13px] text-muted-foreground">Receba os avisos nas notificações do sistema mesmo com o studio em segundo plano.</span>
            <Button size="sm" className="ml-auto" onClick={askPermission}>
              Ativar
            </Button>
          </div>
        )}
        {push.estado === 'indisponivel' && permission === 'denied' && (
          <span className="text-[13px] text-muted-foreground">As notificações do sistema estão bloqueadas para o studio; libere nos ajustes do navegador ou do macOS.</span>
        )}
        <Tabs value={filter} onValueChange={(v) => setFilter(v as Filter)}>
          <TabsList>
            <TabsTrigger value="todas">Todas</TabsTrigger>
            <TabsTrigger value="nao-lidas">Não lidas{unread > 0 && ` · ${unread}`}</TabsTrigger>
            <TabsTrigger value="openproject">OpenProject</TabsTrigger>
            <TabsTrigger value="github">GitHub</TabsTrigger>
            <TabsTrigger value="email">E-mail</TabsTrigger>
            <TabsTrigger value="studio">Studio</TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="flex max-w-[860px] flex-col divide-y divide-line rounded-[14px] border border-line">
          {shown.length === 0 && (
            <div className="flex flex-col items-center gap-3 px-5 py-12 text-muted-foreground">
              <Cachorro traco gesto="curioso" className="size-14 opacity-70" />
              Nenhuma notificação
            </div>
          )}
          {shown.map((n) => (
            <button key={n.id} type="button" onClick={() => open(n)} className="px-5 py-3.5 text-left transition-colors hover:bg-surface">
              <NotificationRow n={n} />
            </button>
          ))}
        </div>
      </div>
    </>
  )
}
