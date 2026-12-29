import { cn } from '@/lib/utils'

// Diff com o número da linha; o cabeçalho do git fica de fora.
export function Diff({ patch, className }: { patch: string; className?: string }) {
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
        {linhas.map((l, i) => (
          <div key={i} className={cn('flex pr-3', l.sinal === '+' && 'bg-success-soft', l.sinal === '-' && 'bg-danger-soft', l.sinal === '@' && 'text-faint')}>
            <span className="w-10 shrink-0 pr-3 text-right text-faint select-none">{l.n}</span>
            <span className="whitespace-pre">{l.texto || ' '}</span>
          </div>
        ))}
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
