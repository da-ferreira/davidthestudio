import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { FileText, MessageSquare, Search, SquareTerminal } from 'lucide-react'
import type { DavidConversa, DemandaOrigem, DemandaPage, TerminalList } from '@studio/shared'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'

export type Pagina = { to: string; label: string; icon: ReactNode }
type Item = { key: string; icon: ReactNode; title: string; hint?: string; to: string }

const ORIGENS: DemandaOrigem[] = ['openproject', 'github']
const has = (s: string, q: string) => s.toLowerCase().includes(q.toLowerCase())

// ⌘K: pula para uma tela, um terminal da Oficina, uma conversa do david ou uma demanda.
export function Busca({ open, onOpenChange, paginas }: { open: boolean; onOpenChange: (o: boolean) => void; paginas: Pagina[] }) {
  const navigate = useNavigate()
  const [q, setQ] = useState('')
  const [terms, setTerms] = useState<TerminalList | null>(null)
  const [conversas, setConversas] = useState<DavidConversa[]>([])
  const [demandas, setDemandas] = useState<DemandaPage['items']>([])
  const [sel, setSel] = useState(0)
  const list = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    setQ('')
    setSel(0)
    api<TerminalList>('/terminais').then(setTerms, () => {})
    api<DavidConversa[]>('/david').then(setConversas, () => {})
  }, [open])

  const t = q.trim()
  useEffect(() => {
    if (t.length < 2) return setDemandas([])
    let stale = false
    const timer = setTimeout(() => {
      Promise.all(ORIGENS.map((origem) => api<DemandaPage>(`/demandas?${new URLSearchParams({ origem, q: t, escopo: 'todas', situacao: 'todas' })}`).catch(() => null))).then(
        (ps) => !stale && setDemandas(ps.flatMap((p) => p?.items ?? []).slice(0, 6)),
      )
    }, 250)
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [t])

  const nome = new Map(terms?.projects.map((p) => [p.folder, p.name]))
  const grupos: { title: string; items: Item[] }[] = [
    { title: 'Telas', items: paginas.filter((p) => !t || has(p.label, t)).map((p) => ({ key: p.to, icon: p.icon, title: p.label, to: p.to })) },
    {
      title: 'Terminais',
      items: (terms?.terminals ?? [])
        .filter((x) => !x.archived && (!t || has(x.title, t) || has(nome.get(x.folder) ?? '', t)))
        .slice(0, t ? 8 : 4)
        .map((x) => ({ key: x.id, icon: <SquareTerminal />, title: x.title, hint: nome.get(x.folder), to: `/terminais?t=${x.id}` })),
    },
    {
      title: 'Conversas com o david',
      items: conversas
        .filter((c) => !t || has(c.title, t))
        .slice(0, t ? 6 : 3)
        .map((c) => ({ key: c.id, icon: <MessageSquare />, title: c.title, to: `/david/${c.id}` })),
    },
    { title: 'Demandas', items: demandas.map((d) => ({ key: d.id, icon: <FileText />, title: d.subject, hint: [d.label, d.project?.name].filter(Boolean).join(' · '), to: `/demandas/${d.id}` })) },
  ].filter((g) => g.items.length)
  const items = grupos.flatMap((g) => g.items)
  const cur = Math.min(sel, Math.max(items.length - 1, 0))

  useEffect(() => {
    list.current?.querySelector('[data-selected]')?.scrollIntoView({ block: 'nearest' })
  }, [cur])

  const go = (it?: Item) => {
    if (!it) return
    onOpenChange(false)
    navigate(it.to)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} aria-describedby={undefined} className="top-[18%] translate-y-0 gap-0 overflow-hidden rounded-[22px] p-0 sm:max-w-[560px]">
        <DialogTitle className="sr-only">Buscar</DialogTitle>
        <div className="flex items-center gap-2.5 border-b px-4">
          <Search className="size-4 shrink-0 text-muted-foreground" />
          <input
            autoFocus
            value={q}
            onChange={(e) => {
              setQ(e.target.value)
              setSel(0)
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault()
                setSel((cur + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % Math.max(items.length, 1))
              }
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) go(items[cur])
            }}
            placeholder="Buscar telas, terminais, conversas e demandas…"
            className="h-[52px] flex-1 bg-transparent text-[15px] outline-none placeholder:text-faint"
          />
        </div>
        <div ref={list} className="max-h-[420px] overflow-y-auto p-2">
          {!items.length && <p className="px-3 py-8 text-center text-muted-foreground">Nada encontrado.</p>}
          {grupos.map((g) => (
            <div key={g.title} className="pb-1">
              <div className="px-3 pt-2 pb-1 text-[12px] font-semibold text-muted-foreground">{g.title}</div>
              {g.items.map((it) => {
                const i = items.indexOf(it)
                return (
                  <button
                    key={it.key}
                    type="button"
                    data-selected={i === cur || undefined}
                    onMouseMove={() => i !== cur && setSel(i)}
                    onClick={() => go(it)}
                    className={cn('flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground', i === cur && 'bg-muted')}
                  >
                    {it.icon}
                    <span className="min-w-0 flex-1 truncate text-[14px] font-medium">{it.title}</span>
                    {it.hint && <span className="shrink-0 truncate text-[12.5px] text-muted-foreground">{it.hint}</span>}
                  </button>
                )
              })}
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}
