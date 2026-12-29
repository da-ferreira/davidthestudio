import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { Check, Copy, ExternalLink, Loader2, MoreHorizontal, Plus, Search, X } from 'lucide-react'
import type { Demanda, DemandaDetail, DemandaEditOptions, DemandaOrigem, DemandaPage, DemandaQuery, DemandasMeta } from '@studio/shared'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Topbar } from '@/components/topbar'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { Demanda as DemandaTela } from '@/pages/demanda'
import { timeAgo } from '@/components/notifications'
import { NovaDemanda } from '@/components/nova-demanda'
import { DemandaStatusBadge, DueDate, isDueDateSettled, Priority } from '@/components/demanda-badges'
import { ApiError, api } from '@/lib/api'
import { demandaClipboard } from '@/lib/demanda'
import { cn } from '@/lib/utils'

// Radix Select não aceita valor vazio.
const ALL = '_todos'

const ESCOPOS: { id: NonNullable<DemandaQuery['escopo']>; label: string }[] = [
  { id: 'atribuidas', label: 'Atribuídas a mim' },
  { id: 'responsavel', label: 'Sou responsável' },
  { id: 'observando', label: 'Observando' },
  { id: 'criadas', label: 'Criadas por mim' },
  { id: 'todas', label: 'Todas que vejo' },
]

const PRAZOS: { id: NonNullable<DemandaQuery['prazo']>; label: string }[] = [
  { id: 'atrasadas', label: 'Atrasadas' },
  { id: 'hoje', label: 'Vencem hoje' },
  { id: 'semana', label: 'Vencem nesta semana' },
  { id: 'sem', label: 'Sem prazo' },
]

const ORDENS: { id: NonNullable<DemandaQuery['ordem']>; label: string }[] = [
  { id: 'atualizacao', label: 'Atualizadas recentemente' },
  { id: 'prazo', label: 'Prazo mais próximo' },
  { id: 'prioridade', label: 'Maior prioridade' },
  { id: 'criacao', label: 'Criadas recentemente' },
  { id: 'id', label: 'Número' },
]

const ORIGENS: Record<DemandaOrigem, string> = { openproject: 'OpenProject', github: 'GitHub' }
const ORIGEM_KEY = 'studio.demandas.origem'

