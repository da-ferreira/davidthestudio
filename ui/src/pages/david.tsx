import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { ArrowUp, Brain, Calendar, Check, ChevronRight, GitPullRequest, History, ListTodo, MessageSquare, Plus, Square, Trash2 } from 'lucide-react'
import type { AgentEvent, DavidConversa, DavidDia, DavidEvento, DavidStatus, DavidWs } from '@studio/shared'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Topbar } from '@/components/topbar'
import { Markdown } from '@/components/markdown'
import { ModelSelect } from '@/components/model-select'
import { AttachButton, AttachmentPreview, UserImages, useImageAttachments } from '@/components/image-attachments'
import { ApiError, api } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { cn } from '@/lib/utils'
import { quando } from '@/lib/datas'
import { Cachorro } from '@/components/cachorro'

const MODEL = 'studio.david.modelo'

const SUGESTOES = [
  { icon: Calendar, text: 'O que tenho para hoje?' },
  { icon: History, text: 'O que fiz ontem?' },
  { icon: ListTodo, text: 'Quais demandas estão paradas?' },
  { icon: GitPullRequest, text: 'O que está sem commit ou sem push?' },
]

const STATUS: Record<DavidStatus, { label: string; className: string } | null> = {
  running: { label: 'Respondendo', className: 'bg-info-soft text-info' },
  idle: null,
  error: { label: 'Erro', className: 'bg-danger-soft text-danger' },
  interrupted: { label: 'Parado', className: 'bg-muted text-subtle' },
}

// Rótulo do que o david consultou, no lugar do nome cru da ferramenta.
const FERRAMENTAS: Record<string, string> = {
  resumo_projetos: 'git dos projetos',
  listar_demandas: 'demandas',
  listar_terminais: 'terminais da Oficina',
  abrir_na_oficina: 'terminal criado na Oficina',
  listar_memorias: 'memória',
  listar_emails: 'e-mail',
  ler_email: 'e-mail',
  listar_pastas_email: 'e-mail',
  ler_anexo: 'anexo do e-mail',
  listar_quadros: 'quadros',
  ver_quadro: 'quadro',
  criar_quadro: 'quadro criado',
  desenhar_no_quadro: 'desenho no quadro',
  navegador_abrir: 'navegador',
  navegador_ler: 'navegador',
  navegador_clicar: 'navegador',
  navegador_digitar: 'navegador',
  navegador_print: 'print da página',
  navegador_console: 'console da página',
  navegador_js: 'navegador',
  navegador_voltar: 'navegador',
}

const studioTool = (name: string) => name.match(/^mcp__studio__(\w+)$/)?.[1] ?? null

function saudacao() {
  const h = new Date().getHours()
  return h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite'
}

