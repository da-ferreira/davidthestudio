import { createContext, memo, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, Check, ChevronRight, ChevronUp, Copy, Undo2 } from 'lucide-react'
import type { ChatEstado, ChatFila, ChatPergunta, ChatResposta, Question } from '@studio/shared'
import { Cachorro, type Gesto, variar } from '@/components/cachorro'
import { BuscaNaConversa } from '@/components/chat/busca'
import { Diff, MaisMenos } from '@/components/chat/diff'
import { UserImages } from '@/components/image-attachments'
import { Markdown } from '@/components/markdown'
import { Button } from '@/components/ui/button'
import { type Chat, diaDe, duracao, fazendo, type Parte, type Passo, pensamento, preparando, resumoDoTrabalho, tituloDoPasso, type Tool, type Turno, turnos, type Usuario } from '@/lib/chat'
import { cn } from '@/lib/utils'

const UMA_HORA = 3_600_000
// ⌃O: todos os passos e o pensamento abertos.
const Detalhado = createContext(false)

// Tecla para a conversa: vale com a caixa vazia ou sem nada em foco, nunca dentro de um menu, diálogo ou outro campo.
function paraConversa(e: KeyboardEvent) {
  const alvo = e.target as HTMLElement
  if (e.defaultPrevented || alvo.closest('[role=dialog], [role=menu]')) return false
  if (alvo instanceof HTMLTextAreaElement && 'caixa' in alvo.dataset) return !alvo.value
  return !alvo.closest('input, textarea, [contenteditable]')
}

