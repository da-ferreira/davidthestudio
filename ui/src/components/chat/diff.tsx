import { useState } from 'react'
import { Plus } from 'lucide-react'
import { cn } from '@/lib/utils'

export type Comentario = { linha: number; n: string; trecho: string; texto: string }

// Diff com o número da linha; o cabeçalho do git fica de fora.
// Com onComentar, o "+" ao lado da linha abre uma anotação; ⌘Enter nela manda todas de uma vez.
export function Diff({ patch, className, comentarios = [], onComentar, onMandar }: { patch: string; className?: string; comentarios?: Comentario[]; onComentar?: (c: Comentario) => void; onMandar?: () => void }) {
  const [escrevendo, setEscrevendo] = useState<number | null>(null)
  if (!patch.includes('@@')) return <p className="py-2 text-[12.5px] text-muted-foreground">Arquivo binário ou sem texto.</p>
  let antes = 0
  let depois = 0
  const linhas = patch.slice(patch.search(/^@@/m)).split('\n').flatMap((l, i, todas) => {
    const h = l.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)/)
    if (h) {
      antes = Number(h[1])
      depois = Number(h[2])
      return i ? [{ n: '', sinal: '@', texto: '⋯' }] : []
    }
    if (l.startsWith('\\') || (l === '' && i === todas.length - 1)) return []
    if (l.startsWith('-')) return [{ n: String(antes++), sinal: '-', texto: l.slice(1) }]
    if (l.startsWith('+')) return [{ n: String(depois++), sinal: '+', texto: l.slice(1) }]
    antes++
    return [{ n: String(depois++), sinal: ' ', texto: l.slice(1) }]
  })
  return (
    <div className={cn('overflow-auto font-mono text-[12.5px] leading-[1.7]', className)}>
      <div className="w-fit min-w-full">
        {linhas.map((l, i) => {
          const feito = comentarios.find((c) => c.linha === i)
          return (
            <div key={i}>
              <div className={cn('group/linha flex pr-3', l.sinal === '+' && 'bg-success-soft', l.sinal === '-' && 'bg-danger-soft', l.sinal === '@' && 'text-faint')}>
                {onComentar && l.n ? (
                  <button type="button" title="Comentar esta linha" aria-label={`Comentar a linha ${l.n}`} onClick={() => setEscrevendo(i)} className="flex w-10 shrink-0 items-center justify-end pr-3 text-faint select-none hover:text-foreground">
                    <Plus className="hidden size-3 group-hover/linha:block" />
                    <span className="group-hover/linha:hidden">{l.n}</span>
                  </button>
                ) : (
                  <span className="w-10 shrink-0 pr-3 text-right text-faint select-none">{l.n}</span>
                )}
                <span className="whitespace-pre">{l.texto || ' '}</span>
              </div>
              {escrevendo === i ? (
                <input
                  autoFocus
                  defaultValue={feito?.texto}
                  placeholder="O que mudar aqui? Enter guarda, ⌘Enter manda tudo"
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return
                    e.stopPropagation()
                    if (e.key === 'Escape') e.currentTarget.value = feito?.texto ?? ''
                    e.currentTarget.blur()
                    if (e.key === 'Enter' && e.metaKey) onMandar?.()
                  }}
                  onBlur={(e) => {
                    onComentar!({ linha: i, n: l.n, trecho: l.texto.trim(), texto: e.currentTarget.value.trim() })
                    setEscrevendo(null)
                  }}
                  className="sticky left-0 my-1 ml-10 block w-[min(420px,80%)] border-b border-foreground bg-transparent py-1 font-sans text-[14px] outline-none placeholder:text-faint"
                />
              ) : (
                feito && (
                  <button type="button" onClick={() => setEscrevendo(i)} className="sticky left-0 my-1 ml-10 block border-l-2 border-line-strong pl-3 text-left font-sans text-[14px] whitespace-normal">
                    {feito.texto}
                  </button>
                )
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

export function MaisMenos({ mais, menos, className }: { mais: number; menos: number; className?: string }) {
  return (
    <span className={cn('shrink-0 font-mono text-[12.5px]', className)}>
      <span className="text-success">+{mais}</span> <span className="text-red-600 dark:text-red-400">−{menos}</span>
    </span>
  )
}
