import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Link, useSearchParams } from 'react-router'
import {
  Archive, ArrowLeft, CalendarPlus, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Clock, ExternalLink, File, Folder, Forward, Inbox, Loader2, Mail, MailOpen, MapPin, Maximize2, Minimize2, Paperclip, PenSquare, RefreshCw, Reply, ReplyAll, Search, Send, ShieldAlert, Sparkles, Star, Trash2, Users, Video,
} from 'lucide-react'
import type { EmailAddress, EmailFolder, EmailMessage, EmailPage, EmailStatus, EmailSummary } from '@studio/shared'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { Markdown } from '@/components/markdown'
import { Topbar } from '@/components/topbar'
import { EmailCompose, type ComposeStart } from '@/components/email-compose'
import { AttachmentViewer, type ViewedFile } from '@/components/attachment-viewer'
import { ApiError, api } from '@/lib/api'
import { cn } from '@/lib/utils'
import { Cachorro } from '@/components/cachorro'

const ICON: Record<NonNullable<EmailFolder['special']>, typeof Inbox> = { inbox: Inbox, drafts: File, sent: Send, archive: Archive, junk: ShieldAlert, trash: Trash2 }
const LABEL: Partial<Record<NonNullable<EmailFolder['special']>, string>> = { drafts: 'Rascunhos', sent: 'Enviados', junk: 'Spam', trash: 'Lixeira', archive: 'Arquivo' }

