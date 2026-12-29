import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUp, Check, FileText, Loader2, Mic, Plus, Square, X } from 'lucide-react'
import type { ChatCapacidades, ChatFila, ChatPrefs } from '@studio/shared'
import { AttachmentPreview, useImageAttachments } from '@/components/image-attachments'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { api } from '@/lib/api'
import { ESFORCOS, MODOS } from '@/lib/chat'
import { useDitado } from '@/lib/ditado'
import { ACCEPTED } from '@/lib/images'
import { cn } from '@/lib/utils'
import { contarUso } from '@/lib/uso'

// Os que o chat resolve por conta própria: no Claude Code eles abrem telas do terminal.
const NOSSOS = [
  ['model', 'Trocar o modelo deste tema'],
  ['effort', 'Quanto ele pensa antes de responder'],
  ['permissions', 'O que ele pode fazer sem perguntar'],
  ['mcp', 'Ferramentas conectadas'],
  ['resume', 'Buscar e retomar um tema antigo'],
  ['rewind', 'Voltar a conversa e os arquivos para antes'],
  ['remote-control', 'Continuar pelo celular'],
  ['memory', 'Instruções e memória do projeto'],
  ['clear', 'Começar outro tema'],
  ['plan', 'Planejar antes de fazer'],
  ['btw', 'Perguntar à parte, sem entrar na conversa'],
  ['diff', 'O que mudou nos arquivos'],
  ['branch', 'Começar outro tema a partir daqui'],
  ['rename', 'Mudar o nome do tema'],
  ['copy', 'Copiar a última resposta'],
  ['export', 'Baixar a conversa em texto'],
  ['keybindings', 'Atalhos do teclado'],
] as const
const TRADUZIDOS: Record<string, string> = {
  usage: 'Quanto do limite já foi',
  compact: 'Resumir para liberar contexto',
  context: 'O que está ocupando o contexto',
  init: 'Criar o CLAUDE.md do projeto',
  review: 'Revisar um pull request',
  'code-review': 'Revisar as mudanças',
}
export type ComandoNosso = (typeof NOSSOS)[number][0]
const ehNosso = (n: string): n is ComandoNosso => NOSSOS.some(([x]) => x === n)

// Estes aceitam texto depois do nome.
const COM_TEXTO = new Set(['plan', 'btw', 'rename'])

export const rascunhos = new Map<string, string>()
const guardados = new Map<string, string>()
// Rascunhos apagados com Esc Esc: a seta para cima traz de volta.
const apagados: string[] = []
const simples = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
const linhasDe = (s: string) => s.split('\n').length
const DUPLO = 600
// Num menu aberto, 1 a 9 escolhe o item.
const porNumero = (e: React.KeyboardEvent<HTMLElement>) => e.currentTarget.querySelectorAll<HTMLElement>('[role=menuitem]')[Number(e.key) - 1]?.click()

type Opcao = { key: string; texto: string; dica: string; longa?: boolean; usar: () => void }

// O som da voz enquanto grava: mostra que o microfone está pegando.
function Onda({ ditado }: { ditado: NonNullable<ReturnType<typeof useDitado>> }) {
  const barras = useRef<HTMLSpanElement>(null)
  const volume = useRef(ditado.volume)
  const ouvindo = ditado.estado === 'ouvindo'
  useEffect(() => {
    if (!ouvindo) return
    const niveis = Array<number>(16).fill(0)
    const t = setInterval(() => {
      niveis.push(volume.current())
      niveis.shift()
      niveis.forEach((n, i) => ((barras.current!.children[i] as HTMLElement).style.height = `${3 + n * 15}px`))
    }, 70)
    return () => clearInterval(t)
  }, [ouvindo])
  return (
    <span role="status" className="mb-1.5 flex h-[22px] shrink-0 items-center gap-2 text-[12.5px] text-muted-foreground tabular-nums">
      <span ref={barras} aria-hidden className={cn('flex h-full items-center gap-[2px]', !ouvindo && 'opacity-40')}>
        {Array.from({ length: 16 }, (_, i) => (
          <span key={i} className="h-[3px] w-[2px] rounded-full bg-foreground" />
        ))}
      </span>
      {ouvindo ? `${Math.floor(ditado.segundos / 60)}:${String(ditado.segundos % 60).padStart(2, '0')}` : 'Escrevendo'}
    </span>
  )
}