// Só a primeira lista depois de recarregar (F5, Ctrl+R, ⌘R) pula o cache do daemon.
let reloaded = (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type === 'reload'

const FILTER_KEYS = ['escopo', 'situacao', 'status', 'projeto', 'tipo', 'prioridade', 'prazo', 'q', 'ordem', 'visao'] as const

// Filtro em uso fica destacado para não esquecer que a lista está recortada.
function FilterSelect({ value, onChange, all, options, active }: { value: string; onChange: (v: string) => void; all?: string; options: { id: string; label: string }[]; active?: boolean }) {
  return (
    <Select value={value || ALL} onValueChange={(v) => onChange(v === ALL ? '' : v)}>
      <SelectTrigger size="sm" className={cn('w-auto max-w-[240px] gap-1.5', (active ?? !!value) && 'border-foreground bg-foreground text-background dark:bg-foreground [&_svg]:text-background')}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {all && <SelectItem value={ALL}>{all}</SelectItem>}
        {options.map((o) => (
          <SelectItem key={o.id} value={o.id}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

// As opções vêm do formulário do OpenProject só ao abrir: os status permitidos dependem do atual.
function StatusCell({ d, meta, onChange, onError }: { d: Demanda; meta: DemandasMeta | null; onChange: (d: Demanda) => void; onError: (m: string) => void }) {
  const [options, setOptions] = useState<{ id: string; name: string }[] | null>(null)
  const [saving, setSaving] = useState(false)
  const load = (open: boolean) => {
    if (!open) return
    setOptions(null)
    api<DemandaEditOptions>(`/demandas/${d.id}/opcoes`)
      .then((o) => setOptions(o.status?.options ?? []))
      .catch((e) => {
        setOptions([])
        onError(e instanceof ApiError ? e.message : 'Falhou')
      })
  }
  const save = (status: string) => {
    setSaving(true)
    api<DemandaDetail>(`/demandas/${d.id}`, { method: 'PATCH', body: { status } })
      .then((n) => onChange({ ...d, status: n.status, updatedAt: n.updatedAt }))
      .catch((e) => onError(e instanceof ApiError ? e.message : 'Falhou'))
      .finally(() => setSaving(false))
  }
  return (
    <DropdownMenu onOpenChange={load}>
      <DropdownMenuTrigger asChild disabled={saving} onClick={(e) => e.stopPropagation()}>
        <button type="button" className="flex items-center gap-1.5 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring" title="Alterar status">
          <DemandaStatusBadge status={d.status} meta={meta} />
          {saving && <Loader2 className="size-3.5 animate-spin text-muted-foreground" />}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" onClick={(e) => e.stopPropagation()}>
        <DropdownMenuLabel className="text-muted-foreground">Alterar status</DropdownMenuLabel>
        {!options && (
          <DropdownMenuItem disabled>
            <Loader2 className="animate-spin" />
            Carregando
          </DropdownMenuItem>
        )}
        {options?.length === 0 && <DropdownMenuItem disabled>Sem permissão para alterar</DropdownMenuItem>}
        {options?.map((o) => (
          <DropdownMenuItem key={o.id} onSelect={() => o.id !== d.status?.id && save(o.id)}>
            <DemandaStatusBadge status={o} meta={meta} />
            {o.id === d.status?.id && <Check className="ml-auto" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function RowActions({ d, onError }: { d: Demanda; onError: (m: string) => void }) {
  const [state, setState] = useState<'idle' | 'copying' | 'copied'>('idle')
  // A lista não traz descrição nem comentários; busca a demanda inteira na hora de copiar.
  const copy = () => {
    setState('copying')
    api<DemandaDetail>(`/demandas/${d.id}`)
      .then((full) => navigator.clipboard.writeText(demandaClipboard(full)))
      .then(() => {
        setState('copied')
        setTimeout(() => setState('idle'), 1500)
      })
      .catch((e) => {
        setState('idle')
        onError(e instanceof ApiError ? e.message : 'Não foi possível copiar')
      })
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild onClick={(e) => e.stopPropagation()}>
        <Button size="sm" variant="ghost" className="size-7 p-0 text-muted-foreground" aria-label="Ações da demanda">
          {state === 'copying' ? <Loader2 className="size-4 animate-spin" /> : state === 'copied' ? <Check className="size-4" /> : <MoreHorizontal className="size-4" />}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
        <DropdownMenuItem onSelect={copy}>
          <Copy />
          Copiar demanda
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <a href={d.url} target="_blank" rel="noreferrer">
            <ExternalLink />
            Abrir no {ORIGENS[d.origem]}
          </a>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function AbrirKanban({ kanbans, atual }: { kanbans: DemandasMeta['projects']; atual: string }) {
  const comLink = kanbans.filter((k) => k.url)
  const escolhido = comLink.find((k) => k.id === atual) ?? (comLink.length === 1 ? comLink[0] : null)
  if (escolhido)
    return (
      <Button variant="outline" className="ml-auto" asChild>
        <a href={escolhido.url} target="_blank" rel="noreferrer">
          <ExternalLink className="size-4" />
          Abrir kanban
        </a>
      </Button>
    )
  if (!comLink.length) return <span className="ml-auto" />
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" className="ml-auto">
          <ExternalLink className="size-4" />
          Abrir kanban
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {comLink.map((k) => (
          <DropdownMenuItem key={k.id} asChild>
            <a href={k.url} target="_blank" rel="noreferrer">
              {k.name}
            </a>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

// Colunas do kanban escolhido ou, com vários, a união por nome na ordem de cada board.
function Kanban({ page, meta, projeto, ativas, onOpen }: { page: DemandaPage | null; meta: DemandasMeta | null; projeto: string; ativas: Record<string, string[]>; onOpen: (id: string) => void }) {
  const names = projeto ? (meta?.projects.find((p) => p.id === projeto)?.columns ?? []) : (meta?.statuses.map((s) => s.name) ?? [])
  const items = page?.items ?? []
  const semStatus = items.filter((d) => !d.status || !names.includes(d.status.name))
  const columns = [...(semStatus.length ? [{ name: 'Sem status', items: semStatus }] : []), ...names.map((name) => ({ name, items: items.filter((d) => d.status?.name === name) }))]
  if (!page) return <Skeleton className="h-[420px] w-full rounded-[14px]" />
  return (
    <div className="-mx-4 flex min-h-0 flex-1 snap-x gap-3 overflow-x-auto px-4 pb-2 md:-mx-8 md:px-8">
      {columns.map((c) => {
        const s = meta?.statuses.find((x) => x.name === c.name)
        return (
          <div key={c.name} className="flex max-h-[calc(100vh-290px)] w-[300px] shrink-0 flex-col rounded-[22px] border border-line bg-surface p-1">
            <div className="flex flex-col gap-0.5 px-3.5 pt-3 pb-2">
              <div className="flex items-center gap-2 font-medium">
                <span className="size-3 rounded-full border-2" style={{ borderColor: s?.color ?? 'var(--muted-foreground)' }} />
                {c.name}
                <span className="rounded-full bg-muted px-1.5 text-[12px] text-muted-foreground">{c.items.length}</span>
              </div>
              {s?.description && <span className="text-[12.5px] text-muted-foreground">{s.description}</span>}
            </div>
            <div className="flex min-h-0 flex-col gap-2 overflow-y-auto px-2 pb-2">
              {c.items.map((d) => (
                <div key={d.id} onClick={() => onOpen(d.id)} className="flex cursor-pointer flex-col gap-1.5 rounded-[16px] border border-line bg-background px-3.5 py-3 shadow-[0_1px_2px_rgb(0_0_0/0.04),0_4px_12px_-6px_rgb(0_0_0/0.08)] hover:border-foreground/20">
                  <div className="flex items-center gap-2">
                    <a href={d.url} target="_blank" rel="noreferrer" title="Abrir no GitHub" onClick={(e) => e.stopPropagation()} className="truncate font-mono text-[12px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">
                      {d.label}
                    </a>
                    {ativas[d.id] && (
                      <span title={`Claude rodando: ${ativas[d.id].join('; ')}`} className="ml-auto flex shrink-0 items-center gap-1.5 rounded-full bg-success-soft px-2 py-0.5 text-[11.5px] font-medium text-success">
                        <span className="size-1.5 animate-pulse rounded-full bg-current" />
                        Claude
                      </span>
                    )}
                  </div>
                  <span className="font-medium leading-snug">{d.subject}</span>
                  {(d.priority || d.dueDate || (!projeto && d.project)) && (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-muted-foreground">
                      {!projeto && d.project && <span className="truncate">{d.project.name}</span>}
                      {d.priority && <Priority priority={d.priority} />}
                      {d.dueDate && <DueDate date={d.dueDate} closed={isDueDateSettled(d.status, meta)} />}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )
      })}
    </div>
  )
}

export function Demandas() {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [meta, setMeta] = useState<DemandasMeta | null>(null)
  const [page, setPage] = useState<DemandaPage | null>(null)
  const [more, setMore] = useState(1)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState(params.get('q') ?? '')
  const [creating, setCreating] = useState(false)
  const origem: DemandaOrigem = (params.get('origem') ?? localStorage.getItem(ORIGEM_KEY)) === 'github' ? 'github' : 'openproject'
  // Os filtros de uma origem não valem na outra (status, projetos e tipos são outros).
  const switchOrigem = (o: string) => {
    localStorage.setItem(ORIGEM_KEY, o)
    setSearch('')
    setMeta(null)
    setPage(null)
    setError(null)
    setParams(new URLSearchParams({ origem: o }), { replace: true })
  }

  const get = (k: (typeof FILTER_KEYS)[number]) => params.get(k) ?? ''
  // Várias chaves de uma vez: duas chamadas seguidas de setParams perderiam a primeira.
  const setMany = (values: Partial<Record<(typeof FILTER_KEYS)[number], string>>) =>
    setParams(
      (p) => {
        for (const [k, v] of Object.entries(values)) {
          if (v) p.set(k, v)
          else p.delete(k)
        }
        return p
      },
      { replace: true },
    )
  const set = (k: (typeof FILTER_KEYS)[number], v: string) => setMany({ [k]: v })
  // A demanda abre num painel ao lado da lista (?d=); o expandir do painel leva à tela cheia.
  const aberta = params.get('d')
  const abrir = (id: string) =>
    setParams((p) => {
      p.set('d', id)
      return p
    })
  const fechar = () =>
    setParams((p) => {
      p.delete('d')
      return p
    })
  // No GitHub quase ninguém atribui as issues do kanban; por isso lá o padrão é ver todas.
  const escopoPadrao = origem === 'github' ? 'todas' : 'atribuidas'
  const outras = origem === 'openproject' && get('escopo') === 'outras'
  // No GitHub o padrão é o kanban; a lista fica salva no link como visao=lista.
  const kanban = origem === 'github' && get('visao') !== 'lista'
  const query = { origem, escopo: escopoPadrao, ...Object.fromEntries(FILTER_KEYS.flatMap((k) => (k !== 'visao' && params.get(k) ? [[k, params.get(k)!]] : []))), ...(kanban ? { visao: 'kanban' } : {}) }
  const queryKey = new URLSearchParams(query).toString()
  const hasFilters = FILTER_KEYS.some((k) => k !== 'situacao' && k !== 'ordem' && k !== 'visao' && params.get(k))

  // No app do Mac só ⌘R recarrega; F5 e Ctrl+R ficam só nesta tela para não roubar o Ctrl+R do terminal.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'F5' && !(e.ctrlKey && e.key.toLowerCase() === 'r')) return
      e.preventDefault()
      location.reload()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Não há evento para isso na lista; uma consulta leve a cada 10 s basta.
  const [ativas, setAtivas] = useState<Record<string, string[]>>({})
  useEffect(() => {
    const load = () =>
      api<Record<string, string[]>>('/demandas/ativas')
        .then(setAtivas)
        .catch(() => {})
    load()
    const t = setInterval(load, 10_000)
    return () => clearInterval(t)
  }, [])

  useEffect(() => {
    let stale = false
    api<DemandasMeta>(`/demandas/meta?origem=${origem}`)
      .then((m) => !stale && setMeta(m))
      .catch((e) => !stale && setError(e instanceof ApiError ? e.message : 'Falhou'))
    return () => {
      stale = true
    }
  }, [origem])

  // Busca só depois de uma pausa na digitação.
  useEffect(() => {
    const t = setTimeout(() => search !== get('q') && set('q', search), 350)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search])

  useEffect(() => {
    let stale = false
    setLoading(true)
    setMore(1)
    const fresco = reloaded
    reloaded = false
    api<DemandaPage>(`/demandas?${queryKey}${fresco ? '&fresco=1' : ''}`)
      .then((p) => !stale && (setPage(p), setError(null)))
      .catch((e) => !stale && setError(e instanceof ApiError ? e.message : 'Falhou'))
      .finally(() => !stale && setLoading(false))
    return () => {
      stale = true
    }
  }, [queryKey])

  const loadMore = () => {
    const next = more + 1
    setLoading(true)
    api<DemandaPage>(`/demandas?${new URLSearchParams({ ...query, pagina: String(next) })}`)
      .then((p) => {
        setPage((cur) => cur && { ...p, items: [...cur.items, ...p.items] })
        setMore(next)
      })
      .finally(() => setLoading(false))
  }

  const notConnected = error?.includes('Conexões')
  const situacao = get('situacao') || 'abertas'
  const statuses =
    meta?.statuses.filter((s) => (situacao === 'fechadas' ? s.closed : situacao === 'todas' ? true : !s.closed && s.testing === (situacao === 'teste'))) ?? []

  return (
    <>
      <Topbar crumbs={['Demandas']} />
      <div className="flex min-w-0 flex-1 flex-col gap-6 px-4 py-5 md:px-8 md:py-7">
        <div className="flex flex-wrap items-end gap-4">
          <div className="flex flex-col gap-1">
            <h1 className="text-[30px] font-semibold tracking-[-0.03em]">Demandas</h1>
            <span className="text-muted-foreground">
              {origem === 'github' ? 'Dos kanbans do GitHub' : outras ? 'Dos projetos do OpenProject que você acessa, sem estar no seu nome' : 'Do OpenProject'}
              {page && ` · ${page.total} ${page.total === 1 ? 'demanda' : 'demandas'}`}
            </span>
          </div>
          {origem === 'github' && !notConnected && <AbrirKanban kanbans={meta?.projects ?? []} atual={get('projeto')} />}
          {origem === 'github' && !notConnected && (
            <Button onClick={() => setCreating(true)}>
              <Plus className="size-4" />
              Nova demanda
            </Button>
          )}
          {origem === 'openproject' && !notConnected && (
            <Tabs value={outras ? 'outras' : 'minhas'} onValueChange={(v) => setMany({ escopo: v === 'outras' ? 'outras' : '' })} className="md:ml-auto">
              <TabsList>
                <TabsTrigger value="minhas">Minhas</TabsTrigger>
                <TabsTrigger value="outras">Dos meus projetos</TabsTrigger>
              </TabsList>
            </Tabs>
          )}
          <Tabs value={origem} onValueChange={switchOrigem} className={cn(notConnected && 'md:ml-auto')}>
            <TabsList>
              {Object.entries(ORIGENS).map(([id, name]) => (
                <TabsTrigger key={id} value={id}>
                  {name}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </div>

        {notConnected ? (
          <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed py-16 text-center">
            <div className="font-medium">{origem === 'github' ? 'Kanbans do GitHub não escolhidos' : 'OpenProject não conectado'}</div>
            <p className="max-w-sm text-muted-foreground">{origem === 'github' ? error : 'Conecte com o endereço e um token de API para ver as suas demandas aqui.'}</p>
            <Button className="mt-2" onClick={() => navigate('/conexoes')}>
              Ir para Conexões
            </Button>
          </div>
        ) : (
          <>
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-3">
                {origem === 'github' && (
                  <Tabs value={kanban ? 'kanban' : 'lista'} onValueChange={(v) => setMany({ visao: v === 'lista' ? 'lista' : '', status: '', ordem: '' })}>
                    <TabsList>
                      <TabsTrigger value="kanban">Kanban</TabsTrigger>
                      <TabsTrigger value="lista">Lista</TabsTrigger>
                    </TabsList>
                  </Tabs>
                )}
                {!kanban && (
                  <Tabs value={get('situacao') || 'abertas'} onValueChange={(v) => setMany({ status: '', situacao: v === 'abertas' ? '' : v })}>
                    <TabsList>
                      <TabsTrigger value="abertas">Abertas</TabsTrigger>
                      <TabsTrigger value="teste">Em teste</TabsTrigger>
                      <TabsTrigger value="fechadas">Finalizadas</TabsTrigger>
                      <TabsTrigger value="todas">Todas</TabsTrigger>
                    </TabsList>
                  </Tabs>
                )}
                <div className="relative w-full md:ml-auto md:w-[280px]">
                  <Search className="absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                  <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar por assunto ou número" className="h-8 pl-8" />
                </div>
                {kanban ? (
                  <FilterSelect value={get('ordem')} onChange={(v) => set('ordem', v)} all="Ordem do kanban" active={false} options={ORDENS} />
                ) : (
                  <FilterSelect value={get('ordem') || 'atualizacao'} onChange={(v) => set('ordem', v === 'atualizacao' ? '' : v)} active={false} options={ORDENS} />
                )}
              </div>
              {/* No celular os filtros ficam numa linha que rola de lado, em vez de empilhar antes da lista. */}
              <div className="-mx-4 flex items-center gap-2 overflow-x-auto px-4 *:shrink-0 md:mx-0 md:flex-wrap md:px-0">
                {!outras && (
                  <FilterSelect value={get('escopo') || escopoPadrao} onChange={(v) => set('escopo', v === escopoPadrao ? '' : v)} active={!!get('escopo')} options={ESCOPOS.filter((e) => !meta || meta.scopes.includes(e.id))} />
                )}
                <FilterSelect value={get('projeto')} onChange={(v) => set('projeto', v)} all={origem === 'github' ? 'Todos os kanbans' : 'Todos os projetos'} options={meta?.projects.map((p) => ({ id: p.id, label: p.name })) ?? []} />
                <FilterSelect value={get('tipo')} onChange={(v) => set('tipo', v)} all="Todos os tipos" options={meta?.types.map((t) => ({ id: t.id, label: t.name })) ?? []} />
                {!kanban && <FilterSelect value={get('status')} onChange={(v) => set('status', v)} all="Todos os status" options={statuses.map((s) => ({ id: s.id, label: s.name }))} />}
                <FilterSelect value={get('prioridade')} onChange={(v) => set('prioridade', v)} all="Qualquer prioridade" options={meta?.priorities.map((p) => ({ id: p.id, label: p.name })) ?? []} />
                <FilterSelect value={get('prazo')} onChange={(v) => set('prazo', v)} all="Qualquer prazo" options={PRAZOS} />
                {(outras ? FILTER_KEYS.some((k) => k !== 'situacao' && k !== 'ordem' && k !== 'escopo' && params.get(k)) : hasFilters) && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-muted-foreground"
                    onClick={() => {
                      setSearch('')
                      setMany({ escopo: outras ? 'outras' : '', status: '', projeto: '', tipo: '', prioridade: '', prazo: '', q: '' })
                    }}
                  >
                    <X className="size-3.5" />
                    Limpar filtros
                  </Button>
                )}
              </div>
            </div>

            {error && <span className="text-[13px] text-destructive">{error}</span>}

            {kanban ? (
              <Kanban page={page} meta={meta} projeto={get('projeto')} ativas={ativas} onOpen={abrir} />
            ) : (
            <div className="@container/tabela overflow-hidden rounded-[22px] border border-line shadow-[0_1px_2px_rgb(0_0_0/0.03)]">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className={cn('pl-5 @max-md/tabela:hidden', origem === 'github' ? 'w-[180px] @max-xl/tabela:w-[110px]' : 'w-[80px]')}>#</TableHead>
                    <TableHead className="@max-md/tabela:pl-4">Assunto</TableHead>
                    <TableHead className="w-[170px] @max-xl/tabela:w-[130px]">Status</TableHead>
                    <TableHead className="w-[120px] @max-3xl/tabela:hidden">Prioridade</TableHead>
                    <TableHead className="w-[190px] @max-xl/tabela:hidden">Prazo</TableHead>
                    {outras && <TableHead className="w-[170px] @max-3xl/tabela:hidden">Atribuída a</TableHead>}
                    <TableHead className="w-[110px] @max-3xl/tabela:hidden">Atualizada</TableHead>
                    <TableHead className="w-[52px] pr-3" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {!page &&
                    loading &&
                    Array.from({ length: 6 }, (_, i) => (
                      <TableRow key={i}>
                        <TableCell colSpan={outras ? 8 : 7} className="px-5">
                          <Skeleton className="h-5 w-full" />
                        </TableCell>
                      </TableRow>
                    ))}
                  {page?.items.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={outras ? 8 : 7} className="py-12 text-center text-muted-foreground">
                        Nenhuma demanda com esses filtros
                        {!get('escopo') && escopoPadrao !== 'todas' && !outras && (
                          <Button size="sm" variant="outline" className="ml-3" onClick={() => set('escopo', 'todas')}>
                            Ver todas que vejo
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  )}
                  {page?.items.map((d) => (
                    <TableRow key={d.id} className={cn('cursor-pointer', d.id === aberta && 'bg-muted')} onClick={() => abrir(d.id)}>
                      <TableCell className="max-w-0 truncate pl-5 font-mono text-[13px] text-muted-foreground @max-md/tabela:hidden">
                        <a href={d.url} target="_blank" rel="noreferrer" title={`Abrir no ${ORIGENS[d.origem]}`} onClick={(e) => e.stopPropagation()} className="underline-offset-2 hover:text-foreground hover:underline">
                          {d.label}
                        </a>
                      </TableCell>
                      <TableCell className="max-w-0 @max-md/tabela:pl-4">
                        <div className="flex items-center gap-2">
                          <Link to={`/demandas/${d.id}`} className="truncate font-medium" onClick={(e) => e.stopPropagation()}>
                            {d.subject}
                          </Link>
                          {ativas[d.id] && (
                            <span title={`Claude rodando: ${ativas[d.id].join('; ')}`} className="flex shrink-0 items-center gap-1.5 rounded-full bg-success-soft px-2 py-0.5 text-[12px] font-medium text-success">
                              <span className="size-1.5 animate-pulse rounded-full bg-current" />
                              Claude
                            </span>
                          )}
                        </div>
                        <span className="block truncate text-[12.5px] text-muted-foreground">
                          <span className="hidden font-mono @max-md/tabela:inline">{d.label} · </span>
                          {[d.project?.name, d.type?.name].filter(Boolean).join(' · ')}
                        </span>
                      </TableCell>
                      <TableCell>
                        {d.origem === 'openproject' ? (
                          <StatusCell d={d} meta={meta} onError={setError} onChange={(n) => setPage((cur) => cur && { ...cur, items: cur.items.map((i) => (i.id === n.id ? n : i)) })} />
                        ) : (
                          <DemandaStatusBadge status={d.status} meta={meta} />
                        )}
                      </TableCell>
                      <TableCell className="@max-3xl/tabela:hidden">
                        <Priority priority={d.priority} />
                      </TableCell>
                      <TableCell className="@max-xl/tabela:hidden">
                        <DueDate date={d.dueDate} closed={isDueDateSettled(d.status, meta)} />
                      </TableCell>
                      {outras && <TableCell className="max-w-0 truncate text-muted-foreground @max-3xl/tabela:hidden">{d.assignee?.name || '—'}</TableCell>}
                      <TableCell className="text-muted-foreground @max-3xl/tabela:hidden">{timeAgo(d.updatedAt)}</TableCell>
                      <TableCell className="pr-3">
                        <RowActions d={d} onError={setError} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            )}
            {!kanban && page && page.items.length < page.total && (
              <Button variant="outline" className="self-center" disabled={loading} onClick={loadMore}>
                Carregar mais ({page.total - page.items.length})
              </Button>
            )}
          </>
        )}
      </div>
      {origem === 'github' && <NovaDemanda open={creating} onOpenChange={setCreating} kanban={get('projeto') || undefined} />}
      <Sheet open={!!aberta} onOpenChange={(o) => !o && fechar()}>
        <SheetContent side="right" showCloseButton={false} aria-describedby={undefined} className="gap-0 p-0 max-md:w-screen!" style={{ width: 'min(1040px, 88vw)', maxWidth: 'none' }}>
          <SheetTitle className="sr-only">Demanda</SheetTitle>
          <div className="flex h-full min-h-0 flex-col overflow-y-auto">{aberta && <DemandaTela key={aberta} id={aberta} painel={{ onClose: fechar }} />}</div>
        </SheetContent>
      </Sheet>
    </>
  )
}
