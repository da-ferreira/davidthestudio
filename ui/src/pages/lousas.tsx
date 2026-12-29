import { Cachorro } from '@/components/cachorro'
import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { MoreHorizontal, Plus } from 'lucide-react'
import type { LousaSummary } from '@studio/shared'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Topbar } from '@/components/topbar'
import { api } from '@/lib/api'
import { LOUSA_EVENT } from '@/lib/lousa'

export function Lousas() {
  const navigate = useNavigate()
  const [items, setItems] = useState<LousaSummary[] | null>(null)
  const [renaming, setRenaming] = useState<LousaSummary | null>(null)
  const [name, setName] = useState('')
  const [deleting, setDeleting] = useState<LousaSummary | null>(null)

  const load = useCallback(() => api<LousaSummary[]>('/lousas').then(setItems), [])
  useEffect(() => {
    load()
    // A IA pode criar ou desenhar numa lousa enquanto a lista está aberta.
    window.addEventListener(LOUSA_EVENT, load)
    return () => window.removeEventListener(LOUSA_EVENT, load)
  }, [load])

  const create = async () => {
    const l = await api<LousaSummary>('/lousas', { method: 'POST', body: { name: 'Quadro sem nome' } })
    navigate(`/quadro/${l.id}`)
  }

  const rename = async () => {
    if (!renaming || !name.trim()) return
    await api(`/lousas/${renaming.id}`, { method: 'PATCH', body: { name } })
    setRenaming(null)
    load()
  }

  return (
    <>
      <Topbar
        crumbs={['Quadro']}
        actions={
          <Button size="sm" onClick={create}>
            <Plus />
            Novo quadro
          </Button>
        }
      />
      <div className="flex flex-1 flex-col gap-8 px-4 py-5 md:px-8 md:py-7">
        <h1 className="text-[30px] font-semibold tracking-[-0.03em]">Quadro</h1>
        {items?.length === 0 && (
          <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed py-16 text-center">
            <Cachorro traco gesto="curioso" className="size-14 opacity-70" />
            <div className="font-medium">Nenhum quadro ainda</div>
            <p className="max-w-md text-muted-foreground">
              Desenhe à mão ou peça ao Claude, aqui ou na Oficina: "desenha no quadro o fluxo de login" ou "cria um protótipo da tela de pedidos".
            </p>
          </div>
        )}
        {!!items?.length && (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-5">
            {items.map((l) => (
              <div key={l.id} className="group flex flex-col overflow-hidden rounded-[22px] border bg-card shadow-[0_1px_2px_rgb(0_0_0/0.03),0_6px_20px_-8px_rgb(0_0_0/0.08)] hover:border-foreground/20">
                <button type="button" onClick={() => navigate(`/quadro/${l.id}`)} className="relative flex h-48 items-center justify-center overflow-hidden border-b bg-[#fbfbfa]">
                  {l.thumbnail ? (
                    <img src={l.thumbnail} alt="" className="absolute inset-0 size-full object-contain p-4" />
                  ) : (
                    <span className="text-faint">{l.pending ? 'Montando o desenho…' : 'Em branco'}</span>
                  )}
                </button>
                <div className="flex items-center gap-2 px-4 py-3.5">
                  <button type="button" onClick={() => navigate(`/quadro/${l.id}`)} className="min-w-0 flex-1 text-left">
                    <div className="truncate text-[15px] font-semibold">{l.name}</div>
                    <div className="text-[13px] text-muted-foreground">{new Date(l.updatedAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</div>
                  </button>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon-sm" className="text-muted-foreground">
                        <MoreHorizontal />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem
                        onSelect={() => {
                          setName(l.name)
                          setRenaming(l)
                        }}
                      >
                        Renomear
                      </DropdownMenuItem>
                      <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(l)}>
                        Apagar
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      <Dialog open={!!renaming} onOpenChange={(o) => !o && setRenaming(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Renomear quadro</DialogTitle>
          </DialogHeader>
          <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && rename()} />
          <DialogFooter>
            <Button disabled={!name.trim()} onClick={rename}>
              Salvar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Apagar "{deleting?.name}"?</AlertDialogTitle>
            <AlertDialogDescription>O desenho some de vez. Não dá para desfazer.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={() => deleting && api(`/lousas/${deleting.id}`, { method: 'DELETE' }).then(load)}>Apagar</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
