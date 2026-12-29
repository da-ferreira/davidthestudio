import { useEffect, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import type { ChatTarefa } from '@studio/shared'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import { duracao } from '@/lib/chat'
import { cn } from '@/lib/utils'

// Entre a conversa e a caixa: o que ficou rodando em segundo plano.
export function Andamento({ id, tarefas }: { id: string; tarefas: ChatTarefa[] }) {
  const [aberto, setAberto] = useState(false)
  return (
    <div className="flex flex-col gap-1 px-3.5 pb-2 text-[13.5px]">
      <button type="button" aria-expanded={aberto} onClick={() => setAberto(!aberto)} className="flex items-center gap-1.5 self-start text-muted-foreground hover:text-foreground">
        {tarefas.length} em segundo plano
        <ChevronRight className={cn('size-3.5 transition-transform', aberto && 'rotate-90')} />
      </button>
      {aberto && tarefas.map((t) => <Tarefa key={t.id} id={id} t={t} />)}
    </div>
  )
}

function Tarefa({ id, t }: { id: string; t: ChatTarefa }) {
  const [saida, setSaida] = useState<string | null>(null)
  const [aberta, setAberta] = useState(false)
  const [parando, setParando] = useState(false)
  const [, setAgora] = useState(0)
  useEffect(() => {
    const ler = () => {
      setAgora(Date.now())
      if (aberta) api<{ text: string }>(`/chat/${id}/tarefas/${t.id}`).then((r) => setSaida(r.text), () => {})
    }
    ler()
    const timer = setInterval(ler, aberta ? 2000 : 10_000)
    return () => clearInterval(timer)
  }, [aberta, id, t.id])
  return (
    <div className="flex flex-col border-b border-line last:border-0">
      <div className="flex h-9 items-center gap-2.5">
        <button type="button" disabled={!t.comando} aria-expanded={aberta} title={t.descricao} onClick={() => setAberta(!aberta)} className="min-w-0 truncate text-left enabled:hover:underline enabled:hover:underline-offset-4">
          {t.descricao}
        </button>
        <span className="shrink-0 text-[13px] text-muted-foreground tabular-nums">{duracao(t.desde, Date.now())}</span>
        <Button
          size="sm"
          variant="ghost"
          className="ml-auto"
          disabled={parando}
          onClick={() => {
            setParando(true)
            api(`/chat/${id}/tarefas/${t.id}`, { method: 'DELETE' }).catch(() => setParando(false))
          }}
        >
          Parar
        </Button>
      </div>
      {aberta && <pre className="mb-2 flex max-h-[200px] flex-col-reverse overflow-auto font-mono text-[12.5px] leading-[1.65] whitespace-pre-wrap text-subtle">{saida === null ? 'Lendo…' : saida.trimEnd() || 'Sem saída ainda.'}</pre>}
    </div>
  )
}
