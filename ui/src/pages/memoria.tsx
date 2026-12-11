import { useCallback, useEffect, useState } from 'react'
import { Brain, Clock, Folder, MessageSquare, Pencil, Plus, Sparkles, Trash2, Users, type LucideIcon } from 'lucide-react'
import type { Memoria as Item, MemoriaCategoria, NovaMemoria } from '@studio/shared'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Topbar } from '@/components/topbar'
import { ApiError, api } from '@/lib/api'
import { cn } from '@/lib/utils'

const CATEGORIAS: Record<MemoriaCategoria, { label: string; icon: LucideIcon; tone: string }> = {
  trabalho: { label: 'Como trabalho', icon: Sparkles, tone: 'bg-violet-500/10 text-violet-700 dark:text-violet-300' },
  projetos: { label: 'Projetos', icon: Folder, tone: 'bg-info-soft text-info' },
  pessoas: { label: 'Pessoas', icon: Users, tone: 'bg-success-soft text-success' },
  rotina: { label: 'Rotina', icon: Clock, tone: 'bg-warning-soft text-warning' },
}

const ORDEM = Object.keys(CATEGORIAS) as MemoriaCategoria[]

export function Memoria() {
  const [items, setItems] = useState<Item[] | null>(null)
  const [filtro, setFiltro] = useState<MemoriaCategoria | 'todas'>('todas')
  const [editing, setEditing] = useState<(NovaMemoria & { id?: string }) | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => api<Item[]>('/memorias').then(setItems), [])
  useEffect(() => {
    load()
  }, [load])

  const save = async () => {
    if (!editing?.texto.trim()) return
    setError(null)
    try {
      const body = { categoria: editing.categoria, texto: editing.texto }
      await (editing.id ? api(`/memorias/${editing.id}`, { method: 'PATCH', body }) : api('/memorias', { method: 'POST', body }))
      setEditing(null)
      load()
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Falhou')
    }
  }

  const remove = (m: Item) => api(`/memorias/${m.id}`, { method: 'DELETE' }).then(load)
  const shown = items?.filter((m) => filtro === 'todas' || m.categoria === filtro) ?? []

  return (
    <>
      <Topbar crumbs={['Memória']} />
      <div className="flex flex-1 flex-col gap-6 px-8 py-7">
        <div className="flex items-end gap-4">
          <div className="flex flex-1 flex-col gap-1">
            <h1 className="text-[30px] font-semibold tracking-[-0.03em]">Memória</h1>
            <span className="text-muted-foreground">O que o david aprendeu sobre você. Ele usa isso em toda conversa, em qualquer projeto.</span>
          </div>
          <Button size="lg" onClick={() => setEditing({ categoria: filtro === 'todas' ? 'trabalho' : filtro, texto: '' })}>
            <Plus />
            Ensinar algo
          </Button>
        </div>
        <Tabs value={filtro} onValueChange={(v) => setFiltro(v as typeof filtro)}>
          <TabsList>
            <TabsTrigger value="todas">
              Tudo <span className="text-faint">{items?.length ?? ''}</span>
            </TabsTrigger>
            {ORDEM.map((c) => (
              <TabsTrigger key={c} value={c}>
                {CATEGORIAS[c].label} <span className="text-faint">{items?.filter((m) => m.categoria === c).length ?? ''}</span>
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        {items && !shown.length && (
          <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed py-16 text-center">
            <Brain className="size-6 text-faint" />
            <div className="font-medium">Nada guardado {filtro === 'todas' ? 'ainda' : 'nesta categoria'}</div>
            <p className="max-w-md text-muted-foreground">Diga "lembre que…" ao david ou em qualquer terminal da Oficina, ou ensine aqui.</p>
          </div>
        )}
        {!!shown.length && (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-4">
            {shown.map((m) => {
              const c = CATEGORIAS[m.categoria]
              return (
                <div key={m.id} className="group flex flex-col gap-3.5 rounded-[22px] border bg-card p-5 shadow-[0_1px_2px_rgb(0_0_0/0.03),0_6px_20px_-8px_rgb(0_0_0/0.08)]">
                  <div className="flex items-center gap-2">
                    <span className={cn('inline-flex h-[24px] items-center gap-1.5 rounded-full px-2.5 text-[12.5px] font-semibold', c.tone)}>
                      <c.icon className="size-3.5" />
                      {c.label}
                    </span>
                    <div className="ml-auto flex gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                      <Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label="Editar" onClick={() => setEditing({ id: m.id, categoria: m.categoria, texto: m.texto })}>
                        <Pencil />
                      </Button>
                      <Button variant="ghost" size="icon-sm" className="text-muted-foreground hover:text-danger" aria-label="Esquecer" onClick={() => remove(m)}>
                        <Trash2 />
                      </Button>
                    </div>
                  </div>
                  <p className="text-[15px] leading-[1.5] font-medium">{m.texto}</p>
                  <div className="mt-auto flex items-center gap-1.5 text-[12.5px] text-muted-foreground">
                    <MessageSquare className="size-3.5 text-faint" />
                    <span className="flex-1 truncate">{m.origem === 'você' ? 'você ensinou' : `aprendido pelo ${m.origem}`}</span>
                    <span className="text-faint">{new Date(m.updatedAt).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' })}</span>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing?.id ? 'Editar memória' : 'Ensinar algo ao david'}</DialogTitle>
            <DialogDescription>Uma frase curta, do jeito que você diria a um colega.</DialogDescription>
          </DialogHeader>
          {editing && (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap gap-2">
                {ORDEM.map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setEditing({ ...editing, categoria: k })}
                    className={cn('rounded-full border px-3 py-1.5 text-[13px] font-medium', editing.categoria === k ? 'border-foreground bg-foreground text-background' : 'hover:bg-muted')}
                  >
                    {CATEGORIAS[k].label}
                  </button>
                ))}
              </div>
              <Textarea
                autoFocus
                rows={3}
                placeholder="Ex.: prefiro ver o diff antes de qualquer commit em repositório de cliente."
                value={editing.texto}
                onChange={(e) => setEditing({ ...editing, texto: e.target.value })}
                onKeyDown={(e) => e.key === 'Enter' && (e.metaKey || e.ctrlKey) && save()}
              />
              {error && <span className="text-[13px] text-danger">{error}</span>}
            </div>
          )}
          <DialogFooter>
            <Button disabled={!editing?.texto.trim()} onClick={save}>
              Salvar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