export function David() {
  const { conversaId } = useParams()
  const navigate = useNavigate()
  const [list, setList] = useState<DavidConversa[]>([])
  const [historico, setHistorico] = useState(false)

  useEffect(() => {
    api<DavidConversa[]>('/david').then(setList)
  }, [])
  const upsert = useCallback((c: DavidConversa) => setList((l) => [c, ...l.filter((x) => x.id !== c.id)]), [])

  return (
    <div data-tela className="flex h-[var(--tela)] flex-col overflow-hidden">
      <Topbar
        crumbs={conversaId ? ['david', list.find((c) => c.id === conversaId)?.title ?? ''] : ['david']}
        actions={
          <>
            <Button variant="outline" onClick={() => setHistorico(true)}>
              <History />
              Conversas
            </Button>
            {conversaId && (
              <Button asChild variant="outline">
                <Link to="/">
                  <Plus />
                  Nova conversa
                </Link>
              </Button>
            )}
          </>
        }
      />
      {conversaId ? (
        <Chat
          key={conversaId}
          conversaId={conversaId}
          onUpdate={upsert}
          onDelete={(id) => {
            setList((l) => l.filter((x) => x.id !== id))
            navigate('/')
          }}
        />
      ) : (
        <Inicio
          recentes={list.slice(0, 4)}
          onCreate={(c) => {
            upsert(c)
            navigate(`/david/${c.id}`)
          }}
        />
      )}
      <Sheet open={historico} onOpenChange={setHistorico}>
        <SheetContent side="left" className="w-[340px] gap-0">
          <SheetHeader>
            <SheetTitle>Conversas</SheetTitle>
          </SheetHeader>
          <div className="flex flex-col gap-0.5 overflow-auto px-3 pb-4">
            {!list.length && <p className="px-2 text-[13px] text-muted-foreground">Nenhuma conversa ainda.</p>}
            {list.map((c) => (
              <Link
                key={c.id}
                to={`/david/${c.id}`}
                onClick={() => setHistorico(false)}
                className={cn('flex flex-col gap-0.5 rounded-xl px-3 py-2 hover:bg-surface-2', c.id === conversaId && 'bg-accent hover:bg-accent')}
              >
                <span className="truncate text-[14px] font-medium">{c.title}</span>
                <span className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
                  {c.status === 'running' && <span className="size-1.5 animate-pulse rounded-full bg-blue-500" />}
                  {new Date(c.updatedAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}
                </span>
              </Link>
            ))}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  )
}

function useModel() {
  const [model, setModel] = useState(() => localStorage.getItem(MODEL) ?? 'default')
  return [model, (v: string) => (localStorage.setItem(MODEL, v), setModel(v))] as const
}

function Inicio({ recentes, onCreate }: { recentes: DavidConversa[]; onCreate: (c: DavidConversa) => void }) {
  const { user } = useAuth()
  const [params, setParams] = useSearchParams()
  const [text, setText] = useState('')
  const [model, setModel] = useModel()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [dia, setDia] = useState<DavidDia | null>(null)
  const attachments = useImageAttachments()

  useEffect(() => {
    api<DavidDia>('/david/dia')
      .then(setDia)
      .catch(() => {})
  }, [])

  const submit = async (value = text) => {
    if ((!value.trim() && !attachments.ids.length) || busy || attachments.uploading) return
    setBusy(true)
    setError(null)
    try {
      onCreate(await api<DavidConversa>('/david', { method: 'POST', body: { text: value, images: attachments.ids, model } }))
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Falhou')
      setBusy(false)
    }
  }

  // Vindo da janelinha do ícone no topo do Mac: a pergunta chega pronta em ?q=.
  const q = params.get('q')
  useEffect(() => {
    if (!q) return
    setParams({}, { replace: true })
    submit(q)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q])

  const hoje = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })
  const vencendo = dia?.demandas.reduce((n, d) => n + d.vencendo, 0) ?? 0
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center overflow-auto px-10 pt-16 pb-10">
      <div className="flex w-full max-w-[780px] flex-col items-center gap-7">
        <div className="flex flex-col items-center gap-1.5 text-center">
          <span className="text-[14px] font-medium text-muted-foreground">{hoje}</span>
          <h1 className="text-[34px] font-semibold tracking-[-0.03em]">
            {saudacao()}, {user.name.split(' ')[0]}. Por onde começamos?
          </h1>
        </div>
        <div
          {...attachments.dropProps}
          className={cn(
            'flex w-full flex-col gap-3 rounded-[26px] border bg-card p-[18px] pb-3.5 shadow-[0_1px_2px_rgb(0_0_0/0.04),0_10px_30px_-10px_rgb(0_0_0/0.12)]',
            attachments.dragging && 'border-ring',
          )}
        >
          <Textarea
            autoFocus
            placeholder="Pergunte ou peça qualquer coisa — em qualquer projeto…"
            className="min-h-[56px] resize-none border-0 bg-transparent p-0 text-[17px] leading-relaxed shadow-none focus-visible:ring-0 dark:bg-transparent"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onPaste={attachments.onPaste}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                submit()
              }
            }}
          />
          <AttachmentPreview attachments={attachments} />
          <div className="flex items-center gap-2">
            <AttachButton attachments={attachments} />
            <ModelSelect agent="claude" value={model} onChange={setModel} small className="ml-auto w-[170px] rounded-full border-0 bg-transparent shadow-none" />
            <Button size="icon" disabled={(!text.trim() && !attachments.ids.length) || busy || attachments.uploading} onClick={() => submit()} aria-label="Enviar">
              <ArrowUp />
            </Button>
          </div>
        </div>
        {error && <span className="-mt-3 text-[13px] text-destructive">{error}</span>}
        <div className="flex flex-wrap justify-center gap-2">
          {SUGESTOES.map((s) => (
            <button
              key={s.text}
              type="button"
              disabled={busy}
              onClick={() => submit(s.text)}
              className="flex h-10 items-center gap-2 rounded-full border bg-card px-4 text-[14px] font-medium shadow-[0_1px_2px_rgb(0_0_0/0.03)] hover:bg-surface"
            >
              <s.icon className="size-4 text-muted-foreground" />
              {s.text}
            </button>
          ))}
        </div>
        <div className="flex w-full flex-col gap-1 pt-4">
          <span className="px-3 text-[13px] font-semibold text-muted-foreground">Seu dia</span>
          <Linha rotulo="Demandas" to="/demandas">
            {!dia ? (
              <Skeleton className="inline-block h-3.5 w-64 rounded-full align-middle" />
            ) : (
              <>
                <b className="font-semibold tabular-nums">{dia.demandas.reduce((n, d) => n + d.abertas, 0)}</b> abertas para você
                {dia.demandas.length > 0 && <span className="text-muted-foreground"> · {dia.demandas.map((d) => `${d.abertas} no ${d.origem}`).join(', ')}</span>}
                {vencendo > 0 && <span className="text-warning"> · {vencendo} vencem hoje ou já venceram</span>}
              </>
            )}
          </Linha>
          <Linha rotulo="Ontem" to="/terminais">
            {!dia ? (
              <Skeleton className="inline-block h-3.5 w-40 rounded-full align-middle" />
            ) : dia.ontem.projetos.length ? (
              <>
                {dia.ontem.projetos.join(', ')}
                <span className="text-muted-foreground">
                  {' '}
                  · <span className="tabular-nums">{dia.ontem.commits}</span> {dia.ontem.commits === 1 ? 'commit' : 'commits'}
                </span>
              </>
            ) : (
              <span className="text-muted-foreground">Nenhum commit</span>
            )}
          </Linha>
          <Linha rotulo="E-mail" to={dia?.convite?.email ?? '/email'}>
            {!dia ? (
              <Skeleton className="inline-block h-3.5 w-28 rounded-full align-middle" />
            ) : (
              <>
                {dia.emails ? (
                  <>
                    <b className="font-semibold tabular-nums">{dia.emails}</b> não {dia.emails === 1 ? 'lido' : 'lidos'}
                  </>
                ) : (
                  <span className="text-muted-foreground">Caixa em dia</span>
                )}
                {dia.convite && (
                  <span className="text-muted-foreground">
                    {' '}
                    · Próximo convite: {dia.convite.title}, {quando(dia.convite.start, dia.convite.allDay)}
                  </span>
                )}
              </>
            )}
          </Linha>
        </div>
        {!!recentes.length && (
          <div className="flex w-full flex-col gap-1 pt-2">
            <span className="text-[13px] font-semibold text-muted-foreground">Conversas recentes</span>
            {recentes.map((c) => (
              <Link key={c.id} to={`/david/${c.id}`} className="flex h-11 items-center gap-3 rounded-xl px-3 hover:bg-surface">
                <MessageSquare className="size-4 text-faint" />
                <span className="flex-1 truncate text-[14px] font-medium">{c.title}</span>
                <span className="text-[13px] text-faint">{new Date(c.updatedAt).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' })}</span>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

// Uma linha do "Seu dia", no mesmo jeito das conversas recentes logo abaixo.
function Linha({ rotulo, to, children }: { rotulo: string; to: string; children: React.ReactNode }) {
  return (
    <Link to={to} className="group flex h-11 items-center gap-3 rounded-xl px-3 text-[14px] hover:bg-surface">
      <span className="w-20 shrink-0 text-muted-foreground">{rotulo}</span>
      <span className="min-w-0 flex-1 truncate">{children}</span>
      <ChevronRight className="size-4 shrink-0 text-faint opacity-0 transition-opacity group-hover:opacity-100" />
    </Link>
  )
}

function Chat({ conversaId, onUpdate, onDelete }: { conversaId: string; onUpdate: (c: DavidConversa) => void; onDelete: (id: string) => void }) {
  const [c, setC] = useState<DavidConversa | null>(null)
  const [events, setEvents] = useState<DavidEvento[]>([])
  const [error, setError] = useState<string | null>(null)
  const scroller = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws'
    const sock = new WebSocket(`${proto}://${location.host}/ws/david/${conversaId}`)
    sock.onmessage = (msg) => {
      const m = JSON.parse(msg.data) as DavidWs
      if (m.kind === 'conversa') {
        setC(m.conversa)
        onUpdate(m.conversa)
      } else setEvents((es) => [...es, m.evento])
    }
    sock.onclose = (e) => e.code === 4404 && setError('Conversa não encontrada')
    return () => sock.close()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversaId])

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight })
  }, [events.length, !!c])

  if (error) return <p className="px-4 py-5 md:px-8 md:py-7 text-destructive">{error}</p>
  if (!c) return <div className="flex-1" />
  const status = STATUS[c.status]

  // Agrupa cada resposta: as ferramentas consultadas viram uma fileira de chips acima do texto.
  const blocos: { seq: number; user?: AgentEvent; tools: string[]; parts: AgentEvent[] }[] = []
  for (const { seq, event } of events) {
    if (event.type === 'user' || !blocos.length) blocos.push({ seq, user: event.type === 'user' ? event : undefined, tools: [], parts: [] })
    if (event.type === 'user') continue
    const b = blocos[blocos.length - 1]
    if (event.type === 'tool') {
      const t = studioTool(event.name)
      const label = t ? FERRAMENTAS[t] : null
      if (label && !b.tools.includes(label)) b.tools.push(label)
    }
    if (event.type === 'text' || (event.type === 'tool' && studioTool(event.name) === 'lembrar') || (event.type === 'result' && !event.ok)) b.parts.push(event)
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex items-center gap-3 border-b border-line px-4 py-3.5 md:px-8">
        <h1 className="min-w-0 truncate text-[16px] font-semibold">{c.title}</h1>
        {status && <Badge className={status.className}>{status.label}</Badge>}
        <div className="ml-auto flex gap-2">
          {c.status === 'running' ? (
            <Button size="sm" variant="outline" onClick={() => api(`/david/${c.id}/parar`, { method: 'POST' }).catch(() => {})}>
              <Square className="fill-current" />
              Parar
            </Button>
          ) : (
            <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => api(`/david/${c.id}`, { method: 'DELETE' }).then(() => onDelete(c.id))}>
              <Trash2 />
              Apagar
            </Button>
          )}
        </div>
      </div>
      <div ref={scroller} className="flex min-h-0 flex-1 flex-col overflow-auto">
        <div className="mx-auto flex w-full max-w-[760px] flex-col gap-6 px-4 py-6 md:px-8 md:py-8">
          {blocos.map((b) => (
            <div key={b.seq} className="flex flex-col gap-5">
              {b.user?.type === 'user' && (
                <div className="flex max-w-[80%] flex-col gap-2 self-end rounded-[22px] bg-accent px-[18px] py-3 text-[15px]">
                  <UserImages ids={b.user.images} />
                  {b.user.text && <Markdown text={b.user.text} />}
                </div>
              )}
              {(b.tools.length > 0 || b.parts.length > 0) && (
                <div className="flex gap-3.5">
                  <img src="/icone.png" alt="" className="size-[30px] shrink-0 rounded-[9px]" />
                  <div className="flex min-w-0 flex-1 flex-col gap-3.5">
                    {b.tools.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {b.tools.map((t) => (
                          <span key={t} className="inline-flex h-7 items-center gap-1.5 rounded-full border bg-card px-2.5 text-[12.5px] font-medium text-subtle">
                            <Check className="size-3.5 text-success" />
                            {t}
                          </span>
                        ))}
                      </div>
                    )}
                    {b.parts.map((e, i) => (
                      <Parte key={i} event={e} />
                    ))}
                  </div>
                </div>
              )}
            </div>
          ))}
          {c.status === 'running' && (
            <div className="flex items-center gap-3.5 text-[14px]" role="status">
              <Cachorro gesto="pensar" className="size-[30px]" />
              <span className="brilho font-medium">Pensando</span>
            </div>
          )}
        </div>
      </div>
      <div className="mx-auto w-full max-w-[780px] px-3 pb-3 md:px-8 md:pb-6">
        <Composer conversaId={c.id} running={c.status === 'running'} />
      </div>
    </div>
  )
}

