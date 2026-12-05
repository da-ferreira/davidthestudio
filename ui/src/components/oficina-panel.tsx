import { useEffect, useRef, useState } from 'react'
import { basicSetup } from 'codemirror'
import { languages } from '@codemirror/language-data'
import { LanguageDescription } from '@codemirror/language'
import { Compartment, EditorState } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { oneDark } from '@codemirror/theme-one-dark'
import { ArrowLeft, ChevronRight, File, Folder, GitBranch, PanelRightClose, RotateCw, Search, Trash2 } from 'lucide-react'
import type { OficinaContext, OficinaDoc, OficinaEntry, OficinaFile, OficinaRepo } from '@studio/shared'
import { FileBlock } from '@/components/diff-panel'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ApiError, api } from '@/lib/api'
import { cn } from '@/lib/utils'

type Tab = 'arquivos' | 'alteracoes' | 'instrucoes' | 'memoria'
const DEFAULT_WIDTH = 380
const MIN_WIDTH = 260

// Painel lateral da Oficina: arquivos, alterações, instruções e memória do terminal aberto.
export function OficinaPanel({ terminalId, onClose }: { terminalId: string; onClose: () => void }) {
  const base = `/terminais/${encodeURIComponent(terminalId)}`
  const [width, setWidth] = useState(DEFAULT_WIDTH)
  const [tab, setTab] = useState<Tab>('arquivos')
  const [file, setFile] = useState<string | null>(null)
  const [root, setRoot] = useState<string | null>(null)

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

  return (
    <aside style={{ width }} className="relative flex shrink-0 flex-col border-l bg-background">
      <div onPointerDown={drag} className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize hover:bg-foreground/10" />
      {file ? (
        <Editor base={base} path={file} label={shown(file)} onBack={() => setFile(null)} />
      ) : (
        <>
          <div className="flex h-11 shrink-0 items-center gap-2 border-b px-2.5">
            <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
              <TabsList>
                <TabsTrigger value="arquivos">Arquivos</TabsTrigger>
                <TabsTrigger value="alteracoes">Alterações</TabsTrigger>
                <TabsTrigger value="instrucoes">Instruções</TabsTrigger>
                <TabsTrigger value="memoria">Memória</TabsTrigger>
              </TabsList>
            </Tabs>
            <Button size="sm" variant="ghost" className="ml-auto size-7 shrink-0 p-0 text-muted-foreground" aria-label="Recolher o painel" title="Recolher o painel" onClick={onClose}>
              <PanelRightClose />
            </Button>
          </div>
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
            {tab === 'arquivos' && <Files base={base} onOpen={setFile} onRoot={setRoot} />}
            {tab === 'alteracoes' && <Changes base={base} />}
            {tab === 'instrucoes' && <Docs base={base} kind="instrucoes" onOpen={setFile} shown={shown} />}
            {tab === 'memoria' && <Docs base={base} kind="memorias" onOpen={setFile} shown={shown} />}
          </div>
        </>
      )}
      <ContextBar base={base} />
    </aside>
  )
}

function Files({ base, onOpen, onRoot }: { base: string; onOpen: (p: string) => void; onRoot: (p: string) => void }) {
  const [dirs, setDirs] = useState<Record<string, OficinaEntry[]>>({})
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<string[] | null>(null)
  const [rootPath, setRootPath] = useState('')
  const [error, setError] = useState<string | null>(null)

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
    const timer = setTimeout(() => api<string[]>(`${base}/arquivos/busca?q=${encodeURIComponent(query)}`).then(setFound).catch(() => setFound([])), 200)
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

  const rows = (entries: OficinaEntry[] | undefined, depth: number): React.ReactNode =>
    entries?.map((e) => (
      <div key={e.path}>
        <button
          type="button"
          onClick={() => (e.dir ? toggle(e.path) : onOpen(e.path))}
          style={{ paddingLeft: 8 + depth * 14 }}
          className={cn('flex h-7 w-full items-center gap-1.5 rounded-md pr-2 text-left text-[13px] hover:bg-muted', e.ignored && 'text-muted-foreground/60')}
        >
          {e.dir ? <ChevronRight className={cn('size-3.5 shrink-0 text-muted-foreground transition-transform', open.has(e.path) && 'rotate-90')} /> : <span className="w-3.5 shrink-0" />}
          {e.dir ? <Folder className="size-3.5 shrink-0 opacity-70" /> : <File className="size-3.5 shrink-0 opacity-70" />}
          <span className="truncate">{e.name}</span>
          {e.changed && <span className="ml-auto size-1.5 shrink-0 rounded-full bg-amber-500" title="Com mudança no git" />}
        </button>
        {e.dir && open.has(e.path) && rows(dirs[e.path], depth + 1)}
      </div>
    ))

  return (
    <div className="flex flex-col gap-1.5 p-2.5">
      <div className="flex items-center gap-1.5">
        <label className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg border px-2.5 text-[13px] focus-within:border-line-strong">
          <Search className="size-3.5 shrink-0 text-muted-foreground" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filtrar arquivos" className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground" />
        </label>
        <Button size="sm" variant="ghost" className="size-8 shrink-0 p-0 text-muted-foreground" aria-label="Atualizar" title="Atualizar" onClick={reload}>
          <RotateCw />
        </Button>
      </div>
      {error && <p className="px-1 text-[12px] text-destructive">{error}</p>}
      {found ? (
        found.length ? (
          found.map((p) => (
            <button key={p} type="button" onClick={() => onOpen(p)} className="flex h-7 items-center gap-1.5 rounded-md px-2 text-left text-[13px] hover:bg-muted">
              <File className="size-3.5 shrink-0 opacity-70" />
              <span className="truncate">{p.slice(rootPath.length + 1)}</span>
            </button>
          ))
        ) : (
          <p className="px-2 py-1 text-[13px] text-muted-foreground">Nenhum arquivo.</p>
        )
      ) : (
        <div className="flex flex-col">{rows(dirs[''], 0)}</div>
      )}
    </div>
  )
}

