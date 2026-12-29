import { useEffect, useRef, useState } from 'react'
import { basicSetup } from 'codemirror'
import { languages } from '@codemirror/language-data'
import { LanguageDescription } from '@codemirror/language'
import { Compartment, EditorState } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { oneDark } from '@codemirror/theme-one-dark'
import { ArrowLeft, Brain, Check, Copy, Loader2, Pencil, ChevronRight, File, FilePlus, Folder, FolderPlus, GitBranch, type LucideIcon, PanelRightClose, RotateCw, ScrollText, Search, Smartphone, Sparkles, Trash2 } from 'lucide-react'
import type { OficinaContext, OficinaContextDetail, OficinaDoc, OficinaEntry, OficinaFile, OficinaRepo, OficinaRepoSummary } from '@studio/shared'
import { FileBlock } from '@/components/file-block'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from '@/components/ui/context-menu'
import { Switch } from '@/components/ui/switch'
import { ApiError, api } from '@/lib/api'
import { useAppleIa } from '@/lib/apple-ia'
import { cn } from '@/lib/utils'

const MIN_WIDTH = 280

type View = { kind: 'file'; path: string } | { kind: 'instrucoes' | 'memorias' | 'alteracoes' | 'contexto' | 'repos' }

function usePoll<T>(url: string, every: number, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null)
  useEffect(() => {
    const load = () =>
      api<T>(url)
        .then(setData)
        .catch(() => {})
    load()
    // Com a janela escondida não atualiza; volta a atualizar quando ela reaparece.
    const timer = setInterval(() => !document.hidden && load(), every)
    return () => clearInterval(timer)
  }, [url, ...deps])
  return data
}

// Painel lateral da Oficina, no jeito do app do Claude: ambiente, contexto e alterações em cima, arquivos embaixo.
export function OficinaPanel({ terminalId, place, onClose }: { terminalId: string; place: { name: string; path: string }; onClose: () => void }) {
  const base = `/terminais/${encodeURIComponent(terminalId)}`
  const [width, setWidth] = useState(MIN_WIDTH)
  const [stack, setStack] = useState<View[]>([])
  const [root, setRoot] = useState<string | null>(null)
  const view = stack.at(-1)
  const push = (v: View) => setStack((s) => [...s, v])
  const pop = () => setStack((s) => s.slice(0, -1))
  const openFile = (path: string) => push({ kind: 'file', path })

  const repos = usePoll<OficinaRepoSummary[]>(`${base}/alteracoes/resumo`, 15000)
  const ctx = usePoll<OficinaContext>(`${base}/contexto`, 10000)
  // Recarrega as contagens ao voltar de uma das listas (pode ter apagado uma memória).
  const instructions = usePoll<OficinaDoc[]>(`${base}/instrucoes`, 60000, [stack.length])
  const memories = usePoll<OficinaDoc[]>(`${base}/memorias`, 60000, [stack.length])

  const drag = (e: React.PointerEvent) => {
    e.preventDefault()
    const startX = e.clientX
    const startW = width
    const move = (ev: PointerEvent) => setWidth(Math.min(window.innerWidth * 0.7, Math.max(MIN_WIDTH, startW + startX - ev.clientX)))
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      document.body.style.cursor = ''
    }
    document.body.style.cursor = 'col-resize'
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const shown = (p: string) => (root && p.startsWith(root + '/') ? p.slice(root.length + 1) : p.replace(/^\/Users\/[^/]+/, '~'))
  const added = repos?.reduce((n, r) => n + r.added, 0) ?? 0
  const removed = repos?.reduce((n, r) => n + r.removed, 0) ?? 0
  const changed = repos?.reduce((n, r) => n + r.files, 0) ?? 0
  const used = ctx ? Math.min(100, Math.round((ctx.used / ctx.window) * 100)) : null

  return (
    <aside style={{ width }} className="relative max-w-[50%] min-w-0 shrink-0 overflow-hidden border-l bg-surface @max-3xl/oficina:absolute @max-3xl/oficina:inset-0 @max-3xl/oficina:z-10 @max-3xl/oficina:w-full! @max-3xl/oficina:max-w-none @max-3xl/oficina:border-0">
      {/* Absoluto: a lista comprida não pode ditar a altura da página, senão a janela inteira rola. */}
      <div className="absolute inset-0 flex flex-col">
        {view?.kind === 'file' ? (
          <Editor base={base} path={view.path} label={shown(view.path)} onBack={pop} />
        ) : view?.kind === 'contexto' ? (
          <ContextDetail base={base} shown={shown} onBack={pop} />
        ) : view?.kind === 'alteracoes' ? (
          <SubView title="Alterações" onBack={pop}>
            <Changes base={base} />
          </SubView>
        ) : view?.kind === 'repos' ? (
          <SubView title="Repositórios" onBack={pop}>
            <Repos repos={repos} onChanges={() => push({ kind: 'alteracoes' })} />
          </SubView>
        ) : view ? (
          <SubView title={view.kind === 'instrucoes' ? 'Instruções' : 'Memória'} onBack={pop}>
            <Docs base={base} kind={view.kind} onOpen={openFile} shown={shown} />
          </SubView>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3 scroll-discreto">
            <section className="flex shrink-0 flex-col rounded-[18px] border bg-card p-1.5">
              <div className="flex h-8 items-center px-2.5 text-[13px] font-medium text-muted-foreground">
                Ambiente
                <Button size="sm" variant="ghost" className="ml-auto size-7 p-0 text-muted-foreground" aria-label="Recolher o painel" title="Recolher o painel" onClick={onClose}>
                  <PanelRightClose />
                </Button>
              </div>
              <Item icon={Folder} label="Pasta" value={place.path} mono />
              {repos?.length === 1 ? (
                <Item icon={GitBranch} label="Branch" value={repos[0].branch ?? 'sem branch'} mono />
              ) : (
                !!repos?.length && <Item icon={GitBranch} label="Repositórios" value={String(repos.length)} onClick={() => push({ kind: 'repos' })} />
              )}
              <Item icon={ScrollText} label="Instruções" value={instructions ? docsLabel(instructions, 'arquivo', 'arquivos') : '…'} onClick={() => push({ kind: 'instrucoes' })} />
              <Item icon={Brain} label="Memória" value={memories ? `${memories.length} ${memories.length === 1 ? 'item' : 'itens'}` : '…'} onClick={() => push({ kind: 'memorias' })} />
              <Remote base={base} />
            </section>
            <button type="button" onClick={() => push({ kind: 'contexto' })} className="flex shrink-0 flex-col gap-2.5 rounded-[18px] border bg-card px-4 py-3.5 text-left hover:border-line-strong">
              <span className="text-[13px] font-medium text-muted-foreground">Contexto</span>
              <span className="h-2.5 w-full overflow-hidden rounded-full bg-muted">
                <span className={cn('block h-full rounded-full', used !== null && used >= 80 ? 'bg-warning' : 'bg-foreground')} style={{ width: `${used ?? 0}%` }} />
              </span>
              <span className="flex items-center text-[13px]">
                <span className="flex-1 font-medium">{ctx ? `${used}% · ${mil(ctx.used)} de ${mil(ctx.window)}` : 'Sem conversa ainda'}</span>
                <span className="font-semibold text-info">Detalhar</span>
              </span>
            </button>
            <button type="button" onClick={() => push({ kind: 'alteracoes' })} className="flex shrink-0 flex-col gap-2 rounded-[18px] border bg-card px-4 py-3.5 text-left hover:border-line-strong">
              <span className="text-[13px] font-medium text-muted-foreground">Alterações</span>
              <span className="flex items-center gap-2 text-[13.5px]">
                {changed ? (
                  <>
                    <span className="flex-1 font-medium">
                      {changed} {changed === 1 ? 'arquivo' : 'arquivos'}
                    </span>
                    <span className="font-mono text-[12.5px] text-success">+{added.toLocaleString('pt-BR')}</span>
                    <span className="font-mono text-[12.5px] text-red-600 dark:text-red-400">−{removed.toLocaleString('pt-BR')}</span>
                  </>
                ) : (
                  <span className="flex-1 text-muted-foreground">{repos ? 'Sem mudanças' : 'Carregando…'}</span>
                )}
                <ChevronRight className="size-4 text-faint" />
              </span>
            </button>
            <Files base={base} onOpen={openFile} onRoot={setRoot} />
          </div>
        )}
      </div>
      <div onPointerDown={drag} className="absolute inset-y-0 left-0 z-10 w-1.5 cursor-col-resize hover:bg-foreground/10" />
    </aside>
  )
}

