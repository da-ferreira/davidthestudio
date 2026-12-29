import { useEffect, useState } from 'react'
import type { UsoItem, UsoResumo } from '@studio/shared'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Skeleton } from '@/components/ui/skeleton'
import { Topbar } from '@/components/topbar'
import { api } from '@/lib/api'
import { TELAS } from '@/lib/uso'

const PERIODOS = [
  ['7', '7 dias'],
  ['30', '30 dias'],
  ['90', '90 dias'],
  ['0', 'Tudo'],
] as const

const dia = (d: string) => d.split('-').reverse().join('/')

export function Uso() {
  const [dias, setDias] = useState('30')
  const [dados, setDados] = useState<UsoResumo | null>(null)

  useEffect(() => {
    setDados(null)
    api<UsoResumo>(`/uso?dias=${dias}`).then(setDados)
  }, [dias])

  const semUso = dados && [
    ...[...new Set(Object.values(TELAS))].filter((t) => !dados.telas.some((x) => x.nome === t)),
    ...dados.acoesConhecidas.filter((a) => !dados.acoes.some((x) => x.nome === a)),
  ]

  return (
    <>
      <Topbar crumbs={['Seu uso']} />
      <div className="flex flex-1 flex-col gap-6 px-4 py-5 md:px-8 md:py-7">
        <div className="flex flex-col gap-1">
          <h1 className="text-[30px] font-semibold tracking-[-0.03em]">Seu uso</h1>
          <span className="text-muted-foreground">
            Quantas vezes você abriu cada tela e usou cada ação{dados?.desde ? `, contado desde ${dia(dados.desde)}` : ''}. Só a contagem fica guardada, sem o conteúdo, e nada sai do Mac.
          </span>
        </div>
        <Tabs value={dias} onValueChange={setDias}>
          <TabsList>
            {PERIODOS.map(([v, l]) => (
              <TabsTrigger key={v} value={v}>
                {l}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <div className="grid gap-6 lg:grid-cols-2">
          <Ranking titulo="Telas" itens={dados?.telas} />
          <Ranking titulo="Ações" itens={dados?.acoes} />
        </div>
        {!!semUso?.length && (
          <section className="flex flex-col gap-3">
            <div className="flex flex-col gap-0.5">
              <span className="font-medium">Sem uso no período</span>
              <span className="text-[13px] text-muted-foreground">Candidatos a sair ou a ficar mais fáceis de achar.</span>
            </div>
            <div className="flex flex-wrap gap-2">
              {semUso.map((n) => (
                <span key={n} className="rounded-full bg-surface-2 px-3 py-1 text-[13px] text-muted-foreground">
                  {n}
                </span>
              ))}
            </div>
          </section>
        )}
      </div>
    </>
  )
}

function Ranking({ titulo, itens }: { titulo: string; itens: UsoItem[] | undefined }) {
  const maior = itens?.[0]?.vezes ?? 1
  return (
    <section className="flex flex-col gap-1 rounded-[14px] border border-line px-5 py-4">
      <span className="mb-2 font-medium">{titulo}</span>
      {!itens && [0, 1, 2, 3].map((i) => <Skeleton key={i} className="my-1.5 h-5" />)}
      {itens && !itens.length && <span className="py-2 text-[13px] text-muted-foreground">Nada contado neste período.</span>}
      {itens?.map((i) => (
        <div key={i.nome} className="flex flex-col gap-1 py-1.5">
          <div className="flex items-baseline gap-3">
            <span className="min-w-0 flex-1 truncate">{i.nome}</span>
            <span className="text-[13px] text-muted-foreground tabular-nums">
              {i.dias} {i.dias === 1 ? 'dia' : 'dias'} · último {dia(i.ultimo)}
            </span>
            <span className="w-12 text-right font-medium tabular-nums">{i.vezes}</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-surface-2">
            <div className="h-full rounded-full bg-foreground/70" style={{ width: `${(i.vezes / maior) * 100}%` }} />
          </div>
        </div>
      ))}
    </section>
  )
}
