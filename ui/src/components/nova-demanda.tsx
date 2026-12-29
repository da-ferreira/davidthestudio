import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { Loader2, Sparkles } from 'lucide-react'
import type { DemandaCreateOptions, NewDemanda } from '@studio/shared'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { ApiError, api } from '@/lib/api'

// Radix Select não aceita valor vazio.
const NONE = '_nenhum'
const LAST_KEY = 'studio.demandas.nova'

export function NovaDemanda({ open, onOpenChange, kanban: preferred }: { open: boolean; onOpenChange: (open: boolean) => void; kanban?: string }) {
  const navigate = useNavigate()
  const [options, setOptions] = useState<DemandaCreateOptions | null>(null)
  const [form, setForm] = useState<NewDemanda>({ kanban: '', repo: null, subject: '', description: '' })
  const [busy, setBusy] = useState<'draft' | 'create' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const set = (p: Partial<NewDemanda>) => setForm((f) => ({ ...f, ...p }))

  useEffect(() => {
    if (!open) return
    setError(null)
    api<DemandaCreateOptions>('/demandas/nova/opcoes')
      .then((o) => {
        setOptions(o)
        // Volta ao último kanban e repo usados, a não ser que a lista esteja filtrada por um kanban.
        const last = JSON.parse(localStorage.getItem(LAST_KEY) ?? '{}') as { kanban?: string; repo?: string | null }
        const k = o.kanbans.find((x) => x.id === preferred) ?? o.kanbans.find((x) => x.id === last.kanban) ?? o.kanbans[0]
        if (k) set({ kanban: k.id, repo: last.kanban === k.id && last.repo && k.repos.includes(last.repo) ? last.repo : null, status: undefined, priority: undefined })
      })
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Falhou'))
  }, [open, preferred])

  const kanban = options?.kanbans.find((k) => k.id === form.kanban)
  const idea = [form.subject.trim(), form.description.trim()].filter(Boolean).join('\n\n')

  const draft = async () => {
    setBusy('draft')
    setError(null)
    try {
      const r = await api<{ subject: string; description: string }>('/demandas/nova/rascunho', { method: 'POST', body: { kanban: form.kanban, repo: form.repo, idea } })
      set(r)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Falhou')
    } finally {
      setBusy(null)
    }
  }

  const create = async () => {
    setBusy('create')
    setError(null)
    try {
      const { id } = await api<{ id: string }>('/demandas', { method: 'POST', body: form })
      localStorage.setItem(LAST_KEY, JSON.stringify({ kanban: form.kanban, repo: form.repo }))
      setForm({ kanban: form.kanban, repo: form.repo, subject: '', description: '' })
      onOpenChange(false)
      navigate(`/demandas/${id}`)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Falhou')
    } finally {
      setBusy(null)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="flex max-h-[90vh] flex-col gap-5 sm:max-w-[640px]">
        <div className="flex flex-col gap-1">
          <DialogTitle>Nova demanda</DialogTitle>
          <DialogDescription>Com repositório vira issue nele; sem, fica como rascunho no kanban.</DialogDescription>
        </div>

        {options && !options.kanbans.length ? (
          <p className="text-muted-foreground">Nenhum dos kanbans escolhidos em Conexões deixa você adicionar itens.</p>
        ) : (
          <div className="flex min-h-0 flex-col gap-4 overflow-y-auto">
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1.5">
                <Label>Kanban</Label>
                <Select value={form.kanban} onValueChange={(v) => set({ kanban: v, repo: null, status: undefined, priority: undefined })} disabled={!options}>
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="Carregando…" />
                  </SelectTrigger>
                  <SelectContent>
                    {options?.kanbans.map((k) => (
                      <SelectItem key={k.id} value={k.id}>
                        {k.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label>Repositório</Label>
                <Select value={form.repo ?? NONE} onValueChange={(v) => set({ repo: v === NONE ? null : v })} disabled={!kanban}>
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>Rascunho no kanban</SelectItem>
                    {kanban?.repos.map((r) => (
                      <SelectItem key={r} value={r} className="font-mono text-[13px]">
                        {r}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {!!kanban?.statuses.length && (
                <div className="flex flex-col gap-1.5">
                  <Label>Status</Label>
                  <Select value={form.status ?? NONE} onValueChange={(v) => set({ status: v === NONE ? undefined : v })}>
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE}>Padrão do kanban</SelectItem>
                      {kanban.statuses.map((s) => (
                        <SelectItem key={s.id} value={s.id}>
                          {s.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
              {!!kanban?.priorities.length && (
                <div className="flex flex-col gap-1.5">
                  <Label>Prioridade</Label>
                  <Select value={form.priority ?? NONE} onValueChange={(v) => set({ priority: v === NONE ? undefined : v })}>
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE}>Sem prioridade</SelectItem>
                      {kanban.priorities.map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>

            <div className="flex flex-col gap-1.5">
              <Label>Título</Label>
              <Input value={form.subject} onChange={(e) => set({ subject: e.target.value })} placeholder="O que precisa ser feito" disabled={!!busy} autoFocus />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>Descrição</Label>
              <Textarea
                value={form.description}
                onChange={(e) => set({ description: e.target.value })}
                onKeyDown={(e) => e.key === 'Enter' && (e.metaKey || e.ctrlKey) && form.subject.trim() && !busy && create()}
                placeholder="Contexto, o que fazer, critérios de aceite… (markdown)"
                className="min-h-[200px] font-mono text-[13px]"
                disabled={!!busy}
              />
            </div>
          </div>
        )}

        {error && <div className="rounded-[10px] bg-danger-soft px-3 py-2 text-[13px] text-danger">{error}</div>}

        <div className="flex flex-col-reverse gap-3 md:flex-row md:items-center md:justify-between">
          <span className="text-[12px] text-muted-foreground">Escreva a ideia em poucas palavras e a IA monta título e descrição. Nada é criado sem você clicar em Criar.</span>
          <div className="flex shrink-0 justify-end gap-2">
            <Button variant="outline" disabled={!!busy || !kanban || !idea} onClick={draft}>
              {busy === 'draft' ? <Loader2 className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
              {busy === 'draft' ? 'Escrevendo…' : 'Escrever com IA'}
            </Button>
            <Button disabled={!!busy || !kanban || !form.subject.trim()} onClick={create}>
              {busy === 'create' && <Loader2 className="size-3.5 animate-spin" />}
              Criar
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