const display = (a: EmailAddress | null) => (a ? a.name || a.address : '(sem remetente)')
const full = (a: EmailAddress) => (a.name ? `${a.name} <${a.address}>` : a.address)
const size = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`)

function shortDate(iso: string) {
  if (!iso) return ''
  const d = new Date(iso)
  const now = new Date()
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
  if (d.getFullYear() === now.getFullYear()) return d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' })
  return d.toLocaleDateString('pt-BR')
}

// Resumo de uma linha: só nomes, e quantos mais há.
function recipients(to: EmailAddress[], cc: EmailAddress[]) {
  const names = [...to, ...cc].map((a) => a.name || a.address)
  const shown = names.slice(0, 3).join(', ')
  return `Para ${shown}${names.length > 3 ? ` e mais ${names.length - 3}` : ''}`
}

// Triagem feita pela IA da Apple quando o e-mail chegou.
const CATEGORIA = {
  importante: { nome: 'importante', cor: 'bg-warning-soft text-warning' },
  convite: { nome: 'convite', cor: 'bg-info-soft text-info' },
  newsletter: { nome: 'newsletter', cor: 'bg-muted text-subtle' },
}

const prefixed = (prefix: string, subject: string) => (new RegExp(`^${prefix}:`, 'i').test(subject.trim()) ? subject : `${prefix}: ${subject}`)

export function Email() {
  const [status, setStatus] = useState<EmailStatus | null>(null)
  const [conta, setConta] = useState<string | null>(null)
  const [folders, setFolders] = useState<EmailFolder[]>([])
  const [pasta, setPasta] = useState('INBOX')
  const [page, setPage] = useState(1)
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState('')
  const [list, setList] = useState<EmailPage | null>(null)
  const [loading, setLoading] = useState(false)
  const [open, setOpen] = useState<number | null>(null)
  const [wide, setWide] = useState(false)

  // Esc recolhe o e-mail expandido e, depois, fecha o e-mail. Com um modal aberto (anexo, escrever) ou digitando, o Esc é dele.
  useEffect(() => {
    if (open === null) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector('[role="dialog"]')) return
      const t = e.target as HTMLElement | null
      if (t?.closest('input, textarea, [contenteditable="true"]')) return t.blur()
      if (wide) setWide(false)
      else setOpen(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [wide, open])
  const [error, setError] = useState<string | null>(null)
  const [compose, setCompose] = useState<ComposeStart | null>(null)
  const [params, setParams] = useSearchParams()

  // Veio de uma notificação: abre a pasta e a mensagem do link e limpa o endereço.
  useEffect(() => {
    const uid = Number(params.get('uid'))
    if (!uid) return
    if (params.get('conta')) setConta(params.get('conta'))
    setPasta(params.get('pasta') || 'INBOX')
    setPage(1)
    setSearch('')
    setQuery('')
    setOpen(uid)
    setParams({}, { replace: true })
  }, [params, setParams])

  useEffect(() => {
    api<EmailStatus>('/me/email').then((s) => {
      setStatus(s)
      setConta((c) => (c && s.accounts.some((a) => a.id === c) ? c : (s.accounts[0]?.id ?? null)))
    })
  }, [])

  const loadFolders = useCallback(() => (conta ? api<EmailFolder[]>(`/email/pastas?conta=${conta}`).then(setFolders) : Promise.resolve()), [conta])

  const loadList = useCallback(
    (quiet = false) => {
      if (!conta) return Promise.resolve()
      if (!quiet) setLoading(true)
      const params = new URLSearchParams({ conta, pasta, pagina: String(page), ...(search && { q: search }) })
      return api<EmailPage>(`/email/mensagens?${params}`)
        .then((p) => {
          setList(p)
          setError(null)
        })
        .catch((e) => setError(e instanceof ApiError ? e.message : 'Falhou'))
        .finally(() => setLoading(false))
    },
    [conta, pasta, page, search],
  )

  const refresh = useCallback(
    (quiet = false) => {
      loadFolders().catch(() => {})
      return loadList(quiet)
    },
    [loadFolders, loadList],
  )

  useEffect(() => {
    if (!conta) return
    refresh()
    // Sem IDLE: olhar de novo a cada 30 s basta para a caixa de entrada.
    const timer = setInterval(() => document.visibilityState === 'visible' && refresh(true), 30_000)
    return () => clearInterval(timer)
  }, [conta, refresh])

  const choose = (path: string) => {
    setPasta(path)
    setPage(1)
    setOpen(null)
    setSearch('')
    setQuery('')
  }

  const patch = (uid: number, p: Partial<Pick<EmailSummary, 'seen' | 'flagged'>>) => {
    setList((l) => l && { ...l, items: l.items.map((m) => (m.uid === uid ? { ...m, ...p } : m)) })
    api(`/email/mensagens/${uid}?conta=${conta}&pasta=${encodeURIComponent(pasta)}`, { method: 'PATCH', body: p })
      .then(() => loadFolders())
      .catch(() => loadList(true))
  }

  const remove = (uid: number) => {
    setList((l) => l && { ...l, items: l.items.filter((m) => m.uid !== uid), total: l.total - 1 })
    setOpen(null)
    api(`/email/mensagens/${uid}?conta=${conta}&pasta=${encodeURIComponent(pasta)}`, { method: 'DELETE' })
      .then(() => refresh(true))
      .catch((e) => {
        setError(e instanceof ApiError ? e.message : 'Falhou')
        loadList(true)
      })
  }

  if (status && !status.accounts.length)
    return (
      <>
        <Topbar crumbs={['E-mail']} />
        <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center">
          <Mail className="size-8 text-faint" />
          <p className="text-muted-foreground">Nenhum e-mail conectado.</p>
          <Button asChild>
            <Link to="/conexoes">Conectar em Conexões</Link>
          </Button>
        </div>
      </>
    )

  const pages = list ? Math.max(1, Math.ceil(list.total / list.pageSize)) : 1
  const current = folders.find((f) => f.path === pasta)
  const account = status?.accounts.find((a) => a.id === conta)
  const switchTo = (id: string) => {
    if (id === conta) return
    setConta(id)
    setFolders([])
    setList(null)
    choose('INBOX')
  }

  return (
    <>
      <Topbar
        crumbs={['E-mail', account?.address ?? '…']}
        actions={
          <Button size="sm" onClick={() => conta && setCompose({ conta, mode: 'novo' })} disabled={!conta}>
            <PenSquare className="size-3.5" />
            Escrever
          </Button>
        }
      />
      {/* Estreito (ao lado ou janela pequena): pastas só com ícone e, com um e-mail aberto, só ele na tela. */}
      <div className="@container/email flex min-h-0 flex-1">
        <nav className={cn('flex w-52 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-line p-2 @max-3xl/email:w-14', open && (wide ? 'hidden' : '@max-4xl/email:hidden'))}>
          {status && status.accounts.length > 1 && (
            <div className="mb-2 flex flex-col gap-0.5 border-b border-line pb-2">
              {status.accounts.map((a) => (
                <button
                  key={a.id}
                  onClick={() => switchTo(a.id)}
                  title={a.address}
                  className={cn('flex h-8 items-center gap-2 rounded-lg px-2.5 text-left text-[13.5px] hover:bg-surface-2', a.id === conta && 'bg-muted font-medium')}
                >
                  <Mail className="size-4 shrink-0 text-muted-foreground" />
                  <span className="truncate @max-3xl/email:hidden">{a.address}</span>
                  {a.unread > 0 && <span className="ml-auto text-[12px] @max-3xl/email:hidden text-muted-foreground tabular-nums">{a.unread}</span>}
                </button>
              ))}
            </div>
          )}
          {folders.map((f) => {
            const Icon = f.special ? ICON[f.special] : Folder
            return (
              <button
                key={f.path}
                onClick={() => choose(f.path)}
                title={(f.special && LABEL[f.special]) || f.name}
                className={cn('flex h-8 items-center gap-2 rounded-lg px-2.5 text-left text-[13.5px] hover:bg-surface-2', f.path === pasta && 'bg-muted font-medium')}
              >
                <Icon className="size-4 shrink-0 text-muted-foreground" />
                <span className="truncate @max-3xl/email:hidden">{(f.special && LABEL[f.special]) || f.name}</span>
                {f.unread > 0 && f.special !== 'sent' && f.special !== 'drafts' && <span className="ml-auto text-[12px] @max-3xl/email:hidden text-muted-foreground tabular-nums">{f.unread}</span>}
              </button>
            )
          })}
        </nav>

        <section className={cn('flex min-h-0 min-w-0 flex-col border-r border-line', open ? 'w-[380px] shrink-0' : 'flex-1', open && (wide ? 'hidden' : '@max-4xl/email:hidden'))}>
          <div className="flex items-center gap-2 border-b border-line p-2">
            <form
              className="relative flex-1"
              onSubmit={(e) => {
                e.preventDefault()
                setPage(1)
                setSearch(query.trim())
              }}
            >
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Buscar em ${current ? (current.special && LABEL[current.special]) || current.name : 'pasta'}`} className="h-8 pl-8" />
            </form>
            <Button size="icon" variant="ghost" className="size-8" title="Atualizar" onClick={() => refresh()}>
              <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
            </Button>
          </div>
          {error && <div className="m-2 rounded-[10px] bg-danger-soft px-3 py-2 text-[13px] text-danger">{error}</div>}
          <div className="min-h-0 flex-1 overflow-y-auto">
            {!list && loading && <Cachorro gesto="farejar" className="mx-auto mt-10 size-8" />}
            {list && !list.items.length && (
              <div className="mt-10 flex flex-col items-center gap-3 text-muted-foreground">
                <Cachorro traco gesto="curioso" className="size-14 opacity-70" />
                {search ? 'Nada encontrado.' : 'Pasta vazia.'}
              </div>
            )}
            {list?.items.map((m) => {
              const other = current?.special === 'sent' || current?.special === 'drafts' ? (m.to[0] ?? null) : m.from
              return (
                <div
                  key={m.uid}
                  role="button"
                  onClick={() => {
                    setOpen(m.uid)
                    if (!m.seen) setList((l) => l && { ...l, items: l.items.map((x) => (x.uid === m.uid ? { ...x, seen: true } : x)) })
                  }}
                  className={cn('group flex cursor-pointer gap-2 border-b border-line px-3 py-2.5 hover:bg-surface-2', open === m.uid && 'bg-muted hover:bg-muted')}
                >
                  <span className={cn('mt-1.5 size-1.5 shrink-0 rounded-full', !m.seen && 'bg-blue-500')} />
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <div className="flex items-center gap-2">
                      <span className={cn('truncate', !m.seen && 'font-semibold')}>{display(other)}</span>
                      {m.hasAttachments && <Paperclip className="size-3 shrink-0 text-muted-foreground" />}
                      {m.answered && <Reply className="size-3 shrink-0 text-muted-foreground" />}
                      {m.triagem && m.triagem.categoria !== 'outro' && <span className={cn('shrink-0 rounded-full px-1.5 text-[11px] font-medium', CATEGORIA[m.triagem.categoria].cor)}>{CATEGORIA[m.triagem.categoria].nome}</span>}
                      <span className="ml-auto shrink-0 text-[12px] text-muted-foreground tabular-nums">{shortDate(m.date)}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className={cn('truncate text-[13px]', m.seen ? 'text-muted-foreground' : 'text-foreground')}>{m.subject || '(sem assunto)'}</span>
                      <button
                        title={m.flagged ? 'Tirar estrela' : 'Marcar com estrela'}
                        className={cn('ml-auto shrink-0 text-faint hover:text-foreground', !m.flagged && 'opacity-0 group-hover:opacity-100')}
                        onClick={(e) => {
                          e.stopPropagation()
                          patch(m.uid, { flagged: !m.flagged })
                        }}
                      >
                        <Star className={cn('size-3.5', m.flagged && 'fill-amber-400 text-amber-400')} />
                      </button>
                    </div>
                    {m.triagem && <span className="line-clamp-2 text-[12.5px] text-muted-foreground">{m.triagem.resumo}</span>}
                  </div>
                </div>
              )
            })}
          </div>
          {list && list.total > list.pageSize && (
            <div className="flex items-center justify-end gap-1 border-t border-line px-2 py-1.5 text-[12.5px] text-muted-foreground">
              {(page - 1) * list.pageSize + 1}–{Math.min(page * list.pageSize, list.total)} de {list.total}
              <Button size="icon" variant="ghost" className="size-7" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                <ChevronLeft className="size-4" />
              </Button>
              <Button size="icon" variant="ghost" className="size-7" disabled={page >= pages} onClick={() => setPage(page + 1)}>
                <ChevronRight className="size-4" />
              </Button>
            </div>
          )}
        </section>

        {open && conta && (
          <Reader
            key={`${conta}/${pasta}/${open}`}
            conta={conta}
            pasta={pasta}
            uid={open}
            me={account?.address ?? ''}
            wide={wide}
            onWide={() => setWide(!wide)}
            onCompose={setCompose}
            onDelete={() => remove(open)}
            onClose={() => setOpen(null)}
            onUnread={() => {
              patch(open, { seen: false })
              setOpen(null)
            }}
            onRead={() => loadFolders().catch(() => {})}
          />
        )}
      </div>
      {compose && <EmailCompose start={compose} onClose={() => setCompose(null)} onSent={() => refresh(true)} />}
    </>
  )
}

