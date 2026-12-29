import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUp, Check, FileText, Mic, Plus, Square, X } from 'lucide-react'
import type { ChatCapacidades, ChatPrefs } from '@studio/shared'
import { AttachmentPreview, useImageAttachments } from '@/components/image-attachments'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { api } from '@/lib/api'
import { ESFORCOS, MODOS } from '@/lib/chat'
import { useDitado } from '@/lib/ditado'
import { ACCEPTED } from '@/lib/images'
import { cn } from '@/lib/utils'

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

export const rascunhos = new Map<string, string>()

type Opcao = { key: string; texto: string; dica: string; usar: () => void }

export function Composer({
  chave,
  folder,
  placeholder,
  capacidades,
  prefs,
  onPrefs,
  contexto,
  trabalhando,
  ultima,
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
  ultima?: string
  onEnviar: (text: string, images: string[]) => Promise<unknown>
  onParar: () => void
  onComando: (c: ComandoNosso) => void
  onContexto?: () => void
}) {
  const [text, setTexto] = useState(() => rascunhos.get(chave) ?? '')
  const [cursor, setCursor] = useState(0)
  const [enviando, setEnviando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [arquivos, setArquivos] = useState<{ name: string; path: string }[]>([])
  const [achados, setAchados] = useState<string[]>([])
  const [sel, setSel] = useState(0)
  const [dispensado, setDispensado] = useState('')
  const [menuModelo, setMenuModelo] = useState(false)
  const area = useRef<HTMLTextAreaElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const imagens = useImageAttachments()

  const setText = (v: string) => {
    setTexto(v)
    rascunhos.set(chave, v)
    setSel(0)
  }
  useEffect(() => {
    const el = area.current
    if (!el) return
    // Vazia, a altura é de uma linha: o scrollHeight contaria o texto de exemplo.
    el.style.height = '0'
    el.style.height = text ? `${Math.min(el.scrollHeight, 240)}px` : '34px'
  }, [text])

  const antesDaVoz = useRef('')
  const ditado = useDitado(
    () => {
      antesDaVoz.current = text && !text.endsWith(' ') ? `${text} ` : text
      area.current?.focus()
    },
    (falado) => setText(antesDaVoz.current + falado),
  )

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

  const comando = (nome: ComandoNosso) => {
    setText('')
    if (nome === 'model' || nome === 'effort') setMenuModelo(true)
    else onComando(nome)
  }

  const opcoes = useMemo((): Opcao[] => {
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
        .map((c) => ({ key: c.name, texto: `/${c.name}`, dica: c.dica, usar: () => (ehNosso(c.name) ? comando(c.name) : setText(`/${c.name} `)) }))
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
  }, [barra, arroba, achados, capacidades, text, cursor])
  const aberto = opcoes.length > 0 && dispensado !== text
  const marcado = Math.min(sel, opcoes.length - 1)
  const lista = useRef<HTMLDivElement>(null)
  // Com chaves: nos navegadores novos o scrollIntoView devolve uma promise, e o React a trataria como limpeza.
  useEffect(() => {
    lista.current?.querySelector('[data-marcado]')?.scrollIntoView({ block: 'nearest' })
  }, [marcado])

  const vazio = !text.trim() && !imagens.ids.length && !arquivos.length
  const enviar = () => {
    if (vazio || enviando || imagens.uploading) return
    const nome = text.trim().match(/^\/(\S+)$/)?.[1]
    if (nome && ehNosso(nome)) return comando(nome)
    setEnviando(true)
    setErro(null)
    const completo = [text.trim(), arquivos.map((a) => `@${a.path}`).join(' ')].filter(Boolean).join('\n\n')
    onEnviar(completo, imagens.ids)
      .then(() => {
        setText('')
        setArquivos([])
        imagens.clear()
      })
      .catch((e: Error) => setErro(e.message))
      .finally(() => setEnviando(false))
  }

  const modo = MODOS.find((m) => m.modo === prefs.modo) ?? MODOS[1]
  const modelo = capacidades?.modelos.find((m) => m.value === prefs.modelo)
  const nomeModelo = modelo?.label ?? capacidades?.modelo ?? 'Claude'
  const esforco = prefs.esforco ?? capacidades?.esforco ?? null
  const esforcos = (modelo ?? capacidades?.modelos.find((m) => m.label === nomeModelo))?.esforcos ?? []

  return (
    <div className="relative flex w-full flex-col gap-1.5">
      {aberto && (
        <div ref={lista} className="absolute inset-x-0 bottom-full z-20 mb-2 max-h-[300px] overflow-y-auto rounded-[18px] border bg-popover p-1.5 shadow-md">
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
              <span className="w-[150px] shrink-0 truncate font-mono text-[13px]" title={o.texto}>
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
        {(imagens.items.length > 0 || imagens.error || arquivos.length > 0) && (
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
            aria-label={placeholder}
            placeholder={placeholder}
            onChange={(e) => {
              setText(e.target.value)
              setCursor(e.target.selectionStart)
            }}
            onSelect={(e) => setCursor(e.currentTarget.selectionStart)}
            onPaste={(e) => {
              const files = [...e.clipboardData.files]
              if (!files.length) return
              e.preventDefault()
              receber(files)
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return
              if (aberto && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
                e.preventDefault()
                return setSel((marcado + (e.key === 'ArrowDown' ? 1 : -1) + opcoes.length) % opcoes.length)
              }
              if (aberto && (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey))) {
                e.preventDefault()
                return opcoes[marcado].usar()
              }
              if (e.key === 'Escape') {
                e.preventDefault()
                if (aberto) setDispensado(text)
                else if (trabalhando) onParar()
                return
              }
              if (e.key === 'Tab' && e.shiftKey) {
                e.preventDefault()
                return onPrefs({ ...prefs, modo: MODOS[(MODOS.indexOf(modo) + 1) % 3].modo })
              }
              if (e.key === 'ArrowUp' && !text && ultima) {
                e.preventDefault()
                return setText(ultima)
              }
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                enviar()
              }
            }}
            className={cn('min-w-0 flex-1 resize-none bg-transparent py-1.5 text-[15px] leading-[22px] outline-none placeholder:truncate placeholder:text-faint', text.startsWith('!') && 'font-mono text-[13.5px]')}
          />
          {ditado && (
            <Button type="button" size="icon-sm" variant="ghost" className={cn('mb-px', ditado.ouvindo && 'text-destructive')} aria-label={ditado.ouvindo ? 'Parar de ouvir' : 'Ditar'} title={ditado.ouvindo ? 'Parar de ouvir' : 'Ditar'} onClick={ditado.alternar}>
              <Mic />
            </Button>
          )}
          {trabalhando && vazio ? (
            <Button type="button" size="icon-sm" className="size-[34px]" aria-label="Parar" title="Parar (Esc)" onClick={onParar}>
              <Square className="size-3! fill-current" />
            </Button>
          ) : (
            <Button type="button" size="icon-sm" variant={vazio ? 'secondary' : 'default'} className="size-[34px]" disabled={vazio || enviando || imagens.uploading} aria-label="Enviar" title={trabalhando ? 'Enviar: entra na fila' : 'Enviar'} onClick={enviar}>
              <ArrowUp />
            </Button>
          )}
        </div>
      </div>
      {erro && <span className="px-3.5 text-[13px] text-destructive">{erro}</span>}
      <div className="flex h-6 items-center gap-1 px-1.5 text-[12.5px] text-muted-foreground">
        <DropdownMenu>
          <DropdownMenuTrigger className="rounded-md px-2 py-0.5 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50" title="Shift+Tab alterna">
            {modo.label}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" side="top" className="w-80">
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
          <DropdownMenuContent align="start" side="top" className="max-h-[420px] w-60">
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
        {contexto !== null && (
          <button type="button" onClick={onContexto} className={cn('ml-auto rounded-md px-2 py-0.5 tabular-nums hover:text-foreground', contexto >= 80 && 'text-warning')} title={`${contexto}% do contexto usado`}>
            {contexto}%
          </button>
        )}
      </div>
    </div>
  )
}