// Remote Control do Claude Code: continuar a conversa pelo celular ou em claude.ai/code.
function Remote({ base }: { base: string }) {
  const polled = usePoll<{ on: boolean; url: string | null }>(`${base}/remoto`, 5000)
  const [state, setState] = useState<{ on: boolean; url: string | null } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => setState(polled), [polled])
  const toggle = (on: boolean) => {
    setBusy(true)
    setError(null)
    api<{ on: boolean; url: string | null }>(`${base}/remoto`, { method: 'POST', body: { on } })
      .then(setState)
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Falhou'))
      .finally(() => setBusy(false))
  }
  return (
    <>
      <div className="flex h-8 min-w-0 items-center gap-2.5 rounded-md px-2 text-[13px]">
        <Smartphone className="size-4 shrink-0 text-muted-foreground" />
        <span className="shrink-0">Sessão remota</span>
        {state?.url && (
          <a href={state.url} target="_blank" rel="noreferrer" className="truncate text-[12px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline" title={state.url}>
            Abrir
          </a>
        )}
        {busy && <span className="text-[12px] text-muted-foreground">{state?.on ? 'Desligando…' : 'Conectando…'}</span>}
        <Switch size="sm" className="ml-auto" checked={!!state?.on} disabled={busy || !state} onCheckedChange={toggle} aria-label="Sessão remota" />
      </div>
      {error && <span className="px-2 pb-1 text-[12px] text-destructive">{error}</span>}
    </>
  )
}

function Item({ icon: Icon, label, value, mono, onClick }: { icon: LucideIcon; label: string; value: string; mono?: boolean; onClick?: () => void }) {
  const body = (
    <>
      <Icon className="size-4 shrink-0 text-muted-foreground" />
      <span className="w-[84px] shrink-0 text-muted-foreground">{label}</span>
      <span className={cn('min-w-0 flex-1 truncate', mono ? 'font-mono text-[12.5px]' : 'font-medium')} title={value}>
        {value}
      </span>
      {onClick && <ChevronRight className="size-3.5 shrink-0 text-faint" />}
    </>
  )
  const cls = 'flex h-8 min-w-0 items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px]'
  return onClick ? (
    <button type="button" onClick={onClick} className={cn(cls, 'hover:bg-muted')}>
      {body}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  )
}