function Reader({ conta, pasta, uid, me, wide, onWide, onClose, onCompose, onDelete, onUnread, onRead }: { conta: string; pasta: string; uid: number; me: string; wide: boolean; onWide: () => void; onClose: () => void; onCompose: (s: ComposeStart) => void; onDelete: () => void; onUnread: () => void; onRead: () => void }) {
  const [m, setM] = useState<EmailMessage | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [viewing, setViewing] = useState<ViewedFile | null>(null)
  const [people, setPeople] = useState(false)
  const [tab, setTab] = useState<'email' | 'ia'>('email')
  const frame = useRef<HTMLIFrameElement>(null)
  const q = `conta=${conta}&pasta=${encodeURIComponent(pasta)}`

  useEffect(() => {
    api<EmailMessage>(`/email/mensagens/${uid}?${q}`)
      .then((r) => {
        setM(r)
        onRead()
      })
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Falhou'))
    // onRead muda a cada render da lista; só interessa quando a mensagem muda.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uid, q])

  const dark = useSyncExternalStore(watchTheme, () => document.documentElement.classList.contains('dark'))

  // O HTML do e-mail roda isolado (sem script); a altura acompanha o conteúdo.
  const fit = () => {
    const doc = frame.current?.contentDocument
    if (doc && frame.current) frame.current.style.height = `${doc.documentElement.scrollHeight}px`
  }

  if (error) return <div className="flex-1 p-6 text-danger">{error}</div>
  if (!m) return <Cachorro gesto="farejar" className="mx-auto mt-10 size-8" />

  const ref = { pasta, uid }
  const sender = m.replyTo[0] ?? m.from
  const reply = () => onCompose({ conta, mode: 'responder', to: sender ? full(sender) : '', subject: prefixed('Re', m.subject), ref })
  const replyAll = () => {
    const seen = new Set([me.toLowerCase(), sender?.address.toLowerCase()])
    const others = [...m.to, ...m.cc].filter((a) => !seen.has(a.address.toLowerCase()) && seen.add(a.address.toLowerCase()))
    onCompose({ conta, mode: 'responder', to: sender ? full(sender) : '', cc: others.map(full).join(', '), subject: prefixed('Re', m.subject), ref })
  }
  const forward = () => onCompose({ conta, mode: 'encaminhar', subject: prefixed('Enc', m.subject), ref })

  // No modo escuro o e-mail é invertido inteiro (cores do remetente viram tons escuros) e as imagens voltam ao normal.
  const srcDoc = m.html
    ? `<!doctype html><html><head><meta charset="utf-8"><base target="_blank"><style>body{margin:0;font-family:Inter,system-ui,sans-serif;font-size:14px;color:#0a0a0a;overflow-wrap:anywhere}img{max-width:100%;height:auto}${dark ? 'img,video,picture,svg,[style*="background-image"]{filter:invert(1) hue-rotate(180deg)}' : ''}</style></head><body>${m.html}</body></html>`
    : null

  return (
    <article className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex items-center gap-1 border-b border-line p-2">
        <Button size="icon" variant="ghost" className="size-8 @4xl/email:hidden" title="Voltar à lista (Esc)" onClick={onClose}>
          <ArrowLeft className="size-3.5" />
        </Button>
        <Button size="sm" variant="ghost" onClick={reply} title="Responder">
          <Reply className="size-3.5" />
          <span className="@max-2xl/email:hidden">Responder</span>
        </Button>
        <Button size="sm" variant="ghost" onClick={replyAll} title="Responder a todos">
          <ReplyAll className="size-3.5" />
          <span className="@max-2xl/email:hidden">Responder a todos</span>
        </Button>
        <Button size="sm" variant="ghost" onClick={forward} title="Encaminhar">
          <Forward className="size-3.5" />
          <span className="@max-2xl/email:hidden">Encaminhar</span>
        </Button>
        <div className="ml-auto flex gap-1">
          {m.web && (
            <Button size="icon" variant="ghost" className="size-8" title={`Abrir no webmail (${m.web.name})`} asChild>
              <a href={m.web.url} target="_blank" rel="noreferrer">
                <ExternalLink className="size-3.5" />
              </a>
            </Button>
          )}
          <Button size="icon" variant="ghost" className="size-8 @max-4xl/email:hidden" title={wide ? 'Mostrar a lista (Esc)' : 'Expandir o e-mail'} onClick={onWide}>
            {wide ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
          </Button>
          <Button size="icon" variant="ghost" className="size-8" title="Marcar como não lido" onClick={onUnread}>
            <MailOpen className="size-3.5" />
          </Button>
          <Button size="icon" variant="ghost" className="size-8" title="Excluir" onClick={onDelete}>
            <Trash2 className="size-3.5" />
          </Button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5 @max-2xl/email:px-4">
        <h2 className="text-[20px] font-medium tracking-[-0.015em]">{m.subject || '(sem assunto)'}</h2>
        <div className="mt-3 flex flex-col gap-0.5 text-[13px]">
          <div className="flex gap-2">
            <span className="min-w-0 font-medium break-words">{m.from ? full(m.from) : '(sem remetente)'}</span>
            <span className="ml-auto shrink-0 text-muted-foreground">{m.date && new Date(m.date).toLocaleString('pt-BR', { dateStyle: 'medium', timeStyle: 'short' })}</span>
          </div>
          {people ? (
            <>
              {m.to.length > 0 && <span className="break-words text-muted-foreground">Para: {m.to.map(full).join(', ')}</span>}
              {m.cc.length > 0 && <span className="break-words text-muted-foreground">Cc: {m.cc.map(full).join(', ')}</span>}
              <button className="flex items-center gap-1 self-start text-muted-foreground hover:text-foreground" onClick={() => setPeople(false)}>
                <ChevronUp className="size-3.5" />
                Recolher
              </button>
            </>
          ) : (
            (m.to.length > 0 || m.cc.length > 0) && (
              <button className="flex max-w-full min-w-0 items-center gap-1 self-start text-left text-muted-foreground hover:text-foreground" title="Ver todos os destinatários" onClick={() => setPeople(true)}>
                <span className="truncate">{recipients(m.to, m.cc)}</span>
                <ChevronDown className="size-3.5 shrink-0" />
              </button>
            )
          )}
        </div>
        <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)} className="mt-4">
          <TabsList>
            <TabsTrigger value="email">E-mail</TabsTrigger>
            <TabsTrigger value="ia">
              <Sparkles className="size-3.5" />
              Resumo com IA
            </TabsTrigger>
          </TabsList>
        </Tabs>
        {tab === 'ia' ? (
          <EmailChat conta={conta} pasta={pasta} uid={uid} />
        ) : (
          <>
        {m.invite && <InviteCard invite={m.invite} ics={`/api/email/mensagens/${uid}/anexos/${m.invite.index}?${q}&baixar=1`} />}
        {m.attachments.length > 0 && (
          <div className="mt-4 flex flex-wrap gap-2">
            {m.attachments.map((a) => (
              <button
                key={a.index}
                onClick={() => setViewing({ fileName: a.fileName, contentType: a.contentType, src: `/api/email/mensagens/${uid}/anexos/${a.index}?${q}`, description: size(a.size) })}
                className="flex items-center gap-1.5 rounded-full bg-surface-2 px-3 py-1 text-[12.5px] hover:bg-muted"
              >
                <Paperclip className="size-3 text-muted-foreground" />
                {a.fileName}
                <span className="text-muted-foreground">{size(a.size)}</span>
              </button>
            ))}
          </div>
        )}
        <div className="mt-5 border-t border-line pt-5">
          {srcDoc ? (
            <iframe ref={frame} title="Mensagem" srcDoc={srcDoc} sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" onLoad={fit} className={cn('w-full border-0', dark ? 'bg-[#f4f4f4] [filter:invert(1)_hue-rotate(180deg)]' : 'bg-white')} />
          ) : (
            <div className="text-[14px] break-words whitespace-pre-wrap">{m.text}</div>
          )}
        </div>
          </>
        )}
      </div>
      <AttachmentViewer file={viewing} converts onClose={() => setViewing(null)} />
    </article>
  )
}

function watchTheme(onChange: () => void) {
  const o = new MutationObserver(onChange)
  o.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
  return () => o.disconnect()
}

type Turn = { role: 'eu' | 'ia'; text: string }
// A conversa de cada e-mail fica guardada enquanto o app está aberto: voltar à aba não gera tudo de novo.
const chats = new Map<string, Turn[]>()

function EmailChat({ conta, pasta, uid }: { conta: string; pasta: string; uid: number }) {
  const key = `${conta}/${pasta}/${uid}`
  const [turns, setTurns] = useState<Turn[]>(() => chats.get(key) ?? [])
  const [question, setQuestion] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const end = useRef<HTMLDivElement>(null)

  const ask = useCallback(
    async (history: Turn[], q?: string) => {
      const shown = q ? [...history, { role: 'eu' as const, text: q }] : history
      setTurns(shown)
      setBusy(true)
      setError(null)
      try {
        const r = await api<{ text: string }>('/email/ia', { method: 'POST', body: { conta, pasta, uid, history, question: q } })
        const next = [...shown, { role: 'ia' as const, text: r.text }]
        chats.set(key, next)
        setTurns(next)
      } catch (e) {
        setError(e instanceof ApiError ? e.message : 'Falhou')
      } finally {
        setBusy(false)
      }
    },
    [conta, pasta, uid, key],
  )

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end', behavior: 'smooth' })
  }, [turns, busy])

  const send = () => {
    const q = question.trim()
    if (!q || busy) return
    setQuestion('')
    ask(turns, q)
  }

  return (
    <div className="mt-5 flex flex-col gap-4">
      {turns.map((t, i) =>
        t.role === 'eu' ? (
          <div key={i} className="max-w-[80%] self-end rounded-2xl bg-surface-2 px-3.5 py-2 text-[14px] whitespace-pre-wrap">
            {t.text}
          </div>
        ) : (
          <Markdown key={i} text={t.text} className="text-[14px]" />
        ),
      )}
      {!turns.length && !busy && !error && (
        <div className="flex flex-col items-start gap-3 rounded-[12px] border border-line p-4">
          <span className="text-[13px] text-muted-foreground">A IA lê o e-mail inteiro, com as respostas citadas, e resume o que importa. Ou pergunte direto aqui embaixo.</span>
          <Button size="sm" onClick={() => ask([])}>
            <Sparkles className="size-3.5" />
            Gerar resumo
          </Button>
        </div>
      )}
      {busy && (
        <div className="flex items-center gap-2 text-[13px] text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" />
          {turns.length ? 'Pensando…' : 'Lendo o e-mail inteiro…'}
        </div>
      )}
      {error && (
        <div className="flex items-center gap-3 rounded-[10px] bg-danger-soft px-3 py-2 text-[13px] text-danger">
          {error}
          {!turns.length && (
            <button className="underline underline-offset-2" onClick={() => ask([])}>
              Tentar de novo
            </button>
          )}
        </div>
      )}
      <div ref={end} className="sticky bottom-0 -mx-1 bg-background px-1 pt-2 pb-1">
        <div className="flex items-end gap-2">
          <Textarea
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                send()
              }
            }}
            placeholder="Pergunte sobre este e-mail (Enter envia)"
            className="max-h-40 min-h-10 resize-none"
            rows={1}
          />
          <Button onClick={send} disabled={busy || !question.trim()}>
            Perguntar
          </Button>
        </div>
      </div>
    </div>
  )
}

