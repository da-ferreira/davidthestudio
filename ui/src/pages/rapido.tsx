import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, ArrowUp, Check, ExternalLink, FileText, FolderKanban, Plus, Shapes, Sparkles, SquareTerminal } from 'lucide-react'
import type { DavidConversa, DavidDia, DavidEvento, DavidWs, DemandaOrigem, DemandaPage, LousaSummary, StudioTerminal, TerminalList } from '@studio/shared'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Markdown } from '@/components/markdown'
import { UsoCompacto } from '@/components/usage'
import { api, ApiError } from '@/lib/api'
import { quando } from '@/lib/datas'
import { cn } from '@/lib/utils'
import { CachorroVivo } from '@/components/cachorro'

// Janelinha do ícone no topo do Mac: pergunta rápida ao david, o que precisa de você e o resumo do dia.
// Os links abrem com window.open; o app do Mac intercepta e mostra na janela principal.

type Item = { key: string; icon: ReactNode; title: string; hint: ReactNode; right?: ReactNode; run: () => void }
type Section = { title: string; count?: number; items: Item[] }

const ORIGENS: DemandaOrigem[] = ['openproject', 'github']
const MODEL = 'studio.david.modelo'
const open = (link: string) => window.open(link, '_blank')

export function Rapido() {
  const [query, setQuery] = useState('')
  const [terms, setTerms] = useState<TerminalList | null>(null)
  const [dia, setDia] = useState<DavidDia | null>(null)
  const [resumo, setResumo] = useState<string | null>(null)
  const [found, setFound] = useState<DemandaPage['items']>([])
  const [selected, setSelected] = useState(0)
  const [conversa, setConversa] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const running = useRef(false)

  const load = useCallback(() => {
    api<TerminalList>('/terminais').then(setTerms, () => {})
    api<DavidDia>('/david/dia').then((d) => {
      setDia(d)
      // A IA da Apple escreve o resumo; sem ela, ficam só os números.
      api<{ texto: string | null }>('/david/dia/resumo', { method: 'POST', body: d }).then((r) => setResumo(r.texto), () => {})
    }, () => {})
  }, [])

  // O app esconde a janela em vez de fechar; ao voltar, recomeça do zero, menos uma resposta em andamento.
  useEffect(() => {
    const reset = () => {
      if (!running.current) {
        setConversa(null)
        setQuery('')
        setSelected(0)
      }
      setError(null)
      setTimeout(() => input.current?.focus())
      load()
    }
    reset()
    window.addEventListener('studio-quick-show', reset)
    return () => window.removeEventListener('studio-quick-show', reset)
  }, [load])

  const q = query.trim()
  useEffect(() => {
    if (!q) return setFound([])
    let stale = false
    const t = setTimeout(() => {
      Promise.all(ORIGENS.map((origem) => api<DemandaPage>(`/demandas?${new URLSearchParams({ origem, q, escopo: 'todas', situacao: 'todas' })}`).catch(() => null))).then(
        (ps) => !stale && setFound(ps.flatMap((p) => p?.items ?? []).slice(0, 6)),
      )
    }, 250)
    return () => {
      stale = true
      clearTimeout(t)
    }
  }, [q])

  const ask = async (text: string) => {
    setError(null)
    try {
      const c = await api<DavidConversa>('/david', { method: 'POST', body: { text, model: localStorage.getItem(MODEL) ?? 'default' } })
      setConversa(c.id)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Falhou')
    }
  }

  const nome = new Map(terms?.projects.map((p) => [p.folder, p.name]))
  const termItem = (t: StudioTerminal): Item => ({
    key: `t-${t.id}`,
    icon: <SquareTerminal />,
    title: t.title,
    hint: `${nome.get(t.folder) ?? ''} · ${t.atencao ? (t.atencao.kind === 'permissao' ? 'pediu permissão' : 'terminou, esperando você') : t.terminal ? 'no terminal' : t.trabalhando ? 'trabalhando…' : 'aberto'}`,
    right: t.atencao && <span className="rounded-full bg-warning-soft px-2.5 py-0.5 text-[12px] font-semibold text-warning">{t.atencao.kind === 'permissao' ? 'responder' : 'ver'}</span>,
    run: () => open(`/terminais?t=${t.id}`),
  })
  const vivos = terms?.terminals.filter((t) => t.running && !t.archived) ?? []
  const atencao = vivos.filter((t) => t.atencao).sort((a, b) => b.atencao!.at.localeCompare(a.atencao!.at))

  const sections: Section[] = q
    ? [
        { title: 'david', items: [{ key: 'ask', icon: <Sparkles />, title: `Perguntar: ${q}`, hint: 'responde aqui mesmo', run: () => ask(q) }] },
        {
          title: 'Demandas',
          items: found.map((d) => ({ key: `d-${d.id}`, icon: <FileText />, title: d.subject, hint: [d.label, d.project?.name, d.status?.name].filter(Boolean).join(' · '), run: () => open(`/demandas/${d.id}`) })),
        },
      ]
    : [
        { title: 'Precisa de você', count: atencao.length, items: atencao.map(termItem) },
        { title: 'Rodando agora', count: vivos.length - atencao.length, items: vivos.filter((t) => !t.atencao).map(termItem) },
      ]
  const items = sections.flatMap((s) => s.items)
  const current = Math.min(selected, Math.max(items.length - 1, 0))

  useEffect(() => {
    list.current?.querySelector('[data-selected]')?.scrollIntoView({ block: 'nearest' })
  }, [current])

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const d = e.key === 'ArrowDown' ? 1 : -1
      setSelected((current + d + items.length) % Math.max(items.length, 1))
    }
    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      if (q && !items[current]) ask(q)
      else items[current]?.run()
    }
  }

  const novoQuadro = async () => {
    const l = await api<LousaSummary>('/lousas', { method: 'POST', body: { name: 'Quadro sem nome' } })
    open(`/quadro/${l.id}`)
  }

  if (conversa)
    return (
      <Resposta
        id={conversa}
        onBack={() => {
          running.current = false
          setConversa(null)
          setQuery('')
          setTimeout(() => input.current?.focus())
        }}
        onRunning={(r) => (running.current = r)}
      />
    )

  const vencendo = dia?.demandas.reduce((n, d) => n + d.vencendo, 0) ?? 0
  return (
    <div className="flex h-screen flex-col bg-background text-sm" onKeyDown={onKeyDown}>
      <Header right={<span className="font-mono text-[12px] text-faint">⌥ Espaço</span>} />
      <div className="px-3">
        <div className="flex h-12 items-center gap-2.5 rounded-2xl bg-muted px-3.5">
          <Sparkles className="size-4 shrink-0 text-muted-foreground" />
          <input
            ref={input}
            autoFocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setSelected(0)
            }}
            placeholder="Pergunte ou peça qualquer coisa…"
            className="min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-faint"
          />
          <Button size="icon-sm" disabled={!q} onClick={() => ask(q)} aria-label="Perguntar">
            <ArrowUp />
          </Button>
        </div>
        {error && <p className="px-1 pt-2 text-[12.5px] text-destructive">{error}</p>}
      </div>

      <div ref={list} className="flex-1 overflow-y-auto px-2 pb-2">
        {sections
          .filter((s) => s.items.length)
          .map((s) => (
            <div key={s.title} className="pt-3">
              <div className="flex px-3 pb-1 text-[12px] font-semibold text-muted-foreground">
                <span className="flex-1">{s.title}</span>
                {!!s.count && <span className="font-normal text-faint">{s.count}</span>}
              </div>
              {s.items.map((it) => {
                const i = items.indexOf(it)
                return (
                  <button
                    key={it.key}
                    type="button"
                    data-selected={i === current || undefined}
                    onMouseMove={() => i !== current && setSelected(i)}
                    onClick={it.run}
                    className={cn('flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left', i === current && 'bg-muted')}
                  >
                    <span className="flex size-4 shrink-0 items-center justify-center text-muted-foreground [&_svg]:size-4">{it.icon}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13.5px] font-medium">{it.title}</span>
                      <span className="block truncate text-[12px] text-muted-foreground">{it.hint}</span>
                    </span>
                    {it.right}
                  </button>
                )
              })}
            </div>
          ))}
        {!q && (
          <div className="pt-3">
            <div className="px-3 pb-1 text-[12px] font-semibold text-muted-foreground">Hoje</div>
            {resumo && <p className="px-3 pt-1 pb-2 text-[13px] leading-snug text-foreground/90">{resumo}</p>}
            <Linha rotulo="Demandas" onClick={() => open('/demandas')}>
              {!dia ? <Carregando className="w-28" /> : vencendo ? <span className="font-semibold text-danger">{vencendo} vencem hoje</span> : <span className="text-muted-foreground">Nada vence hoje</span>}
            </Linha>
            <Linha rotulo="E-mail" onClick={() => open('/email')}>
              {!dia ? <Carregando className="w-20" /> : dia.emails ? <span className="font-semibold">{dia.emails} não {dia.emails === 1 ? 'lido' : 'lidos'}</span> : <span className="text-muted-foreground">Caixa em dia</span>}
            </Linha>
            <Linha rotulo="Agenda" onClick={() => dia?.convite && open(dia.convite.email)}>
              {!dia ? (
                <Carregando className="w-36" />
              ) : dia.convite ? (
                <>
                  {dia.convite.title}
                  <span className="text-muted-foreground"> · {quando(dia.convite.start, dia.convite.allDay)}</span>
                </>
              ) : (
                <span className="text-muted-foreground">Sem convites</span>
              )}
            </Linha>
            <Linha rotulo="Claude" onClick={() => open('/conexoes')}>
              <UsoCompacto />
            </Linha>
          </div>
        )}
      </div>

      <div className="flex items-center gap-1 border-t px-2 py-2">
        <Atalho icon={<Plus />} label="Tema" onClick={() => open('/terminais')} />
        <Atalho icon={<Shapes />} label="Quadro" onClick={novoQuadro} />
        <Atalho icon={<FolderKanban />} label="Demanda" onClick={() => open('/demandas')} />
        <button type="button" onClick={() => open('/')} className="ml-auto flex items-center gap-1 text-[12.5px] font-semibold text-muted-foreground hover:text-foreground">
          Abrir
          <ExternalLink className="size-3.5" />
        </button>
      </div>
    </div>
  )
}