function Changes({ base }: { base: string }) {
  const [repos, setRepos] = useState<OficinaRepo[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    const load = () =>
      api<OficinaRepo[]>(`${base}/alteracoes`)
        .then(setRepos)
        .catch((e: Error) => setError(e.message))
    load()
    const timer = setInterval(load, 5000)
    return () => clearInterval(timer)
  }, [base])

  if (error) return <p className="p-3 text-[13px] text-destructive">{error}</p>
  if (!repos) return <p className="p-3 text-[13px] text-muted-foreground">Carregando…</p>
  if (!repos.length) return <p className="p-3 text-[13px] text-muted-foreground">Nenhum repositório git nesta pasta.</p>
  return (
    <div className="flex flex-col gap-4 p-2.5">
      {repos.map((r) => (
        <section key={r.name} className="flex flex-col gap-1.5">
          <div className="flex items-center gap-1.5 px-1 text-[13px]">
            <span className="font-medium">{r.name}</span>
            <GitBranch className="size-3.5 text-muted-foreground" />
            <span className="truncate font-mono text-[12px] text-muted-foreground">{r.branch ?? 'sem branch'}</span>
            <span className="ml-auto text-[12px] text-muted-foreground">{r.files.length ? `${r.files.length} ${r.files.length === 1 ? 'arquivo' : 'arquivos'}` : 'sem mudanças'}</span>
          </div>
          {r.files.map((f) => (
            <FileBlock key={f.path} file={f} defaultOpen={false} />
          ))}
        </section>
      ))}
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
      v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: f.content }, selection: { anchor: head } })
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
    api<{ mtime: number }>(`${base}/arquivo`, { method: 'PUT', body: { path, content, ...(!force && conflict !== 'deleted' && { mtime: disk.current.mtime }) } })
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
          keymap.of([{ key: 'Mod-s', preventDefault: true, run: () => (saveRef.current(), true) }]),
          basicSetup,
          language.of([]),
          ...(document.documentElement.classList.contains('dark') ? [oneDark] : []),
          EditorView.theme({
            '&': { height: '100%', fontSize: '12.5px', backgroundColor: 'transparent' },
            '.cm-scroller': { fontFamily: "'Geist Mono', ui-monospace, monospace", lineHeight: '1.6' },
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
          <button type="button" className="ml-auto hover:underline" onClick={() => fetchFile().then(apply).catch((e: Error) => setError(e.message))}>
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

const tokens = (n: number) => (n >= 1_000_000 ? `${+(n / 1_000_000).toFixed(1)} mi` : `${Math.round(n / 1000)} mil`)

function ContextBar({ base }: { base: string }) {
  const [ctx, setCtx] = useState<OficinaContext>(null)
  useEffect(() => {
    const load = () =>
      api<OficinaContext>(`${base}/contexto`)
        .then(setCtx)
        .catch(() => {})
    load()
    const timer = setInterval(load, 10000)
    return () => clearInterval(timer)
  }, [base])
  if (!ctx) return null
  const pct = Math.min(100, Math.round((ctx.used / ctx.window) * 100))
  return (
    <div className="flex shrink-0 items-center gap-2.5 border-t px-3 py-2 text-[12px] text-muted-foreground" title={`${ctx.used.toLocaleString('pt-BR')} de ${ctx.window.toLocaleString('pt-BR')} tokens`}>
      Contexto
      <Progress value={pct} className="h-1 flex-1" indicatorClassName={cn(pct >= 80 ? 'bg-amber-500' : 'bg-foreground/70')} />
      <span className="tabular-nums">
        {pct}% · {tokens(ctx.used)} de {tokens(ctx.window)}
      </span>
    </div>
  )
}