const STATUS: Record<string, string> = { accepted: 'aceitou', declined: 'recusou', tentative: 'talvez' }

function InviteCard({ invite: v, ics }: { invite: NonNullable<EmailMessage['invite']>; ics: string }) {
  const [all, setAll] = useState(false)
  const start = new Date(v.start)
  const end = v.end ? new Date(v.end) : null
  const cancelled = v.method === 'cancelado'
  const day = start.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
  const hour = (d: Date) => d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
  const time = v.allDay ? 'O dia todo' : `${hour(start)}${end ? ` – ${hour(end)}` : ''}`
  const people = all ? v.attendees : v.attendees.slice(0, 4)
  const name = (p: { name: string; address: string }) => p.name || p.address
  return (
    <div className="mt-4 flex gap-4 rounded-[12px] border border-line p-4">
      <div className={cn('flex w-14 shrink-0 flex-col overflow-hidden rounded-[10px] border border-line text-center', cancelled && 'opacity-60')}>
        <span className={cn('py-0.5 text-[11px] font-medium text-white uppercase', cancelled ? 'bg-[#a3a3a3]' : 'bg-[#e5484d]')}>
          {start.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '')}
        </span>
        <span className="py-1 text-[22px] leading-none font-semibold">{start.getDate()}</span>
        <span className="pb-1 text-[10.5px] text-muted-foreground">{start.toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '')}</span>
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5 text-[13px]">
        <div className="flex flex-wrap items-center gap-2">
          <span className={cn('text-[15px] font-medium', cancelled && 'line-through decoration-muted-foreground')}>{v.title.replace(/^(Cancelado|Canceled|Cancelled):\s*/i, '')}</span>
          <Badge variant="secondary" className={cn(cancelled ? 'bg-danger-soft text-danger' : 'bg-info-soft text-info')}>
            {cancelled ? 'Cancelado' : v.method === 'resposta' ? 'Resposta' : 'Convite'}
          </Badge>
          {v.recurring && <span className="text-[12px] text-muted-foreground">evento de uma série</span>}
        </div>
        <div className="flex items-center gap-2 text-muted-foreground">
          <Clock className="size-3.5 shrink-0" />
          <span className="first-letter:uppercase">{day}</span>· {time}
        </div>
        {v.location && (
          <div className="flex items-center gap-2 text-muted-foreground">
            <MapPin className="size-3.5 shrink-0" />
            <span className="truncate">{v.location}</span>
          </div>
        )}
        {(v.organizer || v.attendees.length > 0) && (
          <div className="flex items-start gap-2 text-muted-foreground">
            <Users className="mt-0.5 size-3.5 shrink-0" />
            <span className="min-w-0">
              {v.organizer && <span className="text-foreground">{name(v.organizer)} (organizador)</span>}
              {people.map((p) => (
                <span key={p.address}>
                  {', '}
                  {name(p)}
                  {p.status && STATUS[p.status] && <span className="text-[12px]"> · {STATUS[p.status]}</span>}
                </span>
              ))}
              {v.attendees.length > 4 && (
                <button className="ml-1 text-foreground underline-offset-2 hover:underline" onClick={() => setAll(!all)}>
                  {all ? 'mostrar menos' : `e mais ${v.attendees.length - 4} pessoas`}
                </button>
              )}
            </span>
          </div>
        )}
        <div className="mt-1.5 flex flex-wrap gap-2">
          {v.link && !cancelled && (
            <Button size="sm" asChild>
              <a href={v.link} target="_blank" rel="noreferrer">
                <Video className="size-3.5" />
                Entrar na reunião
              </a>
            </Button>
          )}
          <Button size="sm" variant="outline" asChild>
            <a href={ics} download="convite.ics">
              <CalendarPlus className="size-3.5" />
              {cancelled ? 'Baixar o cancelamento (.ics)' : 'Adicionar à agenda'}
            </a>
          </Button>
        </div>
      </div>
    </div>
  )
}