function Parte({ event }: { event: AgentEvent }) {
  if (event.type === 'text') return <Markdown text={event.text} className="text-[15.5px] text-body" />
  if (event.type === 'tool') {
    const texto = typeof event.input.texto === 'string' ? event.input.texto : ''
    return (
      <span className="inline-flex w-fit items-center gap-2 rounded-xl bg-violet-500/10 px-3 py-2 text-[13px] font-medium text-violet-700 dark:text-violet-300">
        <Brain className="size-4" />
        Guardei: “{texto}”
        <Link to="/memoria" className="font-semibold underline-offset-2 hover:underline">
          ver memória
        </Link>
      </span>
    )
  }
  if (event.type === 'result') return <span className="text-[13px] text-destructive">✗ {event.error ?? 'falhou'}</span>
  return null
}

function Composer({ conversaId, running }: { conversaId: string; running: boolean }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const attachments = useImageAttachments()
  const empty = !text.trim() && !attachments.ids.length

  const send = () => {
    if (empty || busy || attachments.uploading) return
    setBusy(true)
    setError(null)
    api(`/david/${conversaId}/mensagens`, { method: 'POST', body: { text, images: attachments.ids } })
      .then(() => {
        setText('')
        attachments.clear()
      })
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Falha ao enviar'))
      .finally(() => setBusy(false))
  }

  return (
    <div className="flex flex-col gap-1.5">
      <AttachmentPreview attachments={attachments} />
      <div
        {...attachments.dropProps}
        className={cn(
          'flex items-end gap-2 rounded-[24px] border bg-card px-3 py-2.5 shadow-[0_1px_2px_rgb(0_0_0/0.04),0_10px_30px_-10px_rgb(0_0_0/0.12)] focus-within:border-ring',
          attachments.dragging && 'border-ring',
        )}
      >
        <AttachButton attachments={attachments} />
        <Textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onPaste={attachments.onPaste}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              send()
            }
          }}
          placeholder={running ? 'Entra quando o david terminar a resposta' : 'Responder ou pedir outra coisa…'}
          className="max-h-40 min-h-9 resize-none border-0 bg-transparent p-1.5 text-[15px] shadow-none focus-visible:ring-0 dark:bg-transparent"
          rows={1}
        />
        <Button size="icon" disabled={empty || busy || attachments.uploading} onClick={send} aria-label="Enviar">
          <ArrowUp />
        </Button>
      </div>
      {error && <span className="text-[13px] text-destructive">{error}</span>}
    </div>
  )
}