export function Conversa({
  chat,
  balao,
  topo,
  onResponder,
  onRevisar,
  onVoltar,
  detalhado,
  buscando,
  onFecharBusca,
  onAgora,
  onTirar,
  onSegundoPlano,
}: {
  chat: Chat
  balao: string
  // Os outros temas do projeto, antes do começo desta conversa.
  topo: React.ReactNode
  onResponder: (pergunta: string, r: ChatResposta) => Promise<unknown>
  onRevisar: (commit: boolean) => void
  onVoltar: (id: string) => void
  detalhado: boolean
  buscando: boolean
  onFecharBusca: () => void
  // Fila: mandar já, ou tirar (e devolver para a caixa).
  onAgora: () => Promise<unknown>
  onTirar: (id: string, editar: boolean) => void
  onSegundoPlano: () => void
}) {
  const { eventos, estado, parcial, anteriores } = chat
  const trabalhando = !!estado?.trabalhando
  const lista = useMemo(() => turnos(eventos, trabalhando), [eventos, trabalhando])
  const caixa = useRef<HTMLDivElement>(null)
  const conteudo = useRef<HTMLDivElement>(null)
  const noFim = useRef(true)
  const [longe, setLonge] = useState(false)
  const irParaOFim = () => caixa.current!.scrollTo({ top: caixa.current!.scrollHeight, behavior: 'smooth' })

  // Acompanha a resposta enquanto a pessoa estiver no fim; se ela subiu para ler, não puxa.
  useLayoutEffect(() => {
    const c = caixa.current!
    const ro = new ResizeObserver(() => noFim.current && (c.scrollTop = c.scrollHeight))
    ro.observe(conteudo.current!)
    ro.observe(c)
    c.scrollTop = c.scrollHeight
    return () => ro.disconnect()
  }, [])
  const minhas = lista.length
  useEffect(() => {
    noFim.current = true
    caixa.current!.scrollTop = caixa.current!.scrollHeight
  }, [minhas])

  const abrirAnteriores = () => {
    const c = caixa.current!
    noFim.current = false
    const deBaixo = c.scrollHeight - c.scrollTop
    const ro = new ResizeObserver(() => {
      c.scrollTop = c.scrollHeight - deBaixo
      ro.disconnect()
    })
    chat.verTudo()
    // O primeiro aviso do observador é o tamanho atual; só o seguinte é o da conversa inteira.
    requestAnimationFrame(() => ro.observe(conteudo.current!))
  }

  useEffect(() => {
    if (buscando && anteriores) abrirAnteriores()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [buscando])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.metaKey || e.ctrlKey || e.shiftKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || !paraConversa(e)) return
      e.preventDefault()
      const topo = caixa.current!.getBoundingClientRect().top + 24
      const minhas = [...conteudo.current!.querySelectorAll<HTMLElement>('[data-minha]')]
      const alvo = e.key === 'ArrowUp' ? minhas.findLast((m) => m.getBoundingClientRect().top < topo - 4) : minhas.find((m) => m.getBoundingClientRect().top > topo + 4)
      if (alvo) caixa.current!.scrollBy({ top: alvo.getBoundingClientRect().top - topo })
      else if (e.key === 'ArrowDown') irParaOFim()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const pergunta = estado?.perguntas[0]
  const rodando = useMemo(() => {
    const prontas = new Set(eventos.flatMap((e) => (e.type === 'tool_result' ? [e.tool] : [])))
    const inicio = eventos.findLastIndex((e) => e.type === 'user')
    return eventos.slice(inicio + 1).filter((e) => e.type === 'tool' && !prontas.has(e.tool)) as Tool[]
  }, [eventos])
  const agora = () => {
    if (estado!.resumindo) return { verbo: 'Enterrando os ossos', alvo: 'resumindo a conversa', gesto: 'cavar' as const }
    if (parcial.text) return { verbo: 'Escrevendo', alvo: '', gesto: 'escrever' as const }
    if (parcial.passo) return preparando(parcial.passo)
    const { verbo, alvo, gesto } = fazendo(rodando[0])
    return { verbo, gesto, alvo: rodando.length > 1 ? `${alvo} e mais ${rodando.length - 1}` : alvo }
  }
  return (
    <Detalhado value={detalhado}>
    <div className="relative flex min-h-0 flex-1 flex-col">
    {buscando && <BuscaNaConversa raiz={conteudo} versao={eventos.length} onFechar={onFecharBusca} />}
    <div
      ref={caixa}
      onScroll={(e) => {
        const c = e.currentTarget
        const falta = c.scrollHeight - c.scrollTop - c.clientHeight
        noFim.current = falta < 60
        setLonge(falta > 200)
      }}
      className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable_both-edges]"
    >
      <div ref={conteudo} className="mx-auto flex min-h-full w-full max-w-[728px] flex-col justify-end gap-6 px-6 pt-6 pb-5 @max-md/oficina:px-3">
        {anteriores > 0 ? (
          <button type="button" onClick={abrirAnteriores} className="flex items-center gap-1.5 self-center text-[13px] font-medium text-subtle hover:text-foreground">
            {anteriores} {anteriores === 1 ? 'mensagem anterior' : 'mensagens anteriores'}
            <ChevronUp className="size-3.5 text-muted-foreground" />
          </button>
        ) : (
          topo
        )}
        {lista.map((t, i) => (
          <TurnoView key={t.id} t={t} quando={separador(lista[i - 1], t, i === 0 && anteriores === 0)} balao={balao} onVoltar={onVoltar} vivo={trabalhando && i === lista.length - 1 && !parcial.text} />
        ))}
        {parcial.text && <Markdown text={parcial.text} codigoFechado className="text-[15px] text-body" />}
        {pergunta ? (
          <Pergunta key={pergunta.id} p={pergunta} mais={estado!.perguntas.length - 1} onResponder={(r) => onResponder(pergunta.id, r)} />
        ) : (
          estado?.trabalhando && <Trabalhando estado={estado} {...agora()} pensando={pensamento(parcial.pensando)} rodando={rodando} onSegundoPlano={onSegundoPlano} />
        )}
        {estado?.fila.map((f) => (
          <NaFila key={f.id} f={f} onAgora={onAgora} onTirar={onTirar} />
        ))}
        {!trabalhando && !pergunta && estado?.mudancas && (
          <div className="-mt-1 flex gap-1">
            <Button size="sm" onClick={() => onRevisar(false)}>
              Revisar {estado.mudancas.arquivos} {estado.mudancas.arquivos === 1 ? 'arquivo' : 'arquivos'}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => onRevisar(true)}>
              Commit
            </Button>
          </div>
        )}
      </div>
    </div>
    {longe && (
      <Button size="icon-sm" variant="outline" className="absolute bottom-3 left-1/2 -translate-x-1/2 bg-background" aria-label="Ir para o fim" title="Ir para o fim" onClick={irParaOFim}>
        <ArrowDown />
      </Button>
    )}
    </div>
    </Detalhado>
  )
}