export function Composer({
  chave,
  folder,
  placeholder,
  capacidades,
  prefs,
  onPrefs,
  contexto,
  trabalhando,
  perguntando,
  sugestao,
  minhas,
  id,
  temFila,
  devolvida,
  onPuxarFila,
  onAgora,
  onEnviar,
  onParar,
  onComando,
  onContexto,
}: {
  chave: string
  folder: string
  placeholder: string
  capacidades: ChatCapacidades | null
  prefs: ChatPrefs
  onPrefs: (p: ChatPrefs) => void
  contexto: number | null
  trabalhando: boolean
  // Tem pergunta ou permissão na tela: com a caixa vazia, as teclas são dela.
  perguntando: boolean
  sugestao: string | null
  // As mensagens deste tema, da mais nova para a mais antiga; as dos outros temas a caixa busca quando precisa.
  minhas: string[]
  id?: string
  temFila: boolean
  // Mensagem que saiu da fila para ser editada.
  devolvida: ChatFila | null
  onPuxarFila: () => void
  onAgora: () => Promise<unknown>
  onEnviar: (text: string, images: string[]) => Promise<unknown>
  onParar: () => void
  onComando: (c: ComandoNosso, texto?: string) => void
  onContexto?: () => void
}) {
  const [text, setTexto] = useState(() => rascunhos.get(chave) ?? '')
  const [cursor, setCursor] = useState(0)
  const [enviando, setEnviando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [arquivos, setArquivos] = useState<{ name: string; path: string }[]>([])
  const [achados, setAchados] = useState<string[]>([])
  const [sel, setSel] = useState<number | null>(null)
  const [dispensado, setDispensado] = useState('')
  const [menuModelo, setMenuModelo] = useState(false)
  const [menuModo, setMenuModo] = useState(false)
  const [colados, setColados] = useState<{ id: string; text: string }[]>([])
  const [antigas, setAntigas] = useState<string[] | null>(null)
  // Posição ao andar pelas mensagens antigas; o rascunho fica guardado para a volta.
  const andando = useRef<{ i: number; rascunho: string } | null>(null)
  // ⌃R: a caixa vira busca nas mensagens antigas; guarda o que estava escrito.
  const [procurando, setProcurando] = useState<string | null>(null)
  const [dica, setDica] = useState<string | null>(null)
  const ultimoEsc = useRef(0)
  const area = useRef<HTMLTextAreaElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const imagens = useImageAttachments()

  const setText = (v: string) => {
    setTexto(v)
    if (procurando === null) rascunhos.set(chave, v)
    setSel(null)
  }
  const escrever = (v: string, pos = v.length) => {
    setText(v)
    setCursor(pos)
    requestAnimationFrame(() => {
      area.current?.focus()
      area.current?.setSelectionRange(pos, pos)
    })
  }
  const inserir = (s: string, apagar = 0) => {
    const { selectionStart: de, selectionEnd: ate } = area.current!
    escrever(text.slice(0, de - apagar) + s + text.slice(ate), de - apagar + s.length)
  }

  useEffect(() => {
    if (!devolvida) return
    escrever([devolvida.text, text].filter(Boolean).join('\n'))
    if (devolvida.images.length) imagens.restore(devolvida.images)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [devolvida])

  const mandadas = useMemo(() => [...new Set([...apagados, ...minhas, ...(antigas ?? [])])], [minhas, antigas])
  const buscarAntigas = () => {
    if (antigas) return
    setAntigas([])
    api<string[]>(`/chat/minhas?${new URLSearchParams({ folder, ...(id && { id }) })}`).then(setAntigas, () => setAntigas(null))
  }
  const andar = (n: number) => {
    buscarAntigas()
    const lista = [...new Set([...apagados, ...mandadas])]
    const i = (andando.current?.i ?? -1) + n
    if (i >= lista.length) return
    andando.current ??= { i, rascunho: text }
    const { rascunho } = andando.current
    if (i < 0) {
      andando.current = null
      return escrever(rascunho)
    }
    escrever(lista[i])
    andando.current = { i, rascunho }
  }
  const apagar = () => {
    if (text.trim()) apagados.unshift(text)
    apagados.splice(10)
    setText('')
  }
  const sairDaBusca = (v: string) => {
    setProcurando(null)
    rascunhos.set(chave, v)
    escrever(v)
  }
  const avisar = (t: string) => {
    setDica(t)
    setTimeout(() => setDica(null), 1400)
  }
  useEffect(() => {
    const el = area.current
    if (!el) return
    // Vazia, a altura é de uma linha: o scrollHeight contaria o texto de exemplo.
    el.style.height = '0'
    el.style.height = text ? `${Math.min(el.scrollHeight, 240)}px` : '34px'
  }, [text])

  const antesDaVoz = useRef('')
  const ditado = useDitado({
    folder,
    comecar: () => {
      antesDaVoz.current = text && !/\s$/.test(text) ? `${text} ` : text
      area.current?.focus()
    },
    escrever: (falado) => escrever(antesDaVoz.current + falado),
    erro: setErro,
  })
  const falando = !!ditado && ditado.estado !== 'parado'

  const receber = (files: File[]) => {
    imagens.add(files.filter((f) => ACCEPTED.includes(f.type)))
    for (const f of files.filter((x) => !ACCEPTED.includes(x.type))) {
      const leitor = new FileReader()
      leitor.onload = () => {
        const url = leitor.result as string
        api<{ path: string }>('/chat/anexos', { method: 'POST', body: { name: f.name, data: url.slice(url.indexOf(',') + 1) } })
          .then((r) => setArquivos((as) => [...as, { name: f.name, path: r.path }]))
          .catch((e: Error) => setErro(e.message))
      }
      leitor.onerror = () => setErro(`Não deu para ler ${f.name}`)
      leitor.readAsDataURL(f)
    }
  }

  const barra = text.match(/^\/(\S*)$/)?.[1]
  const meio = text.slice(0, cursor).match(/\s\/([a-z][\w:-]*)$/i)?.[1]
  const arroba = text.slice(0, cursor).match(/(?:^|\s)@(\S*)$/)?.[1]
  useEffect(() => {
    if (!arroba) return setAchados([])
    let velho = false
    const t = setTimeout(() => api<string[]>(`/chat/arquivos?${new URLSearchParams({ folder, q: arroba })}`).then((r) => !velho && setAchados(r), () => {}), 120)
    return () => {
      velho = true
      clearTimeout(t)
    }
  }, [arroba, folder])

  const comando = (nome: ComandoNosso, texto?: string) => {
    setText('')
    contarUso('acao', `Comando /${nome}`)
    if (nome === 'model' || nome === 'effort') setMenuModelo(true)
    else if (nome === 'plan') {
      onPrefs({ ...prefs, modo: 'plan' })
      if (texto) return onEnviar(texto, imagens.ids).then(() => imagens.clear())
    } else onComando(nome, texto)
  }

  const opcoes = useMemo((): Opcao[] => {
    if (procurando !== null) {
      const q = simples(text.trim())
      return mandadas
        .filter((m) => simples(m).includes(q))
        .slice(0, 30)
        .map((m) => ({ key: m, texto: m.replace(/\s+/g, ' ').slice(0, 200), dica: '', longa: true, usar: () => sairDaBusca(m) }))
    }
    if (meio) {
      const q = meio.toLowerCase()
      return (capacidades?.comandos ?? [])
        .filter((c) => c.name.toLowerCase().startsWith(q) || c.name.toLowerCase().split(':').at(-1)!.startsWith(q))
        .slice(0, 20)
        .map((c) => ({
          key: c.name,
          texto: `/${c.name}`,
          dica: TRADUZIDOS[c.name] ?? c.description,
          usar: () => {
            const antes = text.slice(0, cursor).replace(/\/\S*$/, `/${c.name} `)
            escrever(antes + text.slice(cursor), antes.length)
          },
        }))
    }
    if (barra !== undefined) {
      const q = barra.toLowerCase()
      const todos = [
        ...['usage', 'compact'].map((name) => ({ name, dica: TRADUZIDOS[name] })),
        ...NOSSOS.map(([name, dica]) => ({ name: name as string, dica: dica as string })),
        ...(capacidades?.comandos ?? []).map((c) => ({ name: c.name, dica: TRADUZIDOS[c.name] ?? c.description })),
      ]
      return todos
        .filter((c, i) => c.name.toLowerCase().includes(q) && todos.findIndex((x) => x.name === c.name) === i)
        .sort((a, b) => Number(b.name.startsWith(q)) - Number(a.name.startsWith(q)))
        .slice(0, 40)
        .map((c) => ({ key: c.name, texto: `/${c.name}`, dica: c.dica, usar: () => (ehNosso(c.name) && !COM_TEXTO.has(c.name) ? void comando(c.name) : setText(`/${c.name} `)) }))
    }
    if (arroba)
      return achados.map((p) => ({
        key: p,
        texto: p.split('/').at(-1)!,
        dica: p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '',
        usar: () => {
          const antes = text.slice(0, cursor).replace(/@\S*$/, `@${p} `)
          setText(antes + text.slice(cursor))
          setCursor(antes.length)
        },
      }))
    return []
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [barra, arroba, meio, procurando, mandadas, achados, capacidades, text, cursor])
  const aberto = opcoes.length > 0 && (dispensado !== text || procurando !== null)
  // No meio da frase nada vem marcado: Enter continua enviando, Tab completa.
  const marcado = Math.min(sel ?? (meio && procurando === null ? -1 : 0), opcoes.length - 1)
  const lista = useRef<HTMLDivElement>(null)
  // Com chaves: nos navegadores novos o scrollIntoView devolve uma promise, e o React a trataria como limpeza.
  useEffect(() => {
    lista.current?.querySelector('[data-marcado]')?.scrollIntoView({ block: 'nearest' })
  }, [marcado])

  const vazio = !text.trim() && !imagens.ids.length && !arquivos.length && !colados.length
  const enviar = (ja = false) => {
    if (enviando || imagens.uploading || procurando !== null) return
    if (vazio) return void (ja && temFila && onAgora())
    const [, nome, resto] = text.trim().match(/^\/(\S+)(?:\s+([\s\S]+))?$/) ?? []
    if (nome && ehNosso(nome) && (!resto || COM_TEXTO.has(nome))) return void comando(nome, resto)
    setEnviando(true)
    setErro(null)
    andando.current = null
    const completo = [text.trim(), ...colados.map((c) => c.text), arquivos.map((a) => `@${a.path}`).join(' ')].filter(Boolean).join('\n\n')
    onEnviar(completo, imagens.ids)
      .then(() => {
        setText('')
        setArquivos([])
        setColados([])
        imagens.clear()
        if (ja && trabalhando) return onAgora()
      })
      .catch((e: Error) => setErro(e.message))
      .finally(() => setEnviando(false))
  }

  const modo = MODOS.find((m) => m.modo === prefs.modo) ?? MODOS[1]
  const modelo = capacidades?.modelos.find((m) => m.value === prefs.modelo)
  const nomeModelo = modelo?.label ?? capacidades?.modelo ?? 'Claude'
  const esforco = prefs.esforco ?? capacidades?.esforco ?? null
  const esforcos = (modelo ?? capacidades?.modelos.find((m) => m.label === nomeModelo))?.esforcos ?? []
  const mostraSugestao = !!sugestao && !text && !imagens.items.length && !arquivos.length && !colados.length && !trabalhando && !perguntando

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const comShift = e.metaKey && e.shiftKey && e.key.toLowerCase()
      if (comShift === 'm') setMenuModo(true)
      else if (comShift === 'i' || comShift === 'e' || (e.altKey && !e.metaKey && e.code === 'KeyP')) setMenuModelo(true)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const focarCaixa = (e: Event) => {
    e.preventDefault()
    area.current?.focus()
  }
  const tecla = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return
    const usar = (fn: () => void) => {
      e.preventDefault()
      fn()
    }
    const seta = e.key === 'ArrowUp' || e.key === 'ArrowDown'
    const so = !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey
    if (falando) {
      if (e.key === 'Escape') return usar(() => ditado.parar(true))
      if (e.key === 'Enter') return usar(() => ditado.parar())
    }
    if (procurando !== null && e.key === 'Escape') return usar(() => sairDaBusca(procurando))
    if (procurando !== null && e.key === 'Enter' && !aberto) return e.preventDefault()
    if (e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'r')
      return usar(() => {
        if (procurando !== null) return setSel((marcado + 1) % Math.max(1, opcoes.length))
        buscarAntigas()
        setProcurando(text)
        setTexto('')
        setSel(null)
      })
    if (aberto && seta && so) return usar(() => setSel(((marcado < 0 && e.key === 'ArrowUp' ? 0 : marcado) + (e.key === 'ArrowDown' ? 1 : -1) + opcoes.length) % opcoes.length))
    if (aberto && so && (e.key === 'Tab' || (e.key === 'Enter' && marcado >= 0))) return usar(opcoes[Math.max(0, marcado)].usar)
    if (e.key === 'Escape') {
      if (aberto) return usar(() => setDispensado(text))
      if (perguntando && !text) return
      return usar(() => {
        if (trabalhando) return onParar()
        const duas = Date.now() - ultimoEsc.current < DUPLO
        ultimoEsc.current = duas ? 0 : Date.now()
        if (duas && text) return apagar()
        if (duas) return onComando('rewind')
        if (text) avisar('Esc de novo apaga')
      })
    }
    if (e.key === 'Enter') {
      if (e.shiftKey) return
      if (e.metaKey || e.ctrlKey) return usar(() => enviar(true))
      if (e.altKey) return usar(() => inserir('\n'))
      if (text[e.currentTarget.selectionStart - 1] === '\\') return usar(() => inserir('\n', 1))
      return usar(() => enviar())
    }
    if (e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'j') return usar(() => inserir('\n'))
    if (e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 's')
      return usar(() => {
        if (text) {
          guardados.set(chave, text)
          setText('')
          return avisar('Guardado; ⌃S devolve')
        }
        escrever(guardados.get(chave) ?? '')
        guardados.delete(chave)
      })
    if (e.key === 'Tab' && e.shiftKey) {
      if (perguntando && !text) return
      return usar(() => onPrefs({ ...prefs, modo: MODOS[(MODOS.indexOf(modo) + 1) % 3].modo }))
    }
    if (mostraSugestao && so && (e.key === 'Tab' || e.key === 'ArrowRight')) return usar(() => escrever(sugestao))
    if (e.key === 'Tab' && so && text.startsWith('!')) {
      const igual = mandadas.find((m) => m.startsWith(text) && m !== text)
      return usar(() => igual && escrever(igual))
    }
    if (seta && e.shiftKey && !e.metaKey && !e.altKey && !text && esforcos.length) {
      const i = Math.max(0, esforcos.indexOf(esforco ?? 'medium')) + (e.key === 'ArrowUp' ? 1 : -1)
      return usar(() => esforcos[i] && onPrefs({ ...prefs, esforco: esforcos[i] }))
    }
    if (seta && so) {
      const { selectionStart: de, selectionEnd: ate } = e.currentTarget
      const parada = !!andando.current && de === ate && de === text.length
      if (e.key === 'ArrowUp' && (de === 0 && ate === 0 ? true : parada)) return usar(() => (temFila && !andando.current ? onPuxarFila() : andar(1)))
      if (e.key === 'ArrowDown' && parada) return usar(() => andar(-1))
    }
    if (e.key === '?' && !text) return usar(() => onComando('keybindings'))
  }

  return (
    <div className="relative flex w-full flex-col gap-1.5">
      {aberto && (
        <div ref={lista} data-lista className="absolute inset-x-0 bottom-full z-20 mb-2 max-h-[300px] overflow-y-auto rounded-[18px] border bg-popover p-1.5 shadow-md">
          {opcoes.map((o, i) => (
            <button
              key={o.key}
              type="button"
              data-marcado={i === marcado || undefined}
              onMouseMove={() => i !== marcado && setSel(i)}
              onMouseDown={(e) => {
                e.preventDefault()
                o.usar()
              }}
              className={cn('flex w-full items-baseline gap-4 rounded-xl px-3 py-2 text-left', i === marcado && 'bg-muted')}
            >
              <span className={o.longa ? 'min-w-0 truncate text-[14px]' : 'w-[150px] shrink-0 truncate font-mono text-[13px]'} title={o.texto}>
                {o.texto}
              </span>
              <span className="min-w-0 truncate text-[13px] text-muted-foreground">{o.dica}</span>
            </button>
          ))}
        </div>
      )}
      <div
        {...imagens.dropProps}
        onDrop={(e) => {
          if (!e.dataTransfer.types.includes('Files')) return
          e.preventDefault()
          imagens.dropProps.onDragLeave(e)
          receber([...e.dataTransfer.files])
        }}
        className={cn('flex flex-col rounded-[24px] border border-line-strong bg-background', imagens.dragging && 'border-foreground')}
      >
        {(imagens.items.length > 0 || imagens.error || arquivos.length > 0 || colados.length > 0) && (
          <div className="flex flex-wrap items-end gap-2 px-4 pt-3.5">
            <AttachmentPreview attachments={imagens} />
            {arquivos.map((a) => (
              <span key={a.path} className="flex h-8 max-w-60 items-center gap-1.5 rounded-[10px] border px-2.5 text-[13px]">
                <FileText className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate" title={a.name}>
                  {a.name}
                </span>
                <button type="button" aria-label={`Tirar ${a.name}`} onClick={() => setArquivos((as) => as.filter((x) => x.path !== a.path))}>
                  <X className="size-3.5 text-muted-foreground hover:text-foreground" />
                </button>
              </span>
            ))}
            {colados.map((c) => (
              <span key={c.id} className="flex h-8 max-w-72 items-center gap-1.5 rounded-[10px] border px-2.5 text-[13px]">
                <button
                  type="button"
                  title="Pôr o texto na caixa"
                  className="min-w-0 truncate hover:underline hover:underline-offset-4"
                  onClick={() => {
                    setColados((cs) => cs.filter((x) => x.id !== c.id))
                    escrever([text, c.text].filter(Boolean).join('\n'))
                  }}
                >
                  Texto colado, {linhasDe(c.text) > 1 ? `${linhasDe(c.text)} linhas` : `${c.text.length} letras`}
                </button>
                <button type="button" aria-label="Tirar o texto colado" onClick={() => setColados((cs) => cs.filter((x) => x.id !== c.id))}>
                  <X className="size-3.5 text-muted-foreground hover:text-foreground" />
                </button>
              </span>
            ))}
          </div>
        )}
        <div className="flex items-end gap-1 p-1.5">
          <Button type="button" size="icon-sm" variant="ghost" className="mb-px" aria-label="Anexar" title="Anexar imagem ou arquivo" onClick={() => input.current?.click()}>
            <Plus />
          </Button>
          <input
            ref={input}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              receber([...(e.target.files ?? [])])
              e.target.value = ''
            }}
          />
          <textarea
            ref={area}
            autoFocus
            rows={1}
            value={text}
            data-caixa
            readOnly={falando}
            aria-label={placeholder}
            placeholder={procurando !== null ? 'Procurar no que você já mandou' : mostraSugestao ? sugestao : placeholder}
            onChange={(e) => {
              andando.current = null
              if (e.target.value.startsWith('!')) buscarAntigas()
              setText(e.target.value)
              setCursor(e.target.selectionStart)
            }}
            onSelect={(e) => setCursor(e.currentTarget.selectionStart)}
            onPaste={(e) => {
              const files = [...e.clipboardData.files]
              const colado = e.clipboardData.getData('text/plain')
              if (files.length) receber(files)
              else if (colado.length > 1500 || linhasDe(colado) > 20) setColados((cs) => [...cs, { id: crypto.randomUUID(), text: colado.trimEnd() }])
              else return
              e.preventDefault()
            }}
            onKeyDown={tecla}
            className={cn('min-w-0 flex-1 resize-none bg-transparent py-1.5 text-[15px] leading-[22px] outline-none placeholder:truncate placeholder:text-faint pointer-coarse:text-base', text.startsWith('!') && 'font-mono text-[13.5px]')}
          />
          {mostraSugestao && (
            <button type="button" title="Usar a sugestão (Tab)" onClick={() => escrever(sugestao)} className="mb-1.5 shrink-0 rounded-md px-1.5 text-[12.5px] leading-[22px] text-muted-foreground hover:text-foreground">
              Tab
            </button>
          )}
          {ditado && (ditado.estado === 'ouvindo' || ditado.estado === 'escrevendo') && <Onda ditado={ditado} />}
          {ditado && (
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              className="mb-px"
              disabled={ditado.estado === 'escrevendo' || ditado.estado === 'preparando'}
              aria-label={ditado.estado === 'ouvindo' ? 'Parar e escrever' : 'Falar'}
              title={ditado.estado === 'ouvindo' ? 'Parar e escrever (Enter)' : 'Falar'}
              onClick={ditado.alternar}
            >
              {ditado.estado === 'ouvindo' ? <Check /> : ditado.estado === 'parado' ? <Mic /> : <Loader2 className="animate-spin" />}
            </Button>
          )}
          {trabalhando && vazio ? (
            <Button type="button" size="icon-sm" className="size-[34px]" aria-label="Parar" title="Parar (Esc)" onClick={onParar}>
              <Square className="size-3! fill-current" />
            </Button>
          ) : (
            <Button type="button" size="icon-sm" variant={vazio ? 'secondary' : 'default'} className="size-[34px]" disabled={vazio || falando || enviando || imagens.uploading} aria-label="Enviar" title={trabalhando ? 'Enviar: entra na fila (⌘Enter manda já)' : 'Enviar'} onClick={() => enviar()}>
              <ArrowUp />
            </Button>
          )}
        </div>
      </div>
      {erro && <span className="px-3.5 text-[13px] text-destructive">{erro}</span>}
      <div className="flex h-6 items-center gap-1 px-1.5 text-[12.5px] text-muted-foreground">
        <DropdownMenu open={menuModo} onOpenChange={setMenuModo}>
          <DropdownMenuTrigger className="rounded-md px-2 py-0.5 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50" title="Shift+Tab alterna">
            {modo.label}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" side="top" className="w-80" onKeyDown={porNumero} onCloseAutoFocus={focarCaixa}>
            {MODOS.map((m) => (
              <DropdownMenuItem key={m.modo} onSelect={() => onPrefs({ ...prefs, modo: m.modo })}>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="font-medium">{m.label}</span>
                  <span className="text-[12px] text-muted-foreground">{m.dica}</span>
                </span>
                {m.modo === prefs.modo && <Check />}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu open={menuModelo} onOpenChange={setMenuModelo}>
          <DropdownMenuTrigger className="rounded-md px-2 py-0.5 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50">
            {nomeModelo}
            {esforco && `, ${ESFORCOS[esforco] ?? esforco}`}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" side="top" className="max-h-[420px] w-60" onKeyDown={porNumero} onCloseAutoFocus={focarCaixa}>
            <DropdownMenuLabel>Modelo</DropdownMenuLabel>
            {capacidades?.modelos.map((m) => (
              <DropdownMenuItem key={m.value} onSelect={() => onPrefs({ ...prefs, modelo: m.value, esforco: prefs.esforco && m.esforcos.includes(prefs.esforco) ? prefs.esforco : null })}>
                <span className="flex-1">{m.label}</span>
                {m.label === nomeModelo && <Check />}
              </DropdownMenuItem>
            ))}
            {esforcos.length > 0 && <DropdownMenuLabel className="mt-1 border-t pt-2">Quanto pensa</DropdownMenuLabel>}
            {esforcos.map((e) => (
              <DropdownMenuItem key={e} onSelect={() => onPrefs({ ...prefs, esforco: e })}>
                <span className="flex-1 first-letter:uppercase">{ESFORCOS[e] ?? e}</span>
                {e === esforco && <Check />}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        {dica && <span className="truncate px-2 text-faint">{dica}</span>}
        {contexto !== null && (
          <button type="button" onClick={onContexto} className={cn('ml-auto rounded-md px-2 py-0.5 tabular-nums hover:text-foreground', contexto >= 80 && 'text-warning')} title={`${contexto}% do contexto usado`}>
            {contexto}%
          </button>
        )}
      </div>
    </div>
  )
}
