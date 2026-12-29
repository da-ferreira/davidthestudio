import { useEffect, useState } from 'react'
import { ChevronDown, ChevronRight, Search } from 'lucide-react'
import type { ChatAchado, StudioTerminal } from '@studio/shared'
import { Cachorro } from '@/components/cachorro'
import { MaisMenos } from '@/components/chat/diff'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { api } from '@/lib/api'
import { diaDe, duracao } from '@/lib/chat'
import { cliqueEspecial } from '@/lib/painel'
import { cn } from '@/lib/utils'

export const esperaVoce = (t: StudioTerminal) => t.atencao?.kind === 'permissao'
const CachorroDoTema = ({ t, className }: { t: StudioTerminal; className: string }) => <Cachorro gesto={esperaVoce(t) ? 'curioso' : 'pensar'} className={cn('border border-line', className)} />

function estadoDoTema(t: StudioTerminal) {
  if (esperaVoce(t)) return t.atencao!.message
  if (t.trabalhando) return `Trabalhando, ${duracao(t.trabalhando, Date.now())}`
  if (t.terminal) return 'No terminal'
  if (t.mudancas) return 'Para revisar'
  return 'Aberto'
}

const caminhoDe = (t: StudioTerminal) => `/terminais?p=${encodeURIComponent(t.folder)}&t=${t.id}`

// Os outros temas do projeto, uma linha cada, acima da conversa.
export function LinhasDeTemas({ temas, onAbrir }: { temas: StudioTerminal[]; onAbrir: (t: StudioTerminal) => void }) {
  if (!temas.length) return null
  return (
    <div className="flex flex-col">
      {temas.map((t) => (
        <button key={t.id} type="button" onClick={(e) => cliqueEspecial(e, caminhoDe(t)) || onAbrir(t)} className="group/tema flex h-10 items-center gap-2.5 border-b border-line text-left text-[14px]">
          {(t.trabalhando || esperaVoce(t)) && <CachorroDoTema t={t} className="size-[22px]" />}
          <span className="min-w-0 truncate font-medium text-subtle group-hover/tema:text-foreground" title={t.title}>
            {t.title}
          </span>
          <span className={cn('truncate text-[13.5px]', esperaVoce(t) ? 'min-w-0 shrink-[2] text-warning' : 'shrink-0 text-muted-foreground')}>{t.running ? estadoDoTema(t).toLowerCase() : diaDe(t.updatedAt).toLowerCase()}</span>
          <span className="ml-auto flex shrink-0 items-center gap-2.5">
            {t.mudancas && <MaisMenos mais={t.mudancas.mais} menos={t.mudancas.menos} />}
            <ChevronRight className="size-4 text-muted-foreground" />
          </span>
        </button>
      ))}
    </div>
  )
}

export function MenuDeTemas({ abertos, atual, folder, buscando, onBuscando, onAbrir }: { abertos: StudioTerminal[]; atual?: string; folder: string; buscando: boolean; onBuscando: (sim: boolean) => void; onAbrir: (id: string) => void }) {
  const [menu, setMenu] = useState(false)
  const aberto = menu || buscando
  const fechar = () => {
    setMenu(false)
    onBuscando(false)
  }
  const outroEspera = abertos.some((t) => t.id !== atual && esperaVoce(t))
  const ordem = [...abertos].sort((a, b) => Number(esperaVoce(b)) - Number(esperaVoce(a)) || Number(!!b.trabalhando) - Number(!!a.trabalhando))
  return (
    <Popover open={aberto} onOpenChange={(v) => (v ? setMenu(true) : fechar())}>
      <PopoverTrigger className="flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-[13.5px] text-subtle outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50">
        {outroEspera && <span className="size-[7px] rounded-full bg-amber-500" />}
        {abertos.length ? `${abertos.length} ${abertos.length === 1 ? 'aberto' : 'abertos'}` : 'Temas'}
        <ChevronDown className="size-3.5 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent align="end" className={cn('rounded-[18px] p-1.5', buscando || !abertos.length ? 'w-[440px]' : 'w-[340px]')} onCloseAutoFocus={(e) => e.preventDefault()}>
        {buscando || !abertos.length ? (
          <Busca
            folder={folder}
            onAbrir={(id) => {
              fechar()
              onAbrir(id)
            }}
          />
        ) : (
          <>
            {ordem.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={(e) => {
                  fechar()
                  if (!cliqueEspecial(e, caminhoDe(t))) onAbrir(t.id)
                }}
                className={cn('flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left hover:bg-muted', t.id === atual && 'bg-muted')}
              >
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-[14px] font-medium" title={t.title}>
                    {t.title}
                  </span>
                  <span className={cn('truncate text-[13px]', esperaVoce(t) ? 'text-warning' : 'text-muted-foreground')}>{estadoDoTema(t)}</span>
                </span>
                {t.trabalhando || esperaVoce(t) ? <CachorroDoTema t={t} className="size-6" /> : t.mudancas && <MaisMenos mais={t.mudancas.mais} menos={t.mudancas.menos} />}
              </button>
            ))}
            <button type="button" onClick={() => onBuscando(true)} className="mt-1 flex w-full items-center gap-2.5 border-t border-line px-3 pt-2.5 pb-1.5 text-left text-[14px] text-muted-foreground hover:text-foreground">
              <Search className="size-4" />
              Buscar nos temas antigos
            </button>
          </>
        )}
      </PopoverContent>
    </Popover>
  )
}

function Busca({ folder, onAbrir }: { folder: string; onAbrir: (id: string) => void }) {
  const [q, setQ] = useState('')
  const [achados, setAchados] = useState<ChatAchado[] | null>(null)
  const [sel, setSel] = useState(0)
  useEffect(() => {
    let velho = false
    const t = setTimeout(
      () =>
        api<ChatAchado[]>(`/chat/busca?${new URLSearchParams({ folder, q })}`).then((r) => {
          if (velho) return
          setAchados(r)
          setSel(0)
        }),
      q ? 250 : 0,
    )
    return () => {
      velho = true
      clearTimeout(t)
    }
  }, [q, folder])
  return (
    <>
      <div className="flex items-center gap-2.5 border-b border-line px-3 pt-1 pb-2.5">
        <Search className="size-4 shrink-0 text-muted-foreground" />
        <input
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            const n = achados?.length ?? 0
            if (n && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
              e.preventDefault()
              setSel((sel + (e.key === 'ArrowDown' ? 1 : -1) + n) % n)
            }
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && achados?.[sel]) onAbrir(achados[sel].id)
          }}
          placeholder="Buscar nos temas deste projeto"
          className="min-w-0 flex-1 bg-transparent text-[14.5px] outline-none placeholder:text-faint"
        />
      </div>
      <div className="max-h-[380px] overflow-y-auto pt-1.5">
        {!achados && <p className="px-3 py-3 text-[13.5px] text-muted-foreground">Farejando as conversas…</p>}
        {achados?.length === 0 && <p className="px-3 py-3 text-[13.5px] text-muted-foreground">Nenhum tema fala disso.</p>}
        {achados?.map((a, i) => (
          <button key={a.id} type="button" onMouseMove={() => i !== sel && setSel(i)} onClick={() => onAbrir(a.id)} className={cn('flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left', i === sel && 'bg-muted')}>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-[14px] font-medium" title={a.title}>
                {a.title}
              </span>
              {a.trecho && <span className="truncate text-[13px] text-muted-foreground">“{a.trecho}”</span>}
            </span>
            <span className="shrink-0 text-[12.5px] text-faint">{diaDe(a.updatedAt).toLowerCase()}</span>
          </button>
        ))}
      </div>
    </>
  )
}