// Entra sozinha entre um passo e outro. "Enviar agora" passa o comando em andamento para segundo plano ou, se não der, interrompe.
function NaFila({ f, onAgora, onTirar }: { f: ChatFila; onAgora: () => Promise<unknown>; onTirar: (id: string, editar: boolean) => void }) {
  const [enviada, setEnviada] = useState(false)
  const acao = 'underline-offset-4 hover:text-foreground hover:underline'
  return (
    <div className="flex flex-col items-end gap-1">
      <Balao m={{ id: f.id, at: '', type: 'user', text: f.text, images: f.images }} balao="bg-muted text-muted-foreground" />
      <span className="flex items-center gap-2.5 pr-1 text-[12.5px] text-muted-foreground">
        Na fila
        <button
          type="button"
          disabled={enviada}
          title="Sem esperar o que ele está fazendo (⌘Enter)"
          className="font-medium text-foreground underline-offset-4 hover:underline disabled:opacity-50"
          onClick={() => {
            setEnviada(true)
            void onAgora().finally(() => setEnviada(false))
          }}
        >
          Enviar agora
        </button>
        <button type="button" className={acao} title="Volta para a caixa (↑)" onClick={() => onTirar(f.id, true)}>
          Editar
        </button>
        <button type="button" className={acao} onClick={() => onTirar(f.id, false)}>
          Tirar
        </button>
      </span>
    </div>
  )
}

function separador(antes: Turno | undefined, t: Turno, comeco: boolean) {
  if (!t.at) return null
  if (!antes?.at) return comeco && diaDe(t.at) === 'Hoje' ? null : diaDe(t.at, true)
  return Date.parse(t.at) - Date.parse(antes.at) > UMA_HORA || diaDe(antes.at) !== diaDe(t.at) ? diaDe(t.at, true) : null
}

const TurnoView = memo(function TurnoView({ t, quando, balao, onVoltar, vivo }: { t: Turno; quando: string | null; balao: string; onVoltar: (id: string) => void; vivo: boolean }) {
  return (
    <>
      {quando && <span className="self-center text-[12.5px] text-faint">{quando}</span>}
      {t.user && <Balao m={t.user} balao={balao} onVoltar={onVoltar} />}
      {t.partes.map((p, i) => (
        <ParteView key={p.id} p={p} balao={balao} vivo={vivo && i === t.partes.length - 1} />
      ))}
    </>
  )
})

function Balao({ m, balao, onVoltar }: { m: Usuario; balao: string; onVoltar?: (id: string) => void }) {
  const [inteiro, setInteiro] = useState(false)
  // O caminho do anexo só interessa ao Claude; aqui basta o nome do arquivo.
  const text = m.text.replace(/@\S*studio-anexos\/\w+\/(\S+)/g, '$1')
  const longo = text.length > 1200 || text.split('\n').length > 14
  return (
    // tabIndex: no celular não há mouse por cima; o toque dá o foco e mostra as ações.
    <div data-minha={onVoltar ? '' : undefined} tabIndex={-1} className="group/msg flex max-w-[85%] items-center gap-1 self-end outline-none @max-md/oficina:max-w-full">
      {onVoltar && !/^[/!]/.test(m.text) && (
        <span className="flex shrink-0 opacity-0 transition-opacity group-focus-within/msg:opacity-100 group-hover/msg:opacity-100">
          <Copiar text={m.text} />
          <Button size="icon-xs" variant="ghost" className="text-muted-foreground" title="Voltar para antes desta mensagem" aria-label="Voltar para antes desta mensagem" onClick={() => onVoltar(m.id)}>
            <Undo2 />
          </Button>
        </span>
      )}
      <div className={cn('flex min-w-0 flex-col gap-2 rounded-[20px] rounded-br-[6px] px-4 py-2 text-[15px] leading-6', balao)}>
        <UserImages ids={m.images} />
        {text && <span className={cn('break-words whitespace-pre-wrap', text.startsWith('!') && 'font-mono text-[13px]', longo && !inteiro && 'line-clamp-[12]')}>{text}</span>}
        {longo && (
          <button type="button" className="self-start text-[13px] font-medium text-subtle hover:text-foreground" onClick={() => setInteiro(!inteiro)}>
            {inteiro ? 'Ver menos' : 'Ver tudo'}
          </button>
        )}
      </div>
    </div>
  )
}

function Copiar({ text, className }: { text: string; className?: string }) {
  const [ok, setOk] = useState(false)
  return (
    <Button
      size="icon-xs"
      variant="ghost"
      className={cn('text-muted-foreground', className)}
      title="Copiar"
      aria-label="Copiar"
      onClick={() =>
        navigator.clipboard.writeText(text).then(() => {
          setOk(true)
          setTimeout(() => setOk(false), 1500)
        })
      }
    >
      {ok ? <Check /> : <Copy />}
    </Button>
  )
}