function Header({ left, right }: { left?: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex items-center gap-2.5 px-4 pt-3.5 pb-3">
      {left}
      <CachorroVivo className="size-7" />
      <span className="flex-1 text-[15px] font-semibold">david</span>
      {right}
    </div>
  )
}

const Carregando = ({ className }: { className: string }) => <Skeleton className={cn('inline-block h-3 rounded-full align-middle', className)} />

// Uma linha do resumo do dia, no mesmo jeito do "Seu dia" do studio.
function Linha({ rotulo, onClick, children }: { rotulo: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="flex h-9 w-full items-center gap-3 rounded-xl px-3 text-left text-[13px] hover:bg-muted">
      <span className="w-[68px] shrink-0 text-muted-foreground">{rotulo}</span>
      <span className="min-w-0 flex-1 truncate">{children}</span>
    </button>
  )
}

function Atalho({ icon, label, onClick }: { icon: ReactNode; label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex h-8 items-center gap-1.5 rounded-full px-2.5 text-[12.5px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground [&_svg]:size-3.5">
      {icon}
      {label}
    </button>
  )
}

// Resposta do david dentro da janelinha; "Continuar no studio" abre a mesma conversa na janela principal.
function Resposta({ id, onBack, onRunning }: { id: string; onBack: () => void; onRunning: (r: boolean) => void }) {
  const [c, setC] = useState<DavidConversa | null>(null)
  const [events, setEvents] = useState<DavidEvento[]>([])
  const [text, setText] = useState('')
  const [copied, setCopied] = useState(false)
  const scroller = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws'
    const sock = new WebSocket(`${proto}://${location.host}/ws/david/${id}`)
    sock.onmessage = (msg) => {
      const m = JSON.parse(msg.data) as DavidWs
      if (m.kind === 'conversa') {
        setC(m.conversa)
        onRunning(m.conversa.status === 'running')
      } else setEvents((es) => [...es, m.evento])
    }
    return () => sock.close()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight })
  }, [events.length])

  const textos = events.flatMap(({ event: e }) => (e.type === 'text' ? [e.text] : []))
  const send = () => {
    if (!text.trim()) return
    api(`/david/${id}/mensagens`, { method: 'POST', body: { text } }).then(() => setText(''))
  }

  return (
    <div className="flex h-screen flex-col bg-background text-sm">
      <Header
        left={
          <button type="button" aria-label="Voltar" onClick={onBack} className="text-muted-foreground hover:text-foreground">
            <ArrowLeft className="size-[18px]" />
          </button>
        }
        right={<span className="text-[12px] text-faint">Esc fecha</span>}
      />
      <div ref={scroller} className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 pb-3">
        {events.map(({ seq, event: e }) =>
          e.type === 'user' ? (
            <div key={seq} className="max-w-[85%] self-end rounded-[16px] bg-accent px-3.5 py-2 text-[13.5px]">
              {e.text}
            </div>
          ) : e.type === 'text' ? (
            <Markdown key={seq} text={e.text} className="text-[13.5px] text-body" />
          ) : e.type === 'tool' && e.name.startsWith('mcp__studio__') ? (
            <span key={seq} className="inline-flex w-fit items-center gap-1 rounded-full border px-2 py-0.5 text-[11.5px] font-medium text-subtle">
              <Check className="size-3 text-success" />
              {e.name.replace('mcp__studio__', '').replace(/_/g, ' ')}
            </span>
          ) : e.type === 'result' && !e.ok ? (
            <span key={seq} className="text-[12.5px] text-destructive">✗ {e.error ?? 'falhou'}</span>
          ) : null,
        )}
        {c?.status === 'running' && (
          <span className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
            <span className="size-1.5 animate-pulse rounded-full bg-blue-500" />
            pensando…
          </span>
        )}
        {c && c.status !== 'running' && (
          <div className="flex gap-1.5 pt-1">
            <Button size="sm" onClick={() => open(`/david/${id}`)}>
              Continuar no studio
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={!textos.length}
              onClick={() =>
                navigator.clipboard.writeText(textos.join('\n\n')).then(() => {
                  setCopied(true)
                  setTimeout(() => setCopied(false), 1500)
                })
              }
            >
              {copied ? 'Copiado' : 'Copiar'}
            </Button>
          </div>
        )}
      </div>
      <div className="px-3 pb-3">
        <div className="flex h-11 items-center gap-2 rounded-2xl bg-muted px-3.5">
          <input
            autoFocus
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && send()}
            placeholder={c?.status === 'running' ? 'Entra quando o david terminar' : 'Responder…'}
            className="min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-faint"
          />
          <Button size="icon-sm" disabled={!text.trim()} onClick={send} aria-label="Enviar">
            <ArrowUp />
          </Button>
        </div>
      </div>
    </div>
  )
}
