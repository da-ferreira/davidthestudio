import { useEffect, useState } from 'react'
import { cn } from '@/lib/utils'

// Os primeiros são em laço, de quem está trabalhando; "curioso" quase não se mexe; os três últimos acontecem uma vez.
export type Gesto = 'pensar' | 'farejar' | 'cavar' | 'roer' | 'escrever' | 'passear' | 'cocar' | 'espiar' | 'curioso' | 'oi' | 'sacudir' | 'pulo'

const VARIACOES: Partial<Record<Gesto, Gesto[]>> = {
  pensar: ['pensar', 'cocar', 'espiar'],
  farejar: ['farejar', 'espiar', 'passear'],
  cavar: ['cavar', 'farejar', 'roer'],
  escrever: ['escrever', 'pensar'],
}
const TROCA = 8
// Numa espera longa ele não repete o mesmo gesto o tempo todo.
export const variar = (gesto: Gesto, segundos: number): Gesto => {
  const lista = VARIACOES[gesto] ?? [gesto]
  return lista[Math.floor(segundos / TROCA) % lista.length]
}
const CUMPRIMENTOS: Gesto[] = ['oi', 'sacudir', 'pulo']
const cumprimento = () => CUMPRIMENTOS[Math.floor(Math.random() * CUMPRIMENTOS.length)]

export function Cachorro({ gesto, traco, className }: { gesto?: Gesto; traco?: boolean; className?: string }) {
  return <img src={traco ? '/logo.png' : '/icone.png'} alt="" data-gesto={gesto} className={cn('shrink-0', traco ? 'dark:invert' : 'rounded-[28%]', className)} />
}

const FELIZ = 'studio-cachorro-feliz'
// Terminou um trabalho ou fez um commit: o cachorro do menu dá um pulinho.
export const comemorar = () => window.dispatchEvent(new Event(FELIZ))

// Parado até alguém passar o mouse; com `festeja`, também comemora.
export function CachorroVivo({ festeja, ...props }: { festeja?: boolean; traco?: boolean; className?: string }) {
  const [gesto, setGesto] = useState<Gesto | undefined>(festeja ? undefined : 'oi')
  useEffect(() => {
    if (!festeja) return
    const pular = () => setGesto('pulo')
    window.addEventListener(FELIZ, pular)
    return () => window.removeEventListener(FELIZ, pular)
  }, [festeja])
  return (
    <span className="shrink-0" onMouseEnter={() => setGesto((g) => g ?? cumprimento())} onAnimationEnd={() => setGesto(undefined)}>
      <Cachorro {...props} gesto={gesto} />
    </span>
  )
}