function ParteView({ p, balao, vivo }: { p: Parte; balao: string; vivo: boolean }) {
  if (p.kind === 'resposta')
    return (
      <>
        {p.pergunta && <span className="text-[15px]">{p.pergunta}</span>}
        <Balao m={{ id: p.id, at: '', type: 'user', text: p.text }} balao={balao} />
      </>
    )
  if (p.kind === 'trabalho') return <Trabalho passos={p.passos} vivo={vivo} />
  if (p.kind === 'texto')
    return (
      <div className="group/texto relative">
        <Markdown text={p.text} codigoFechado className="text-[15px] text-body" />
        <Copiar text={p.text} className="absolute top-full left-0 -ml-1 opacity-0 transition-opacity group-hover/texto:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100" />
      </div>
    )
  if (p.kind === 'saida') return <Saida text={p.text} />
  if (p.kind === 'pensou') return <Pensou text={p.text} />
  return <span className={cn('text-[13.5px] whitespace-pre-wrap', p.error ? 'text-destructive' : 'text-muted-foreground')}>{p.text}</span>
}

function Pensou({ text }: { text: string }) {
  return useContext(Detalhado) && <Markdown text={text} codigoFechado className="border-l-2 border-line pl-4 text-[13.5px] text-muted-foreground" />
}

const LINHAS_DA_SAIDA = 12
function Saida({ text }: { text: string }) {
  const [aberta, setAberta] = useState(false)
  const linhas = text.split('\n')
  const sobra = linhas.length - LINHAS_DA_SAIDA
  return (
    <div className="flex flex-col items-start gap-1.5">
      <pre className="w-full overflow-x-auto font-mono text-[12.5px] leading-[1.65] text-subtle">{(aberta || sobra <= 2 ? linhas : linhas.slice(0, LINHAS_DA_SAIDA)).join('\n')}</pre>
      {sobra > 2 && (
        <button type="button" className="text-[13px] font-medium text-muted-foreground hover:text-foreground" onClick={() => setAberta(!aberta)}>
          {aberta ? 'Ver menos' : `Mais ${sobra} linhas`}
        </button>
      )}
    </div>
  )
}

// Enquanto trabalha, os últimos passos ficam à vista; o que ainda roda aparece ao lado do cachorro.
const PASSOS_VIVOS = 5
function Trabalho({ passos, vivo }: { passos: Passo[]; vivo: boolean }) {
  const detalhado = useContext(Detalhado)
  const [trocado, setTrocado] = useState(false)
  useEffect(() => setTrocado(false), [detalhado])
  const aberto = detalhado !== trocado
  const visiveis = aberto ? passos : vivo ? passos.filter((p) => p.kind === 'passo' && p.res).slice(-PASSOS_VIVOS) : []
  return (
    <div className="flex flex-col gap-1">
      <button type="button" aria-expanded={aberto} onClick={() => setTrocado(!trocado)} className="flex items-center gap-1.5 self-start text-left text-[14px] text-muted-foreground hover:text-foreground">
        {resumoDoTrabalho(passos)}
        <ChevronRight className={cn('size-3.5 shrink-0 transition-transform', aberto && 'rotate-90')} />
      </button>
      {visiveis.length > 0 && (
        <div className="mt-1 flex flex-col">
          {visiveis.map((p) => (p.kind === 'fala' ? <Markdown key={p.id} text={p.text} codigoFechado className="py-1.5 text-[14px] text-subtle" /> : p.kind === 'pensou' ? <Markdown key={p.id} text={p.text} codigoFechado className="py-1.5 text-[13.5px] text-muted-foreground" /> : <PassoView key={p.tool.id} p={p} />))}
        </div>
      )}
    </div>
  )
}

