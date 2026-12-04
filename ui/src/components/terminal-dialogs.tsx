import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Search, X } from 'lucide-react'
import type { Demanda, DemandaDetail, DemandaPage, NewTerminal, StudioTerminal, TerminalFolder, TerminalPatch, TerminalProject } from '@studio/shared'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { api } from '@/lib/api'

type Picked = { id: string; label: string; subject: string }

function useSubmit(onDone: () => void) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const submit = (run: () => Promise<unknown>) => (e?: FormEvent) => {
    e?.preventDefault()
    setBusy(true)
    setError(null)
    run()
      .then(onDone)
      .catch((err: Error) => setError(err.message))
      .finally(() => setBusy(false))
  }
  return { busy, error, submit }
}

function Shell({ title, description, onClose, children }: { title: string; description?: string; onClose: () => void; children: ReactNode }) {
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  )
}

function DemandaPicker({ value, onChange }: { value: Picked | null; onChange: (d: Picked | null) => void }) {
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<Demanda[] | null>(null)

  useEffect(() => {
    if (!open) return
    let stale = false
    const timer = setTimeout(() => {
      const find = (origem: string) =>
        api<DemandaPage>(`/demandas?${new URLSearchParams({ origem, escopo: origem === 'github' || q ? 'todas' : 'atribuidas', ...(q && { q }) })}`)
          .then((p) => p.items.slice(0, 20))
          // Origem sem conexão só fica de fora.
          .catch(() => [])
      Promise.all([find('openproject'), find('github')]).then((r) => !stale && setItems(r.flat()))
    }, 300)
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [q, open])

  if (value)
    return (
      <div className="flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[13px]">
        <span className="truncate">
          {value.label} {value.subject}
        </span>
        <Button type="button" size="sm" variant="ghost" className="ml-auto size-6 p-0" aria-label="Tirar a demanda" onClick={() => onChange(null)}>
          <X className="size-3.5" />
        </Button>
      </div>
    )
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="relative">
        <Search className="absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input className="pl-8" placeholder="Buscar demanda" value={q} onFocus={() => setOpen(true)} onChange={(e) => setQ(e.target.value)} />
      </div>
      {open && (
        <div className="flex max-h-44 flex-col overflow-y-auto rounded-lg border p-1">
          {!items && <span className="px-2 py-1.5 text-[13px] text-muted-foreground">Buscando…</span>}
          {items?.length === 0 && <span className="px-2 py-1.5 text-[13px] text-muted-foreground">Nenhuma demanda encontrada</span>}
          {items?.map((d) => (
            <button key={d.id} type="button" className="shrink-0 truncate rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-muted" onClick={() => onChange({ id: d.id, label: d.label, subject: d.subject })}>
              <span className="text-muted-foreground">{d.label}</span> {d.subject}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export function NewTerminalDialog({
  projects,
  folder: initial,
  demandaId,
  onClose,
  onCreated,
}: {
  projects: TerminalProject[]
  folder: string
  demandaId: string | null
  onClose: () => void
  onCreated: (id: string, folder: string) => void
}) {
  const [folder, setFolder] = useState(initial)
  const [name, setName] = useState('')
  const [demanda, setDemanda] = useState<Picked | null>(demandaId ? { id: demandaId, label: '…', subject: '' } : null)
  const { busy, error, submit } = useSubmit(() => {})

  useEffect(() => {
    if (!demandaId) return
    api<DemandaDetail>(`/demandas/${demandaId}`)
      .then((d) => setDemanda((cur) => (cur?.id === d.id ? { id: d.id, label: d.label, subject: d.subject } : cur)))
      .catch(() => {})
  }, [demandaId])

  const create = submit(async () => {
    const body: NewTerminal = { folder, name, demanda: demanda?.id }
    const { id } = await api<{ id: string }>('/terminais', { method: 'POST', body })
    onCreated(id, folder)
  })

  return (
    <Shell title="Novo terminal" onClose={onClose}>
      <form onSubmit={create} className="flex min-w-0 flex-col gap-4">
        <div className="flex flex-col gap-2">
          <Label>Projeto</Label>
          <Select value={folder} onValueChange={setFolder}>
            <SelectTrigger className="w-full">
              <SelectValue placeholder="Escolha o projeto" />
            </SelectTrigger>
            <SelectContent>
              {projects.map((p) => (
                <SelectItem key={p.folder} value={p.folder}>
                  {p.name} <span className="font-mono text-[12px] text-muted-foreground">{p.path}</span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex min-w-0 flex-col gap-2">
          <Label>Demanda (opcional)</Label>
          <DemandaPicker value={demanda} onChange={setDemanda} />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="term-name">Nome</Label>
          <Input id="term-name" placeholder="Se vazio, o Claude dá o nome pela conversa" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        {error && <p className="text-[13px] text-destructive">{error}</p>}
        <DialogFooter>
          <Button type="submit" autoFocus disabled={!folder || busy}>
            {busy ? 'Abrindo…' : 'Abrir terminal'}
          </Button>
        </DialogFooter>
      </form>
    </Shell>
  )
}

function FolderRow({ folder, note, busy, onAdd }: { folder: TerminalFolder; note?: string; busy?: boolean; onAdd: () => void }) {
  return (
    <div className="flex shrink-0 items-center gap-3 border-b border-line py-2 last:border-0">
      <div className="min-w-0">
        <div className="truncate">
          {folder.name}
          {note && <span className="text-[12px] text-muted-foreground"> · {note}</span>}
        </div>
        <div className="truncate font-mono text-[12px] text-muted-foreground">{folder.path}</div>
      </div>
      <Button size="sm" variant="outline" className="ml-auto" disabled={busy} onClick={onAdd}>
        Adicionar
      </Button>
    </div>
  )
}

export function AddProjectDialog({ removed, onClose, onAdded }: { removed: TerminalProject[]; onClose: () => void; onAdded: (folder: string) => void }) {
  const [recent, setRecent] = useState<TerminalFolder[] | null>(null)
  const [path, setPath] = useState('')
  const { busy, error, submit } = useSubmit(() => {})
  useEffect(() => {
    api<TerminalFolder[]>('/terminais/pastas')
      .then(setRecent)
      .catch(() => setRecent([]))
  }, [])
  const add = (folder: string) => submit(() => api<TerminalFolder>('/terminais/pastas', { method: 'POST', body: { folder } }).then((f) => onAdded(f.folder)))

  return (
    <Shell title="Adicionar projeto" description="Projetos removidos e pastas onde você já usou o Claude nesta máquina." onClose={onClose}>
      <div className="flex max-h-64 min-w-0 flex-col overflow-y-auto">
        {removed.map((p) => (
          <FolderRow key={p.folder} folder={p} note="removido da lista" onAdd={() => onAdded(p.folder)} />
        ))}
        {!recent && <span className="text-[13px] text-muted-foreground">Procurando…</span>}
        {recent?.length === 0 && removed.length === 0 && <span className="text-[13px] text-muted-foreground">Nenhuma pasta nova encontrada.</span>}
        {recent?.map((f) => (
          <FolderRow key={f.folder} folder={f} busy={busy} onAdd={() => add(f.folder)()} />
        ))}
      </div>
      <form onSubmit={add(path)} className="flex flex-col gap-2">
        <Label htmlFor="term-path">Outra pasta</Label>
        <div className="flex gap-2">
          <Input id="term-path" placeholder="~/projects/algo" className="font-mono text-[13px]" value={path} onChange={(e) => setPath(e.target.value)} />
          <Button type="submit" disabled={!path.trim() || busy}>
            Adicionar
          </Button>
        </div>
        {error && <p className="text-[13px] text-destructive">{error}</p>}
      </form>
    </Shell>
  )
}

const patch = (id: string, body: TerminalPatch) => api(`/terminais/${id}`, { method: 'PATCH', body })

export function RenameDialog({ terminal, onClose, onDone }: { terminal: StudioTerminal; onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState(terminal.title)
  const { busy, error, submit } = useSubmit(onDone)
  return (
    <Shell title="Renomear terminal" description="Vazio volta ao nome dado pela conversa." onClose={onClose}>
      <form onSubmit={submit(() => patch(terminal.id, { name }))} className="flex flex-col gap-4">
        <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        {error && <p className="text-[13px] text-destructive">{error}</p>}
        <DialogFooter>
          <Button type="submit" disabled={busy}>
            Salvar
          </Button>
        </DialogFooter>
      </form>
    </Shell>
  )
}

export function LinkDemandaDialog({ terminal, onClose, onDone }: { terminal: StudioTerminal; onClose: () => void; onDone: () => void }) {
  const [demanda, setDemanda] = useState<Picked | null>(terminal.demanda)
  const { busy, error, submit } = useSubmit(onDone)
  return (
    <Shell title="Ligar a uma demanda" description="O Claude recebe a referência na próxima vez que o terminal abrir; para agora, use Copiar demanda." onClose={onClose}>
      <form onSubmit={submit(() => patch(terminal.id, { demanda: demanda?.id ?? null }))} className="flex min-w-0 flex-col gap-4">
        <DemandaPicker value={demanda} onChange={setDemanda} />
        {error && <p className="text-[13px] text-destructive">{error}</p>}
        <DialogFooter>
          <Button type="submit" disabled={busy || demanda?.id === terminal.demanda?.id}>
            Salvar
          </Button>
        </DialogFooter>
      </form>
    </Shell>
  )
}
