import { useEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, X } from 'lucide-react'
import { Button } from '@/components/ui/button'

const simples = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

function achar(raiz: HTMLElement, q: string): Range[] {
  const alvo = simples(q)
  const out: Range[] = []
  const textos = document.createTreeWalker(raiz, NodeFilter.SHOW_TEXT)
  while (textos.nextNode()) {
    const no = textos.currentNode as Text
    const conteudo = simples(no.data)
    // Se tirar o acento mudou o tamanho, as posições não batem mais com o texto da tela.
    if (conteudo.length !== no.data.length) continue
    for (let i = conteudo.indexOf(alvo); i >= 0; i = conteudo.indexOf(alvo, i + alvo.length)) {
      const r = new Range()
      r.setStart(no, i)
      r.setEnd(no, i + alvo.length)
      out.push(r)
    }
  }
  return out
}

// ⌘F: marca com a API de destaque do navegador, sem mexer no conteúdo da conversa.
export function BuscaNaConversa({ raiz, versao, onFechar }: { raiz: React.RefObject<HTMLElement | null>; versao: number; onFechar: () => void }) {
  const [q, setQ] = useState('')
  const [achados, setAchados] = useState<Range[]>([])
  const [atual, setAtual] = useState(0)
  const campo = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const t = setTimeout(() => {
      const r = q.trim() && raiz.current ? achar(raiz.current, q.trim()) : []
      setAchados(r)
      setAtual(Math.max(0, r.length - 1))
    }, 120)
    return () => clearTimeout(t)
  }, [q, versao, raiz])
  useEffect(() => {
    CSS.highlights.set('achados', new Highlight(...achados))
    const r = achados[atual]
    CSS.highlights.set('achado', new Highlight(...(r ? [r] : [])))
    r?.startContainer.parentElement?.scrollIntoView({ block: 'center' })
    return () => {
      CSS.highlights.delete('achados')
      CSS.highlights.delete('achado')
    }
  }, [achados, atual])

  const andar = (n: number) => achados.length && setAtual((atual + n + achados.length) % achados.length)
  return (
    <div className="absolute top-1 right-4 z-10 flex h-10 items-center gap-1 rounded-full border border-line-strong bg-background pr-1 pl-4">
      <input
        ref={campo}
        autoFocus
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onFechar()
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) andar(e.shiftKey ? 1 : -1)
        }}
        placeholder="Buscar nesta conversa"
        aria-label="Buscar nesta conversa"
        className="w-[180px] bg-transparent text-[14px] outline-none placeholder:text-faint pointer-coarse:text-base"
      />
      <span className="min-w-10 text-right text-[12.5px] text-muted-foreground tabular-nums">{q.trim() && (achados.length ? `${atual + 1} de ${achados.length}` : 'nada')}</span>
      <Button size="icon-xs" variant="ghost" aria-label="Anterior" title="Anterior (Enter)" onClick={() => andar(-1)}>
        <ChevronUp />
      </Button>
      <Button size="icon-xs" variant="ghost" aria-label="Próximo" title="Próximo (Shift+Enter)" onClick={() => andar(1)}>
        <ChevronDown />
      </Button>
      <Button size="icon-xs" variant="ghost" aria-label="Fechar a busca" title="Fechar (Esc)" onClick={onFechar}>
        <X />
      </Button>
    </div>
  )
}