function PassoView({ p }: { p: Extract<Passo, { kind: 'passo' }> }) {
  const [aberto, setAberto] = useState(false)
  const { acao, alvo } = tituloDoPasso(p.tool)
  const patch = p.res?.patch
  const comando = p.tool.name === 'Bash' ? String(p.tool.input.command ?? '') : null
  const conta = (sinal: string) => patch!.split('\n').filter((l) => l.startsWith(sinal)).length
  return (
    <div className="flex flex-col border-b border-line last:border-0">
      <button type="button" aria-expanded={aberto} onClick={() => setAberto(!aberto)} className="flex h-9 items-center gap-2 text-left text-[13.5px]">
        <span className="shrink-0">{acao}</span>
        <span className="min-w-0 truncate text-muted-foreground" title={alvo}>
          {alvo}
        </span>
        <span className="ml-auto flex shrink-0 items-center gap-2.5">
          {p.res?.error && <span className="text-[12.5px] text-destructive">não deu certo</span>}
          {patch && <MaisMenos mais={conta('+')} menos={conta('-')} />}
          <ChevronRight className={cn('size-3.5 text-faint transition-transform', aberto && 'rotate-90')} />
        </span>
      </button>
      {aberto &&
        (patch ? (
          <Diff patch={patch} className="mb-3 max-h-[420px]" />
        ) : (
          <pre className="mb-3 max-h-[420px] overflow-auto font-mono text-[12.5px] leading-[1.65] break-words whitespace-pre-wrap text-subtle">
            {comando && <span className="text-foreground">{`$ ${comando}\n`}</span>}
            {!comando && !p.tool.input.file_path && Object.keys(p.tool.input).length > 0 && <span className="text-foreground">{`${JSON.stringify(p.tool.input, null, 2)}\n`}</span>}
            {p.res ? p.res.output || 'Sem saída.' : 'Ainda rodando…'}
          </pre>
        ))}
    </div>
  )
}