const mil = (n: number) => (n >= 1000 ? `${Math.round(n / 1000)} mil` : String(n))
// "CLAUDE.md · 2 arquivos": o primeiro pelo nome, para reconhecer de relance.
const docsLabel = (docs: OficinaDoc[], um: string, varios: string) => (docs.length ? `${docs[0].label}${docs.length > 1 ? ` · ${docs.length} ${varios}` : ''}` : `nenhum ${um}`)

function Repos({ repos, onChanges }: { repos: OficinaRepoSummary[] | null; onChanges: () => void }) {
  if (!repos) return <p className="p-3 text-[13px] text-muted-foreground">Carregando…</p>
  return (
    <div className="flex flex-col p-2">
      {repos.map((r) => {
        return (
          <button key={r.name} type="button" disabled={!r.files} onClick={onChanges} className="flex h-8 min-w-0 items-center gap-2.5 rounded-md px-2 text-left text-[13px] enabled:hover:bg-muted">
            <GitBranch className="size-4 shrink-0 text-muted-foreground" />
            <span className="shrink-0 truncate">{r.name}</span>
            <span className="min-w-0 truncate font-mono text-[12px] text-muted-foreground">{r.branch ?? 'sem branch'}</span>
            {r.files > 0 && (
              <span className="ml-auto flex shrink-0 gap-1.5 font-mono text-[12px]">
                <span className="text-success">+{r.added.toLocaleString('pt-BR')}</span>
                <span className="text-red-600 dark:text-red-400">−{r.removed.toLocaleString('pt-BR')}</span>
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}

function SubView({ title, onBack, children }: { title: string; onBack: () => void; children: React.ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-11 shrink-0 items-center gap-1.5 border-b px-2">
        <Button size="sm" variant="ghost" className="size-7 shrink-0 p-0 text-muted-foreground" aria-label="Voltar" title="Voltar" onClick={onBack}>
          <ArrowLeft />
        </Button>
        <span className="font-medium">{title}</span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto scroll-discreto">{children}</div>
    </div>
  )
}

type Creating = { parent: string; dir: boolean }

function Files({ base, onOpen, onRoot }: { base: string; onOpen: (p: string) => void; onRoot: (p: string) => void }) {
  const [dirs, setDirs] = useState<Record<string, OficinaEntry[]>>({})
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<string[] | null>(null)
  const [rootPath, setRootPath] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [creating, setCreating] = useState<Creating | null>(null)
  // Onde foi o clique com o botão direito; null = área vazia, cria na raiz.
  const target = useRef<OficinaEntry | null>(null)
  const [menuFor, setMenuFor] = useState<OficinaEntry | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [removing, setRemoving] = useState<OficinaEntry | null>(null)

  const keyOf = (dir: string) => (dir === rootPath ? '' : dir)
  const load = (dir?: string) =>
    api<OficinaEntry[]>(`${base}/arquivos${dir ? `?path=${encodeURIComponent(dir)}` : ''}`)
      .then((entries) => {
        setDirs((d) => ({ ...d, [dir ?? '']: entries }))
        if (!dir && entries[0]) {
          const r = entries[0].path.slice(0, entries[0].path.lastIndexOf('/'))
          setRootPath(r)
          onRoot(r)
        }
      })
      .catch((e: Error) => setError(e.message))
  const reload = () => {
    load()
    for (const d of open) load(d)
  }
  useEffect(() => {
    load()
  }, [base])

  useEffect(() => {
    if (!query.trim()) return setFound(null)
    const timer = setTimeout(
      () =>
        api<string[]>(`${base}/arquivos/busca?q=${encodeURIComponent(query)}`)
          .then(setFound)
          .catch(() => setFound([])),
      200,
    )
    return () => clearTimeout(timer)
  }, [query, base])

  const toggle = (dir: string) => {
    const next = new Set(open)
    if (next.has(dir)) next.delete(dir)
    else {
      next.add(dir)
      load(dir)
    }
    setOpen(next)
  }

  const startCreate = (dir: boolean) => {
    const e = target.current
    const parent = !e ? rootPath : e.dir ? e.path : e.path.slice(0, e.path.lastIndexOf('/'))
    if (parent !== rootPath && !open.has(parent)) {
      setOpen(new Set(open).add(parent))
      load(parent)
    }
    setQuery('')
    setError(null)
    setCreating({ parent, dir })
  }
  const create = (name: string) => {
    const c = creating
    setCreating(null)
    if (!c || !name.trim()) return
    const p = `${c.parent}/${name.trim()}`
    api(`${base}/arquivos`, { method: 'POST', body: { path: p, dir: c.dir } })
      .then(() => {
        load(keyOf(c.parent) || undefined)
        if (!c.dir) onOpen(p)
      })
      .catch((e: Error) => setError(e.message))
  }

  const parentOf = (p: string) => p.slice(0, p.lastIndexOf('/'))
  // Recarrega a pasta de cima; o que estava aberto dentro do caminho antigo deixa de existir.
  const reloadParent = (p: string) => {
    const parent = parentOf(p)
    setOpen((o) => new Set([...o].filter((d) => d !== p && !d.startsWith(p + '/'))))
    load(keyOf(parent) || undefined)
  }
  const rename = (e: OficinaEntry, name: string) => {
    setRenaming(null)
    if (!name.trim() || name.trim() === e.name) return
    api(`${base}/arquivos/renomear`, { method: 'POST', body: { path: e.path, name: name.trim() } })
      .then(() => reloadParent(e.path))
      .catch((err: Error) => setError(err.message))
  }
  const remove = (e: OficinaEntry) =>
    api(`${base}/arquivos?path=${encodeURIComponent(e.path)}`, { method: 'DELETE' })
      .then(() => reloadParent(e.path))
      .catch((err: Error) => setError(err.message))

  const newRow = (depth: number) =>
    creating && (
      <div style={{ paddingLeft: 8 + depth * 14 + 20 }} className="flex h-7 items-center gap-1.5 pr-2">
        {creating.dir ? <Folder className="size-3.5 shrink-0 opacity-70" /> : <File className="size-3.5 shrink-0 opacity-70" />}
        <input
          autoFocus
          placeholder={creating.dir ? 'nome da pasta' : 'nome do arquivo'}
          className="h-6 min-w-0 flex-1 rounded border border-line-strong bg-transparent px-1.5 text-[13px] outline-none"
          onKeyDown={(ev) => {
            if (ev.key === 'Enter') create(ev.currentTarget.value)
            if (ev.key === 'Escape') setCreating(null)
          }}
          onBlur={(ev) => create(ev.currentTarget.value)}
        />
      </div>
    )

  const rows = (entries: OficinaEntry[] | undefined, depth: number): React.ReactNode =>
    entries?.map((e) => (
      <div key={e.path}>
        {renaming === e.path ? (
          <div style={{ paddingLeft: 8 + depth * 14 + 20 }} className="flex h-7 items-center gap-1.5 pr-2">
            {e.dir ? <Folder className="size-3.5 shrink-0 opacity-70" /> : <File className="size-3.5 shrink-0 opacity-70" />}
            <input
              autoFocus
              defaultValue={e.name}
              // Seleciona só o nome, sem a extensão, como no VS Code.
              onFocus={(ev) => ev.currentTarget.setSelectionRange(0, e.dir || e.name.lastIndexOf('.') <= 0 ? e.name.length : e.name.lastIndexOf('.'))}
              className="h-6 min-w-0 flex-1 rounded border border-line-strong bg-transparent px-1.5 text-[13px] outline-none"
              onKeyDown={(ev) => {
                if (ev.key === 'Enter') rename(e, ev.currentTarget.value)
                if (ev.key === 'Escape') setRenaming(null)
              }}
              onBlur={(ev) => rename(e, ev.currentTarget.value)}
            />
          </div>
        ) : (
          <button
            type="button"
            onClick={() => (e.dir ? toggle(e.path) : onOpen(e.path))}
            onContextMenu={() => {
              target.current = e
              setMenuFor(e)
            }}
            style={{ paddingLeft: 8 + depth * 14 }}
            className={cn('flex h-7 w-full min-w-0 items-center gap-1.5 rounded-md pr-2 text-left text-[13px] hover:bg-muted data-[state=open]:bg-muted', e.ignored && 'text-muted-foreground/60')}
          >
            {e.dir ? <ChevronRight className={cn('size-3.5 shrink-0 text-muted-foreground transition-transform', open.has(e.path) && 'rotate-90')} /> : <span className="w-3.5 shrink-0" />}
            {e.dir ? <Folder className="size-3.5 shrink-0 opacity-70" /> : <File className="size-3.5 shrink-0 opacity-70" />}
            <span className="shrink-0 truncate">{e.name}</span>
            {e.branch && <span className="min-w-0 truncate font-mono text-[11.5px] text-muted-foreground">{e.branch}</span>}
            {e.changed && <span className="ml-auto size-1.5 shrink-0 rounded-full bg-amber-500" title="Com mudança no git" />}
          </button>
        )}
        {e.dir && open.has(e.path) && (
          <>
            {creating?.parent === e.path && newRow(depth + 1)}
            {rows(dirs[e.path], depth + 1)}
          </>
        )}
      </div>
    ))

  const iconButton = 'size-7 shrink-0 p-0 text-muted-foreground'
  return (
    <section className="flex min-h-72 flex-1 flex-col gap-1.5 rounded-[18px] border bg-card px-1.5 pt-2">
      <div className="flex h-7 shrink-0 items-center gap-0.5 pl-2 text-[12.5px] text-muted-foreground">
        <span className="mr-auto">Arquivos</span>
        <Button size="sm" variant="ghost" className={iconButton} aria-label="Novo arquivo" title="Novo arquivo" onClick={() => ((target.current = null), startCreate(false))}>
          <FilePlus />
        </Button>
        <Button size="sm" variant="ghost" className={iconButton} aria-label="Nova pasta" title="Nova pasta" onClick={() => ((target.current = null), startCreate(true))}>
          <FolderPlus />
        </Button>
        <Button size="sm" variant="ghost" className={iconButton} aria-label="Atualizar" title="Atualizar" onClick={reload}>
          <RotateCw />
        </Button>
      </div>
      <label className="mx-1 flex h-8 shrink-0 items-center gap-2 rounded-lg border px-2.5 text-[13px] focus-within:border-line-strong">
        <Search className="size-3.5 shrink-0 text-muted-foreground" />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filtrar arquivos" className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground" />
      </label>
      {error && <p className="px-2 text-[12px] text-destructive">{error}</p>}
      <div className="-mx-2 min-h-0 flex-1 overflow-x-hidden overflow-y-auto scroll-discreto px-2 pb-2">
        {found ? (
          found.length ? (
            found.map((p) => (
              <button key={p} type="button" onClick={() => onOpen(p)} className="flex h-7 min-w-0 items-center gap-1.5 rounded-md px-2 text-left text-[13px] hover:bg-muted">
                <File className="size-3.5 shrink-0 opacity-70" />
                <span className="truncate">{p.slice(rootPath.length + 1)}</span>
              </button>
            ))
          ) : (
            <p className="px-2 py-1 text-[13px] text-muted-foreground">Nenhum arquivo.</p>
          )
        ) : (
          <ContextMenu>
            <ContextMenuTrigger
              asChild
              onContextMenuCapture={() => {
                target.current = null
                setMenuFor(null)
              }}
            >
              <div className="flex min-h-full flex-col">
                {creating?.parent === rootPath && newRow(0)}
                {rows(dirs[''], 0)}
              </div>
            </ContextMenuTrigger>
            <ContextMenuContent onCloseAutoFocus={(e) => e.preventDefault()}>
              <ContextMenuItem onSelect={() => startCreate(false)}>
                <FilePlus />
                Novo arquivo
              </ContextMenuItem>
              <ContextMenuItem onSelect={() => startCreate(true)}>
                <FolderPlus />
                Nova pasta
              </ContextMenuItem>
              {menuFor && (
                <>
                  <ContextMenuSeparator />
                  <ContextMenuItem onSelect={() => setRenaming(menuFor.path)}>
                    <Pencil />
                    Renomear
                  </ContextMenuItem>
                  <ContextMenuItem variant="destructive" onSelect={() => setRemoving(menuFor)}>
                    <Trash2 />
                    Apagar
                  </ContextMenuItem>
                </>
              )}
            </ContextMenuContent>
          </ContextMenu>
        )}
        <AlertDialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                Apagar {removing?.dir ? 'a pasta' : 'o arquivo'} {removing?.name}?
              </AlertDialogTitle>
              <AlertDialogDescription>{removing?.dir ? 'A pasta e tudo o que tem dentro serão apagados.' : 'O arquivo será apagado.'} Não vai para a Lixeira e não dá para desfazer.</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancelar</AlertDialogCancel>
              <AlertDialogAction variant="destructive" onClick={() => removing && remove(removing)}>
                Apagar
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </section>
  )
}

// O diff completo pesa em pastas com muitos repos: é montado só ao abrir, e de novo só pelo botão.
function Changes({ base }: { base: string }) {
  const [repos, setRepos] = useState<OficinaRepo[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const appleIa = useAppleIa()
  const load = () => {
    setRepos(null)
    setError(null)
    api<OficinaRepo[]>(`${base}/alteracoes`)
      .then((r) => setRepos(r.filter((x) => x.files.length)))
      .catch((e: Error) => setError(e.message))
  }
  useEffect(load, [base])

  if (error) return <p className="p-3 text-[13px] text-destructive">{error}</p>
  if (!repos) return <p className="p-3 text-[13px] text-muted-foreground">Montando o diff…</p>
  if (!repos.length) return <p className="p-3 text-[13px] text-muted-foreground">Sem mudanças.</p>
  return (
    <div className="flex flex-col gap-4 p-2.5">
      <Button size="sm" variant="ghost" className="-mb-2 self-end text-muted-foreground" onClick={load}>
        <RotateCw />
        Atualizar
      </Button>
      {repos.map((r) => (
        <section key={r.name} className="flex flex-col gap-1.5">
          <div className="flex items-center gap-1.5 px-1 text-[13px]">
            <span className="font-medium">{r.name}</span>
            <GitBranch className="size-3.5 text-muted-foreground" />
            <span className="truncate font-mono text-[12px] text-muted-foreground">{r.branch ?? 'sem branch'}</span>
            <span className="ml-auto shrink-0 text-[12px] text-muted-foreground">{r.files.length ? `${r.files.length} ${r.files.length === 1 ? 'arquivo' : 'arquivos'}` : 'sem mudanças'}</span>
          </div>
          {appleIa && <CommitSugerido key={`${base}:${r.name}`} base={base} repo={r.name} />}
          {r.files.map((f) => (
            <FileBlock key={f.path} file={f} defaultOpen={false} wrap />
          ))}
        </section>
      ))}
    </div>
  )
}

// Mensagem de commit escrita pela IA da Apple, para copiar.
function CommitSugerido({ base, repo }: { base: string; repo: string }) {
  const [state, setState] = useState<{ busy?: boolean; mensagem?: string; error?: string; copied?: boolean }>({})
  const sugerir = () => {
    setState({ busy: true })
    api<{ mensagem: string }>(`${base}/alteracoes/commit`, { method: 'POST', body: { repo } })
      .then((r) => setState({ mensagem: r.mensagem }))
      .catch((e: Error) => setState({ error: e.message }))
  }
  const copy = () => {
    navigator.clipboard.writeText(state.mensagem ?? '')
    setState((s) => ({ ...s, copied: true }))
  }
  if (!state.mensagem)
    return (
      <div className="flex items-center gap-2 px-1">
        <Button size="sm" variant="ghost" className="h-7 px-2 text-muted-foreground" disabled={state.busy} onClick={sugerir}>
          {state.busy ? <Loader2 className="animate-spin" /> : <Sparkles />}
          {state.busy ? 'Escrevendo…' : 'Sugerir mensagem de commit'}
        </Button>
        {state.error && <span className="text-[12px] text-destructive">{state.error}</span>}
      </div>
    )
  return (
    <div className="flex items-start gap-2 rounded-lg border border-line bg-surface-2 px-2.5 py-2 text-[13px]">
      <span className="min-w-0 flex-1 select-text">{state.mensagem}</span>
      <Button size="icon-sm" variant="ghost" className="shrink-0 text-muted-foreground" title="Copiar" aria-label="Copiar" onClick={copy}>
        {state.copied ? <Check /> : <Copy />}
      </Button>
      <Button size="icon-sm" variant="ghost" className="shrink-0 text-muted-foreground" title="Sugerir outra" aria-label="Sugerir outra" onClick={sugerir}>
        <RotateCw />
      </Button>
    </div>
  )
}

function Docs({ base, kind, onOpen, shown }: { base: string; kind: 'instrucoes' | 'memorias'; onOpen: (p: string) => void; shown: (p: string) => string }) {
  const [docs, setDocs] = useState<OficinaDoc[] | null>(null)
  const [confirm, setConfirm] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = () =>
    api<OficinaDoc[]>(`${base}/${kind}`)
      .then(setDocs)
      .catch((e: Error) => setError(e.message))
  useEffect(() => {
    load()
  }, [base, kind])

  const remove = (p: string) => {
    if (confirm !== p) return setConfirm(p)
    setConfirm(null)
    api(`${base}/memorias?path=${encodeURIComponent(p)}`, { method: 'DELETE' })
      .then(load)
      .catch((e: Error) => setError(e.message))
  }

  if (error) return <p className="p-3 text-[13px] text-destructive">{error}</p>
  if (!docs) return <p className="p-3 text-[13px] text-muted-foreground">Carregando…</p>
  if (!docs.length) return <p className="p-3 text-[13px] text-muted-foreground">{kind === 'memorias' ? 'O Claude ainda não guardou memória neste projeto.' : 'Nenhum CLAUDE.md encontrado.'}</p>
  return (
    <div className="flex flex-col gap-0.5 p-2.5">
      {docs.map((d) => (
        <div key={d.path} className="group flex items-start gap-1 rounded-lg hover:bg-muted">
          <button type="button" onClick={() => onOpen(d.path)} className="flex min-w-0 flex-1 flex-col px-2.5 py-2 text-left">
            <span className="truncate text-[13px] font-medium">{d.label}</span>
            <span className="truncate text-[12px] text-muted-foreground">{d.description ?? shown(d.path)}</span>
          </button>
          {kind === 'memorias' && d.label !== 'Índice' && (
            <Button
              size="sm"
              variant="ghost"
              className={cn('mt-1.5 mr-1 h-7 shrink-0 px-2 text-muted-foreground opacity-0 group-hover:opacity-100', confirm === d.path && 'text-destructive opacity-100')}
              aria-label="Apagar memória"
              onClick={() => remove(d.path)}
              onMouseLeave={() => confirm === d.path && setConfirm(null)}
            >
              <Trash2 />
              {confirm === d.path && 'Apagar?'}
            </Button>
          )}
        </div>
      ))}
    </div>
  )
}

function Editor({ base, path, label, onBack }: { base: string; path: string; label: string; onBack: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | null>(null)
  const [file, setFile] = useState<OficinaFile | null>(null)
  // O que está no disco e em que versão; o editor está "sujo" quando difere disso.
  const disk = useRef({ content: '', mtime: 0 })
  const [dirty, setDirty] = useState(false)
  const [conflict, setConflict] = useState<'changed' | 'deleted' | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [leaving, setLeaving] = useState(false)

  const fetchFile = () => api<OficinaFile>(`${base}/arquivo?path=${encodeURIComponent(path)}`)
  useEffect(() => {
    fetchFile()
      .then((f) => {
        disk.current = { content: f.content ?? '', mtime: f.mtime }
        setFile(f)
      })
      .catch((e: Error) => setError(e.message))
  }, [base, path])

  const current = () => view.current?.state.doc.toString() ?? disk.current.content
  // Troca o texto pelo do disco mantendo o cursor onde dá.
  const apply = (f: OficinaFile) => {
    disk.current = { content: f.content ?? '', mtime: f.mtime }
    const v = view.current
    if (v && f.content != null && f.content !== v.state.doc.toString()) {
      const head = Math.min(v.state.selection.main.head, f.content.length)
      v.dispatch({
        changes: { from: 0, to: v.state.doc.length, insert: f.content },
        selection: { anchor: head },
      })
    }
    setDirty(false)
    setConflict(null)
  }

  // O Claude pode mexer no arquivo pelo terminal: sem edição pendente recarrega sozinho; com edição, avisa.
  useEffect(() => {
    if (file?.content == null) return
    const timer = setInterval(() => {
      api<{ mtime: number | null }>(`${base}/arquivo/versao?path=${encodeURIComponent(path)}`)
        .then(({ mtime }) => {
          if (mtime === null) return setConflict('deleted')
          if (mtime === disk.current.mtime) return setConflict((c) => (c === 'deleted' ? null : c))
          if (current() !== disk.current.content) return setConflict('changed')
          return fetchFile().then(apply)
        })
        .catch(() => {})
    }, 2000)
    return () => clearInterval(timer)
  }, [file, base, path])

  const save = (force = false) => {
    if (!view.current) return
    const content = current()
    setBusy(true)
    setError(null)
    api<{ mtime: number }>(`${base}/arquivo`, {
      method: 'PUT',
      body: {
        path,
        content,
        ...(!force && conflict !== 'deleted' && { mtime: disk.current.mtime }),
      },
    })
      .then(({ mtime }) => {
        disk.current = { content, mtime }
        setDirty(false)
        setConflict(null)
      })
      .catch((e: ApiError) => (e.status === 409 ? setConflict('changed') : setError(e.message)))
      .finally(() => setBusy(false))
  }
  const saveRef = useRef(save)
  saveRef.current = save

  useEffect(() => {
    if (file?.content == null || !box.current) return
    const language = new Compartment()
    const v = new EditorView({
      parent: box.current,
      state: EditorState.create({
        doc: file.content,
        extensions: [
          keymap.of([
            {
              key: 'Mod-s',
              preventDefault: true,
              run: () => (saveRef.current(), true),
            },
          ]),
          basicSetup,
          EditorView.lineWrapping,
          language.of([]),
          ...(document.documentElement.classList.contains('dark') ? [oneDark] : []),
          EditorView.theme({
            '&': {
              height: '100%',
              fontSize: '12.5px',
              backgroundColor: 'transparent',
            },
            '.cm-scroller': {
              fontFamily: "'Geist Mono', ui-monospace, monospace",
              lineHeight: '1.6',
            },
            '.cm-gutters': { backgroundColor: 'transparent', border: 'none' },
            '&.cm-focused': { outline: 'none' },
          }),
          EditorView.updateListener.of((u) => u.docChanged && setDirty(u.state.doc.toString() !== disk.current.content)),
        ],
      }),
    })
    view.current = v
    LanguageDescription.matchFilename(languages, path.split('/').pop() ?? '')
      ?.load()
      .then((support) => v.dispatch({ effects: language.reconfigure(support) }))
      .catch(() => {})
    return () => {
      v.destroy()
      view.current = null
    }
  }, [file])

  const back = () => {
    if (dirty && !leaving) return setLeaving(true)
    onBack()
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-11 shrink-0 items-center gap-1.5 border-b px-2">
        <Button size="sm" variant="ghost" className="size-7 shrink-0 p-0 text-muted-foreground" aria-label="Voltar" title="Voltar" onClick={back}>
          <ArrowLeft />
        </Button>
        <span className="min-w-0 truncate font-mono text-[12.5px]" title={path}>
          {label}
        </span>
        {dirty && <span className="size-1.5 shrink-0 rounded-full bg-foreground/60" title="Não salvo" />}
        <Button size="sm" className="ml-auto shrink-0" disabled={!dirty || busy || file?.content == null || conflict === 'changed'} onClick={() => save()}>
          Salvar
        </Button>
      </div>
      {conflict === 'changed' && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b bg-amber-500/10 px-3 py-1.5 text-[12px]">
          <span className="text-amber-800 dark:text-amber-300">O arquivo mudou no disco enquanto você editava.</span>
          <button
            type="button"
            className="ml-auto hover:underline"
            onClick={() =>
              fetchFile()
                .then(apply)
                .catch((e: Error) => setError(e.message))
            }
          >
            Recarregar
          </button>
          <button type="button" className="text-destructive hover:underline" onClick={() => save(true)}>
            Manter o meu
          </button>
        </div>
      )}
      {conflict === 'deleted' && <div className="border-b bg-amber-500/10 px-3 py-1.5 text-[12px] text-amber-800 dark:text-amber-300">O arquivo foi apagado. Salvar cria de novo.</div>}
      {leaving && (
        <div className="flex items-center gap-2 border-b bg-muted/50 px-3 py-1.5 text-[12px]">
          Há mudanças não salvas.
          <button type="button" className="ml-auto text-destructive hover:underline" onClick={onBack}>
            Descartar
          </button>
          <button type="button" className="hover:underline" onClick={() => setLeaving(false)}>
            Continuar editando
          </button>
        </div>
      )}
      {error && <p className="border-b px-3 py-1.5 text-[12px] text-destructive">{error}</p>}
      {file && file.content == null ? (
        <p className="p-3 text-[13px] text-muted-foreground">{file.reason === 'binary' ? 'Arquivo binário, não dá para editar aqui.' : 'Arquivo grande demais para abrir aqui (mais de 2 MB).'}</p>
      ) : (
        <div ref={box} className="min-h-0 flex-1 overflow-hidden" />
      )}
    </div>
  )
}

const tokens = (n: number) => (n >= 1_000_000 ? `${+(n / 1_000_000).toFixed(1)} mi` : n >= 1000 ? `${+(n / 1000).toFixed(1)} mil` : String(n)).replace('.', ',')
const pct = (n: number, of: number) => `${((n / of) * 100).toFixed(1).replace('.', ',')}%`

const CATEGORY: Record<string, { label: string; color: string }> = {
  Messages: { label: 'Mensagens', color: 'bg-blue-500' },
  'MCP tools': { label: 'Ferramentas MCP', color: 'bg-orange-500' },
  'System tools': { label: 'Ferramentas do sistema', color: 'bg-emerald-500' },
  'System prompt': { label: 'Prompt do sistema', color: 'bg-amber-500' },
  Skills: { label: 'Skills', color: 'bg-violet-500' },
  'Memory files': { label: 'Arquivos de memória', color: 'bg-pink-500' },
  'MCP server instructions': {
    label: 'Instruções dos MCP',
    color: 'bg-cyan-500',
  },
  'Custom agents': { label: 'Agentes', color: 'bg-lime-500' },
  'Autocompact buffer': {
    label: 'Reserva do auto-compact',
    color: 'bg-neutral-400',
  },
  'Free space': { label: 'Livre', color: 'bg-muted border' },
}
const SECTION: Record<string, string> = {
  'MCP Tools': 'Ferramentas MCP',
  'Memory Files': 'Arquivos de memória',
  'Custom Agents': 'Agentes',
  Skills: 'Skills',
}
const categoryOf = (name: string) => {
  const deferred = name.includes('(deferred)')
  const c = CATEGORY[name.replace(' (deferred)', '')] ?? {
    label: name,
    color: 'bg-neutral-300',
  }
  return deferred
    ? {
        label: `${c.label} (sob demanda)`,
        color: 'bg-neutral-300 dark:bg-neutral-600',
      }
    : c
}

// Igual ao painel de contexto do app do Claude: barra por categoria e as listas que dá para abrir.
function ContextDetail({ base, shown, onBack }: { base: string; shown: (p: string) => string; onBack: () => void }) {
  const [data, setData] = useState<OficinaContextDetail | null>(null)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState<Set<string>>(new Set())
  const load = () => {
    setBusy(true)
    setError(null)
    api<OficinaContextDetail>(`${base}/contexto/detalhes`)
      .then(setData)
      .catch((e: Error) => setError(e.message))
      .finally(() => setBusy(false))
  }
  useEffect(load, [base])

  const used = data?.categories.filter((c) => !c.deferred && c.name !== 'Free space' && c.name !== 'Autocompact buffer').sort((a, b) => b.tokens - a.tokens) ?? []
  const reserved = data?.categories.filter((c) => c.name === 'Autocompact buffer' || c.name === 'Free space') ?? []
  const deferred = data?.categories.filter((c) => c.deferred) ?? []
  const row = (c: { name: string; tokens: number; deferred: boolean }) => {
    const cat = categoryOf(c.name)
    return (
      <div key={c.name} className="flex items-center gap-2.5 py-1 text-[13px]">
        <span className={cn('size-2.5 shrink-0 rounded-[3px]', cat.color)} />
        <span className="min-w-0 flex-1 truncate">{cat.label}</span>
        <span className="shrink-0 text-muted-foreground tabular-nums">{tokens(c.tokens)}</span>
        <span className="w-12 shrink-0 text-right text-muted-foreground tabular-nums">{c.deferred ? '—' : pct(c.tokens, data!.window)}</span>
      </div>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-11 shrink-0 items-center gap-1.5 border-b px-2">
        <Button size="sm" variant="ghost" className="size-7 shrink-0 p-0 text-muted-foreground" aria-label="Voltar" title="Voltar" onClick={onBack}>
          <ArrowLeft />
        </Button>
        <span className="font-medium">Contexto</span>
        {data?.model && <span className="truncate font-mono text-[12px] text-muted-foreground">{data.model}</span>}
        <Button size="sm" variant="ghost" className="ml-auto size-7 shrink-0 p-0 text-muted-foreground" aria-label="Atualizar" title="Atualizar" disabled={busy} onClick={load}>
          <RotateCw className={cn(busy && 'animate-spin')} />
        </Button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto scroll-discreto px-3.5 py-3">
        {error && <p className="text-[13px] text-destructive">{error}</p>}
        {!data && busy && <p className="text-[13px] text-muted-foreground">Calculando com o Claude…</p>}
        {data && (
          <>
            <div className="flex items-baseline justify-between">
              <span className="text-[15px] font-medium">{pct(data.used, data.window)} usado</span>
              <span className="text-[12.5px] text-muted-foreground tabular-nums">
                {tokens(data.used)} / {tokens(data.window)}
              </span>
            </div>
            <div className="mt-2 flex h-1.5 gap-px overflow-hidden rounded-full bg-muted">
              {used.map((c) => (
                <span key={c.name} className={cn('h-full', categoryOf(c.name).color)} style={{ width: `${(c.tokens / data.window) * 100}%` }} />
              ))}
            </div>
            <p className="mt-2 text-[12px] text-muted-foreground">Auto-compact em {tokens(data.window)}: perto disso o Claude resume as mensagens mais antigas.</p>
            <div className="mt-3 flex flex-col">{used.map(row)}</div>
            <div className="mt-3 flex flex-col border-t pt-2">{reserved.map(row)}</div>
            {deferred.length > 0 && <div className="mt-2 flex flex-col border-t pt-2">{deferred.map(row)}</div>}
            <div className="mt-2 flex flex-col border-t pt-2">
              {data.sections.map((s) => {
                const isOpen = open.has(s.title)
                const memory = s.title === 'Memory Files'
                return (
                  <div key={s.title}>
                    <button
                      type="button"
                      onClick={() => {
                        const next = new Set(open)
                        if (isOpen) next.delete(s.title)
                        else next.add(s.title)
                        setOpen(next)
                      }}
                      className="flex w-full items-center gap-2 py-1.5 text-left text-[13px]"
                    >
                      <ChevronRight className={cn('size-3.5 text-muted-foreground transition-transform', isOpen && 'rotate-90')} />
                      <span className="flex-1">{SECTION[s.title] ?? s.title}</span>
                      <span className="text-muted-foreground tabular-nums">{s.rows.length}</span>
                    </button>
                    {isOpen && (
                      <div className="mb-2 flex flex-col pl-5.5">
                        {s.rows.map((r, i) => (
                          <div key={i} className="flex items-center gap-2 py-0.5 text-[12.5px]" title={memory ? r.detail : `${r.name} · ${r.detail}`}>
                            <span className="min-w-0 flex-1 truncate">{memory ? shown(r.detail) : r.name.split('__').pop()}</span>
                            <span className="max-w-[40%] shrink-0 truncate text-[12px] text-muted-foreground">{memory ? r.name : r.detail.replace(/^claude_ai_/, '')}</span>
                            <span className="w-12 shrink-0 text-right text-muted-foreground tabular-nums">{r.tokens.replace('.', ',')}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
