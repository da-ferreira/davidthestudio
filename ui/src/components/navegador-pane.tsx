import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, ExternalLink, Globe, Loader2, Lock, Plus, RotateCw, SquareTerminal, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { navegador, useNavEstado } from '@/lib/navegador'
import { cn } from '@/lib/utils'

// Navegador em tela cheia na Oficina. A página é uma view nativa do app desenhada sobre a div "area";
// por isso nada da tela pode ficar por cima dela, e a atividade do Claude vai numa faixa embaixo.
export function NavegadorPane({ onTerminal }: { onTerminal: () => void }) {
  const estado = useNavEstado()
  const area = useRef<HTMLDivElement>(null)
  const [url, setUrl] = useState('')
  const [editing, setEditing] = useState(false)
  const atual = estado?.tabs.find((t) => t.id === estado.ativa)

  useEffect(() => {
    if (!editing) setUrl(atual?.url && atual.url !== 'about:blank' ? atual.url : '')
  }, [atual?.url, editing])

  useLayoutEffect(() => {
    const el = area.current
    if (!el || !navegador) return
    const send = () => {
      const r = el.getBoundingClientRect()
      navegador!.layout({ visivel: true, area: { x: r.x, y: r.y, width: r.width, height: r.height } })
    }
    send()
    const ro = new ResizeObserver(send)
    ro.observe(el)
    window.addEventListener('resize', send)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', send)
      navegador!.layout({ visivel: false })
    }
  }, [])

  if (!navegador)
    return (
      <div className="m-auto flex max-w-sm flex-col items-center gap-2 text-center text-muted-foreground">
        <Globe className="size-6 text-faint" />O navegador do studio só existe no app do Mac.
      </div>
    )

  const ir = () => {
    if (!url.trim()) return
    setEditing(false)
    navegador!.acao(estado?.tabs.length ? 'ir' : 'nova', url.trim())
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-1.5 bg-surface px-3 pt-2">
        {estado?.tabs.map((t) => (
          <div
            key={t.id}
            className={cn('group flex h-9 w-[220px] min-w-0 items-center gap-2 rounded-xl px-3 text-[13px]', t.id === estado.ativa ? 'border bg-background font-semibold shadow-[0_1px_2px_rgb(0_0_0/0.04)]' : 'text-muted-foreground hover:bg-muted')}
          >
            <button type="button" className="flex min-w-0 flex-1 items-center gap-2" onClick={() => navegador!.acao('selecionar', t.id)}>
              {t.loading ? <Loader2 className="size-3.5 shrink-0 animate-spin" /> : <Globe className="size-3.5 shrink-0" />}
              <span className="truncate">{t.title}</span>
            </button>
            <button type="button" aria-label="Fechar aba" className="shrink-0 text-faint hover:text-foreground" onClick={() => navegador!.acao('fechar', t.id)}>
              <X className="size-3.5" />
            </button>
          </div>
        ))}
        <Button size="icon-sm" variant="ghost" aria-label="Nova aba" onClick={() => navegador!.acao('nova')}>
          <Plus />
        </Button>
      </div>
      <div className="flex shrink-0 items-center gap-2 border-b px-3 py-2">
        <Button size="icon-sm" variant="ghost" aria-label="Voltar" disabled={!estado?.voltar} onClick={() => navegador!.acao('voltar')}>
          <ArrowLeft />
        </Button>
        <Button size="icon-sm" variant="ghost" aria-label="Avançar" disabled={!estado?.avancar} onClick={() => navegador!.acao('avancar')}>
          <ArrowRight />
        </Button>
        <Button size="icon-sm" variant="ghost" aria-label="Recarregar" disabled={!atual} onClick={() => navegador!.acao('recarregar')}>
          <RotateCw />
        </Button>
        <div className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-full bg-muted px-3.5">
          <Lock className="size-3.5 shrink-0 text-muted-foreground" />
          <input
            value={url}
            onFocus={(e) => {
              setEditing(true)
              e.target.select()
            }}
            onBlur={() => setEditing(false)}
            onChange={(e) => setUrl(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && ir()}
            placeholder="Digite um endereço"
            className="min-w-0 flex-1 bg-transparent font-mono text-[13.5px] outline-none placeholder:font-sans placeholder:text-muted-foreground"
          />
        </div>
        {estado?.agente && (
          <span className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full bg-violet-500/10 px-3 text-[12.5px] font-semibold text-violet-700 dark:text-violet-300">
            <span className="size-1.5 animate-pulse rounded-full bg-violet-500" />
            Claude no controle
          </span>
        )}
        <Button size="icon-sm" variant="ghost" aria-label="Abrir no navegador do Mac" title="Abrir no navegador do Mac" disabled={!atual} onClick={() => navegador!.acao('externo')}>
          <ExternalLink />
        </Button>
      </div>
      <div ref={area} className="relative min-h-0 flex-1 bg-surface">
        {!estado?.tabs.length && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-center text-muted-foreground">
            <Globe className="size-6 text-faint" />
            Digite um endereço acima, ou peça ao Claude para abrir uma página.
            <span className="text-[13px] text-faint">Os logins daqui ficam separados do seu Chrome.</span>
          </div>
        )}
      </div>
      <div className="flex h-11 shrink-0 items-center gap-3 border-t px-3 text-[13px]">
        <span className={cn('size-2 shrink-0 rounded-full', estado?.agente ? 'animate-pulse bg-violet-500' : 'bg-line-strong')} />
        <span className="min-w-0 flex-1 truncate text-muted-foreground">
          {estado?.log.length ? `Claude ${estado.log.slice(-3).join(' · ')}` : 'O Claude ainda não usou o navegador.'}
        </span>
        {!!estado?.erros && <span className="shrink-0 rounded-full bg-danger-soft px-2.5 py-0.5 text-[12px] font-semibold text-danger">{estado.erros} erro(s) no console</span>}
        <Button size="sm" variant="outline" onClick={onTerminal}>
          <SquareTerminal />
          Ver terminal
        </Button>
      </div>
    </div>
  )
}