const PARALELAS = /^(Bash|Agent|Task)$/
function Trabalhando({ estado, verbo, alvo, gesto, pensando, rodando, onSegundoPlano }: { estado: ChatEstado; verbo: string; alvo: string; gesto: Gesto; pensando: string; rodando: Tool[]; onSegundoPlano: () => void }) {
  const [agora, setAgora] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setAgora(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  // Comando rápido não precisa do botão piscando na tela.
  const demorado = rodando.length > 0 && rodando.every((t) => PARALELAS.test(t.name) && agora - Date.parse(t.at) > 6000)
  return (
    <div className="flex flex-col gap-1.5 text-[14px]" role="status">
      <div className="flex items-center gap-2.5">
        <Cachorro gesto={variar(gesto, (agora - Date.parse(estado.trabalhando!)) / 1000)} className="size-[30px] border border-line" />
        <span className="brilho shrink-0 font-medium">{verbo}</span>
        {alvo && (
          <span className="min-w-0 truncate text-muted-foreground" title={alvo}>
            {alvo}
          </span>
        )}
        <span className="shrink-0 text-[13px] text-muted-foreground tabular-nums">{duracao(estado.trabalhando!, agora, true)}</span>
        {demorado && (
          <button type="button" title="Ele segue a conversa enquanto isso roda (⌃B)" className="shrink-0 text-[13px] text-muted-foreground underline-offset-4 hover:text-foreground hover:underline" onClick={onSegundoPlano}>
            Segundo plano
          </button>
        )}
      </div>
      {pensando && <p className="line-clamp-2 pl-10 text-[13.5px] text-muted-foreground">{pensando}</p>}
    </div>
  )
}

function Pergunta({ p, mais, onResponder }: { p: ChatPergunta; mais: number; onResponder: (r: ChatResposta) => Promise<unknown> }) {
  const [ocupado, setOcupado] = useState(false)
  const responder = (r: ChatResposta) => {
    setOcupado(true)
    onResponder(r).catch(() => setOcupado(false))
  }
  // As mesmas teclas do terminal: número escolhe, Esc recusa, Shift+Tab responde "Sempre" (ou aprova o plano).
  const escolhas: (ChatResposta | null)[] = p.kind === 'plan' ? [{ allow: true }, { allow: false, text: 'Continue planejando; ainda não é para fazer.' }] : p.kind === 'permission' ? [{ allow: true }, ...(p.sempre ? [{ allow: true, sempre: true }] : []), { allow: false }] : []
  const teclas = useRef((_: KeyboardEvent) => {})
  teclas.current = (e) => {
    if (ocupado || e.metaKey || e.ctrlKey || e.altKey || !paraConversa(e)) return
    const r = e.key === 'Escape' ? { allow: false } : e.key === 'Tab' && e.shiftKey ? (p.kind === 'plan' ? escolhas[0] : p.kind === 'permission' && p.sempre ? escolhas[1] : null) : escolhas[Number(e.key) - 1]
    if (!r) return
    e.preventDefault()
    responder(r)
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => teclas.current(e)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  if (p.kind === 'question') return <Opcoes questions={p.questions} ocupado={ocupado} onPronto={(answers) => responder({ allow: true, answers })} />
  if (p.kind === 'plan')
    return (
      <div className="flex flex-col gap-4">
        <Markdown text={p.plan} codigoFechado className="border-l-2 border-line-strong pl-4 text-[15px] text-body" />
        <div className="flex gap-1">
          <Button size="sm" disabled={ocupado} title="1" onClick={() => responder({ allow: true })}>
            Pode fazer
          </Button>
          <Button size="sm" variant="ghost" disabled={ocupado} title="2" onClick={() => responder(escolhas[1]!)}>
            Continuar planejando
          </Button>
        </div>
      </div>
    )
  return (
    <div className="flex flex-col gap-3">
      {p.title && <span className="text-[15px]">{p.title}</span>}
      <pre className="max-h-[320px] overflow-auto font-mono text-[13px] leading-[1.65] break-words whitespace-pre-wrap">{p.detail || tituloDoPasso({ id: p.id, at: '', type: 'tool', tool: p.id, name: p.tool, input: {} }).alvo || p.tool}</pre>
      <div className="flex flex-wrap items-center gap-1">
        <Button size="sm" disabled={ocupado} title="1" onClick={() => responder({ allow: true })}>
          Permitir
        </Button>
        {p.sempre && (
          <Button size="sm" variant="ghost" disabled={ocupado} title="2 ou Shift+Tab" onClick={() => responder({ allow: true, sempre: true })}>
            Sempre neste {p.sempre}
          </Button>
        )}
        <Button size="sm" variant="ghost" disabled={ocupado} title="Esc" onClick={() => responder({ allow: false })}>
          Não
        </Button>
        {mais > 0 && <span className="ml-2 text-[13px] text-muted-foreground">e mais {mais} na sequência</span>}
      </div>
    </div>
  )
}

function Opcoes({ questions, ocupado, onPronto }: { questions: Question[]; ocupado: boolean; onPronto: (a: Record<string, string>) => void }) {
  const [respostas, setRespostas] = useState<Record<string, string>>({})
  const [marcadas, setMarcadas] = useState<string[]>([])
  const n = Object.keys(respostas).length
  const q = questions[n] ?? questions.at(-1)!
  const responder = (valor: string) => {
    const tudo = { ...respostas, [q.question]: valor }
    setMarcadas([])
    setRespostas(tudo)
    if (Object.keys(tudo).length >= questions.length) onPronto(tudo)
  }
  const teclas = useRef((_: KeyboardEvent) => {})
  teclas.current = (e) => {
    if (ocupado || e.metaKey || e.ctrlKey || e.altKey || !paraConversa(e)) return
    const o = q.options[Number(e.key) - 1]
    if (o) escolher(o.label)
    else if (e.key === 'Enter' && q.multiSelect && marcadas.length && !(e.target instanceof HTMLButtonElement)) responder(marcadas.join(', '))
    else return
    e.preventDefault()
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => teclas.current(e)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  const escolher = (label: string) => (q.multiSelect ? setMarcadas((m) => (m.includes(label) ? m.filter((x) => x !== label) : [...m, label])) : responder(label))
  return (
    <div className="flex flex-col gap-1">
      <span className="pb-2 text-[15px]">
        {q.question}
        {questions.length > 1 && (
          <span className="ml-2 text-[13px] text-muted-foreground">
            {Math.min(n + 1, questions.length)} de {questions.length}
          </span>
        )}
      </span>
      {q.options.map((o, i) => (
        <button key={o.label} type="button" disabled={ocupado} aria-pressed={q.multiSelect ? marcadas.includes(o.label) : undefined} onClick={() => escolher(o.label)} className="group/op flex gap-3 border-b border-line py-3 text-left disabled:opacity-60">
          <span className="w-3 shrink-0 text-[15px] text-faint tabular-nums">{marcadas.includes(o.label) ? <Check className="mt-1 size-4 text-foreground" /> : i + 1}</span>
          <span className="flex min-w-0 flex-col">
            <span className="text-[15px] font-medium underline-offset-4 group-hover/op:underline">{o.label}</span>
            {o.description && <span className="text-[13.5px] text-muted-foreground">{o.description}</span>}
          </span>
        </button>
      ))}
      {q.multiSelect && (
        <Button size="sm" className="mt-3 self-start" disabled={!marcadas.length || ocupado} onClick={() => responder(marcadas.join(', '))}>
          Continuar
        </Button>
      )}
    </div>
  )
}
