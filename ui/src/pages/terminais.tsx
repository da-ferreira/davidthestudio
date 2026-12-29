import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import { Check, ChevronDown, Globe, MessageSquare, MoreHorizontal, Plus, SquarePen } from 'lucide-react'
import type { ChatEvento, ChatFila, ChatPrefs, ChatResposta, DemandaDetail, StudioTerminal, TerminalProject } from '@studio/shared'
import { CachorroVivo } from '@/components/cachorro'
import { Andamento } from '@/components/chat/andamento'
import { Atalhos } from '@/components/chat/atalhos'
import { Composer, type ComandoNosso, rascunhos } from '@/components/chat/composer'
import { Conversa } from '@/components/chat/conversa'
import { PainelAlteracoes, PainelAparte, PainelFerramentas, PainelRegras, PainelVoltar } from '@/components/chat/paineis'
import { LinhasDeTemas, MenuDeTemas } from '@/components/chat/temas'
import { AbrirArquivo } from '@/components/markdown'
import { Topbar } from '@/components/topbar'
import { TerminalPanel } from '@/components/terminal-panel'
import { OficinaPanel } from '@/components/oficina-panel'
import { NavegadorPane } from '@/components/navegador-pane'
import { useSidebar } from '@/components/ui/sidebar'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { navegador, useNavEstado } from '@/lib/navegador'
import { AddProjectDialog, LinkDemandaDialog, NewTerminalDialog, RenameDialog } from '@/components/terminal-dialogs'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { api } from '@/lib/api'
import { emTexto, guardarDetalhado, guardarPrefs, lerDetalhado, lerPrefs, useCapacidades, useChat } from '@/lib/chat'
import { demandaClipboard } from '@/lib/demanda'
import { cn } from '@/lib/utils'
import { abrirAoLado } from '@/lib/painel'
import { aparencia, ocultar, recarregarTerminais, setProjetoAtual, useProjetos, useTerminais } from '@/lib/projetos'

const LAST_PROJECT = 'studio.terminais.projeto'
// Vazio: a pessoa saiu do tema ("Novo tema"); o projeto abre na caixa em branco.
const LAST_TERMINAL = 'studio.terminais.ultimo:'
const LINHAS = 3

type DialogState = { kind: 'new'; folder: string; demanda: string | null } | { kind: 'project' } | { kind: 'rename' | 'link'; terminal: StudioTerminal } | null
type PainelAberto = { kind: 'alteracoes'; foco: boolean } | { kind: 'ferramentas' | 'regras' | 'arquivos' } | { kind: 'voltar'; alvo: string | null } | { kind: 'aparte'; primeira: string | null } | null

export function Terminais() {
  const [params, setParams] = useSearchParams()
  const { data, error: erroLista } = useTerminais()
  const [erro, setError] = useState<string | null>(null)
  const error = erro ?? erroLista
  const [dialog, setDialog] = useState<DialogState>(null)
  const [painel, setPainel] = useState<PainelAberto>(null)
  const [buscando, setBuscando] = useState(false)
  const [full, setFull] = useState(false)
  // Navegador em tela cheia: esconde a conversa (que segue montada) e recolhe o menu, que volta ao sair.
  const [modo, setModo] = useState<'conversa' | 'navegador'>(() => (params.get('nav') && navegador ? 'navegador' : 'conversa'))
  const sidebar = useSidebar()
  const menuAntes = useRef<boolean | null>(null)
  const nav = useNavEstado()
  useEffect(() => {
    if (modo === 'navegador') {
      menuAntes.current ??= sidebar.open
      sidebar.setOpen(false)
    } else if (menuAntes.current !== null) {
      sidebar.setOpen(menuAntes.current)
      menuAntes.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modo])
  useEffect(() => {
    if (!params.get('nav') || !navegador) return
    setModo('navegador')
    const next = new URLSearchParams(params)
    next.delete('nav')
    setParams(next, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.get('nav')])

  const fail = (e: Error) => setError(e.message)
  const load = recarregarTerminais

  const asked = data?.terminals.find((t) => t.id === params.get('t'))
  // Removido da lista volta sozinho se tiver tema aberto ou se alguém pedir um tema dele.
  const { todos: all, projetos: projects } = useProjetos(asked?.folder)
  const remembered = params.get('p') ?? asked?.folder ?? localStorage.getItem(LAST_PROJECT)
  const project: TerminalProject | undefined = projects.find((p) => p.folder === remembered) ?? projects.find((p) => data?.terminals.some((t) => t.folder === p.folder && t.running)) ?? projects[0]
  const folder = project?.folder
  const doProjeto = useMemo(() => data?.terminals.filter((t) => t.folder === folder) ?? [], [data, folder])
  const abertos = doProjeto.filter((t) => t.running)
  const guardado = folder ? localStorage.getItem(LAST_TERMINAL + folder) : null
  const tema = params.get('t') ? (asked?.folder === folder ? asked : undefined) : guardado === '' ? undefined : (doProjeto.find((t) => t.id === guardado) ?? abertos[0])

  // Aberto no terminal: já está (o pty roda) ou a pessoa acabou de pedir.
  const [pedido, setPedido] = useState<string | null>(null)
  const remoto = useRef(false)
  const noTerminal = !!tema && (tema.terminal || pedido === tema.id)
  const chat = useChat(tema && !noTerminal ? tema.id : null)
  const capacidades = useCapacidades(folder)
  const [prefs, setPrefs] = useState<ChatPrefs>(lerPrefs)
  const minhasPrefs = chat.estado?.prefs ?? prefs
  // Muda para a caixa reler o rascunho (a mensagem devolvida ao voltar a conversa).
  const [releitura, setReleitura] = useState(0)
  const [devolvida, setDevolvida] = useState<ChatFila | null>(null)
  const [detalhado, setDetalhado] = useState(lerDetalhado)
  const [buscandoAqui, setBuscandoAqui] = useState(false)
  const [atalhosAbertos, setAtalhosAbertos] = useState(false)

  // O app do Mac lê isto para não notificar o tema que a pessoa já está olhando.
  const visivel = modo === 'conversa' ? tema?.id : undefined
  useEffect(() => {
    if (!visivel) return
    document.documentElement.dataset.terminal = visivel
    return () => {
      delete document.documentElement.dataset.terminal
    }
  }, [visivel])

  useEffect(() => {
    if (!tema) return
    localStorage.setItem(LAST_PROJECT, tema.folder)
    localStorage.setItem(LAST_TERMINAL + tema.folder, tema.id)
  }, [tema?.id, tema?.folder])
  useEffect(() => {
    setPainel((p) => (p?.kind === 'ferramentas' || p?.kind === 'regras' ? p : null))
    setBuscandoAqui(false)
    setDevolvida(null)
  }, [tema?.id, folder])

  // Vindo da demanda: abre o "Novo tema" já ligado a ela.
  const novo = params.get('novo')
  useEffect(() => {
    if (!novo || !project) return
    setDialog({ kind: 'new', folder: project.folder, demanda: novo })
    setParams({}, { replace: true })
  }, [novo, project?.folder])

  // O menu mostra os projetos e destaca o que está aqui.
  useEffect(() => {
    setProjetoAtual(folder ?? null)
  }, [folder])
  useEffect(() => () => setProjetoAtual(null), [])

  const abrir = (pasta: string, id?: string) => {
    ocultar(pasta, false)
    localStorage.setItem(LAST_PROJECT, pasta)
    setParams(id ? { p: pasta, t: id } : { p: pasta }, { replace: true })
  }
  const semTema = () => {
    if (!folder) return
    localStorage.setItem(LAST_TERMINAL + folder, '')
    setParams({ p: folder }, { replace: true })
  }
  const act = (run: Promise<unknown>) => {
    setError(null)
    return run.then(load).catch(fail)
  }
  const done = () => {
    setDialog(null)
    load()
  }

  const novoTema = () => {
    if (tema) act(api(`/chat/${tema.id}/guardar`, { method: 'POST' }))
    semTema()
  }
  const fecharTema = () => {
    if (!tema) return
    setPedido(null)
    act(api(`/terminais/${tema.id}/encerrar`, { method: 'POST' }))
    semTema()
  }
  // Sem tema aberto, o terminal começa um.
  const abrirNoTerminal = async () => {
    if (!project) return
    if (tema) return setPedido(tema.id)
    const { id } = await api<{ id: string }>('/terminais', { method: 'POST', body: { folder: project.folder } })
    await load()
    setPedido(id)
    abrir(project.folder, id)
  }
  const voltarAoChat = () => {
    if (!tema) return
    setFull(false)
    act(api(`/chat/${tema.id}/assumir`, { method: 'POST' })).then(() => setPedido(null))
  }
  const outroTema = () => {
    if (!tema) return
    act(
      api<{ id: string }>(`/chat/${tema.id}/outro`, { method: 'POST' }).then(async (r) => {
        await load()
        abrir(tema.folder, r.id)
      }),
    )
  }
  const estadoDoTerminal = (s: string) => {
    load()
    if (s === 'exited') setPedido(null)
    if (s === 'open' && remoto.current && tema) {
      remoto.current = false
      setPainel({ kind: 'arquivos' })
      // O Claude leva uns segundos para desenhar a tela e aceitar comandos.
      setTimeout(() => act(api(`/terminais/${tema.id}/remoto`, { method: 'POST', body: { on: true } })), 5000)
    }
  }

  // A ordem não muda enquanto se anda entre eles: os abertos ou, com um só, os últimos do projeto.
  const andar = (n: number) => {
    const lista = (abertos.length > 1 ? abertos : doProjeto.filter((t) => !t.archived).slice(0, 5)).toSorted((a, b) => a.id.localeCompare(b.id))
    if (!folder || !lista.length) return
    const i = lista.findIndex((t) => t.id === tema?.id)
    const proximo = lista[(i < 0 ? (n > 0 ? 0 : lista.length - 1) : i + n + lista.length) % lista.length]
    if (proximo.id !== tema?.id) abrir(folder, proximo.id)
  }
  const alternarPainel = (p: NonNullable<PainelAberto>) => setPainel((atual) => (atual?.kind === p.kind ? null : p))
  const alternarDetalhe = () => {
    guardarDetalhado(!detalhado)
    setDetalhado(!detalhado)
  }
  const mandarParaTras = () => void (tema && act(api(`/chat/${tema.id}/segundo-plano`, { method: 'POST' })))

  const atalhos = useRef({ terminal: () => {}, tecla: (_: KeyboardEvent): (() => void) | null => null })
  atalhos.current.terminal = () => (noTerminal ? voltarAoChat() : void abrirNoTerminal().catch(fail))
  atalhos.current.tecla = (e) => {
    const k = e.key.toLowerCase()
    if (e.metaKey && e.shiftKey) {
      if (k === 'b' && navegador) return () => setModo((m) => (m === 'navegador' ? 'conversa' : 'navegador'))
      if (k === 't') return atalhos.current.terminal
      if (modo === 'navegador') return null
      if (k === ']' || k === '}') return () => andar(1)
      if (k === '[' || k === '{') return () => andar(-1)
      return k === 'd' && tema && !noTerminal ? () => alternarPainel({ kind: 'alteracoes', foco: false }) : null
    }
    if (modo === 'navegador') return null
    if (e.ctrlKey && k === 'tab') return () => andar(e.shiftKey ? -1 : 1)
    if (e.metaKey && !e.ctrlKey && !e.altKey) {
      if (k === 'n') return novoTema
      if (k === '/') return () => setAtalhosAbertos(true)
      if (k === '\\') return () => setPainel(null)
      if (noTerminal || !tema) return null
      if (k === 'f') return () => setBuscandoAqui(true)
      if (k === ';') return () => alternarPainel({ kind: 'aparte', primeira: null })
      return null
    }
    // No terminal, os atalhos com Ctrl são do Claude Code.
    if (!e.ctrlKey || e.metaKey || e.altKey || noTerminal) return null
    if (k === '`' || e.code === 'Backquote') return atalhos.current.terminal
    if (k === 'o') return alternarDetalhe
    return k === 'b' && chat.estado?.trabalhando ? mandarParaTras : null
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const fazer = atalhos.current.tecla(e)
      if (!fazer) return
      e.preventDefault()
      fazer()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const trocarPrefs = (p: ChatPrefs) => {
    setPrefs(p)
    guardarPrefs(p)
    if (tema && chat.estado?.vivo) act(api(`/chat/${tema.id}/prefs`, { method: 'PUT', body: p }))
  }

  const responder = (pergunta: string, r: ChatResposta) => api(`/chat/${tema!.id}/responder`, { method: 'POST', body: { pergunta, ...r } }).catch((e: Error) => {
    fail(e)
    throw e
  })
  const pergunta = chat.estado?.perguntas[0]
  const enviar = async (text: string, images: string[]) => {
    setError(null)
    if (pergunta && tema && text) {
      // Escrever no lugar de escolher: vale como resposta, ou como "não, faça assim".
      if (pergunta.kind === 'question') return responder(pergunta.id, { allow: true, answers: Object.fromEntries(pergunta.questions.map((q) => [q.question, text])) })
      return responder(pergunta.id, { allow: false, text })
    }
    if (tema) return api(`/chat/${tema.id}/mensagens`, { method: 'POST', body: { text, images, prefs: minhasPrefs } })
    const { id } = await api<{ id: string }>('/chat', { method: 'POST', body: { folder: project!.folder, text, images, prefs } })
    await load()
    abrir(project!.folder, id)
  }

  const comando = (c: ComandoNosso, texto?: string) => {
    if (c === 'mcp') setPainel({ kind: 'ferramentas' })
    else if (c === 'permissions') setPainel({ kind: 'regras' })
    else if (c === 'resume') setBuscando(true)
    else if (c === 'clear') novoTema()
    else if (c === 'keybindings') setAtalhosAbertos(true)
    else if (!tema) setError('Comece um tema antes de usar este comando')
    else if (c === 'rewind') setPainel({ kind: 'voltar', alvo: null })
    else if (c === 'memory') setPainel({ kind: 'arquivos' })
    else if (c === 'btw') setPainel({ kind: 'aparte', primeira: texto ?? null })
    else if (c === 'diff') setPainel({ kind: 'alteracoes', foco: false })
    else if (c === 'branch') outroTema()
    else if (c === 'rename') {
      if (texto) act(api(`/terminais/${tema.id}`, { method: 'PATCH', body: { name: texto } }))
      else setDialog({ kind: 'rename', terminal: tema })
    } else if (c === 'copy') void navigator.clipboard.writeText(chat.eventos.findLast((e) => e.type === 'text')?.text ?? '')
    else if (c === 'export')
      act(
        api<ChatEvento[]>(`/chat/${tema.id}/historico`).then((eventos) => {
          const a = document.createElement('a')
          a.href = URL.createObjectURL(new Blob([emTexto(eventos)], { type: 'text/markdown' }))
          a.download = `${tema.title.replace(/[/\\:]/g, '-').slice(0, 80)}.md`
          a.click()
          setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
        }),
      )
    else if (c === 'remote-control') {
      remoto.current = true
      void abrirNoTerminal()
    }
  }
  const parar = () => void (tema && act(api(`/chat/${tema.id}/parar`, { method: 'POST' })))
  const mandarAgora = () => api(`/chat/${tema!.id}/fila/enviar`, { method: 'POST' }).catch(fail)
  const tirarDaFila = (item: string, editar: boolean) =>
    api<ChatFila>(`/chat/${tema!.id}/fila/${item}`, { method: 'DELETE' }).then((f) => editar && setDevolvida(f), fail)
  // Tudo o que está na fila volta para a caixa, na ordem em que foi escrito.
  const puxarFila = async () => {
    const voltaram: ChatFila[] = []
    for (const f of chat.estado?.fila ?? []) await api<ChatFila>(`/chat/${tema!.id}/fila/${f.id}`, { method: 'DELETE' }).then((r) => voltaram.push(r), () => {})
    if (voltaram.length) setDevolvida({ id: voltaram[0].id, text: voltaram.map((f) => f.text).filter(Boolean).join('\n'), images: voltaram.flatMap((f) => f.images) })
  }
  const abrirArquivo = useCallback(
    (texto: string) => {
      const [, caminho, linha] = texto.match(/^(.*?)(?::(\d+)(?:-\d+)?)?$/)!
      api<{ path: string | null }>(`/chat/caminho?${new URLSearchParams({ folder: folder!, q: caminho })}`).then(
        (r) => (r.path ? window.open(`vscode://file${encodeURI(r.path)}${linha ? `:${linha}` : ''}`) : setError(`Não achei ${caminho} neste projeto`)),
        (e: Error) => setError(e.message),
      )
    },
    [folder],
  )
  const minhasMensagens = useMemo(() => [...new Set(chat.eventos.flatMap((e) => (e.type === 'user' && e.text ? [e.text] : [])).reverse())], [chat.eventos])
  const pedirVolta = useCallback((alvo: string) => setPainel({ kind: 'voltar', alvo }), [])

  const outros = useMemo(() => {
    const demais = doProjeto.filter((t) => t.id !== tema?.id && (t.running || !t.archived))
    const vivos = demais.filter((t) => t.running)
    const parados = demais.filter((t) => !t.running).slice(0, Math.max(0, LINHAS - vivos.length))
    return [...parados.reverse(), ...vivos.sort((a, b) => Number(!!a.trabalhando) - Number(!!b.trabalhando))]
  }, [doProjeto, tema?.id])

  const vazia = !tema || (chat.pronto && !chat.eventos.length && !chat.estado?.fila.length)
  const heroi = vazia && !noTerminal && (!doProjeto.length || !!tema)
  const balao = project ? aparencia(project.folder).cor.balao : ''
  const composer = project && (
    <Composer
      key={`${tema?.id ?? project.folder}:${releitura}`}
      chave={tema?.id ?? `novo:${project.folder}`}
      folder={project.folder}
      placeholder={pergunta?.kind === 'question' ? 'Ou escreva outra resposta' : tema && !vazia ? `Continuar em ${tema.title}` : `Novo tema no ${project.name}`}
      capacidades={capacidades}
      prefs={minhasPrefs}
      onPrefs={trocarPrefs}
      contexto={tema && !vazia ? (chat.estado?.contexto ?? null) : null}
      trabalhando={!!chat.estado?.trabalhando && !pergunta}
      perguntando={!!pergunta}
      sugestao={chat.estado?.sugestao ?? null}
      minhas={minhasMensagens}
      id={tema?.id}
      temFila={!!chat.estado?.fila.length}
      devolvida={devolvida}
      onPuxarFila={() => void puxarFila()}
      onAgora={mandarAgora}
      onEnviar={enviar}
      onParar={parar}
      onComando={comando}
      onContexto={() => setPainel({ kind: 'arquivos' })}
    />
  )

  return (
    <div className="flex h-[var(--tela)] min-h-0 flex-col overflow-hidden">
      <Topbar
        crumbs={['Oficina', ...(project ? [project.name] : [])]}
        actions={
          navegador && (
            <Tabs value={modo} onValueChange={(v) => setModo(v as typeof modo)}>
              <TabsList>
                <TabsTrigger value="conversa" title="⌘⇧B alterna">
                  <MessageSquare />
                  <span className="hidden @2xl/topbar:inline">Conversa</span>
                </TabsTrigger>
                <TabsTrigger value="navegador" title="⌘⇧B alterna">
                  <Globe />
                  <span className="hidden @2xl/topbar:inline">Navegador</span>
                  {nav?.agente && modo !== 'navegador' && <span className="size-1.5 rounded-full bg-violet-500" />}
                </TabsTrigger>
              </TabsList>
            </Tabs>
          )
        }
      />
      {modo === 'navegador' && <NavegadorPane onTerminal={() => setModo('conversa')} />}
      {error && <p className="border-b px-4 py-2 text-[13px] text-destructive">{error}</p>}
      {data && !project ? (
        <div className={cn('m-auto flex flex-col items-center gap-3 text-muted-foreground', modo === 'navegador' && 'hidden')}>
          Adicione uma pasta para começar o primeiro tema.
          <Button onClick={() => setDialog({ kind: 'project' })}>
            <Plus />
            Adicionar projeto
          </Button>
        </div>
      ) : (
        project && (
          <div className={cn('@container/oficina relative flex min-h-0 flex-1', modo === 'navegador' && 'hidden')}>
            <div data-full-terminal={(full && noTerminal) || undefined} className={cn('flex min-w-0 flex-1 flex-col', full && noTerminal && 'fixed inset-0 z-40 bg-background')}>
              <header className="flex h-[52px] shrink-0 items-center gap-1 pr-4 pl-6 @max-md/oficina:pr-2 @max-md/oficina:pl-4">
                {tema ? (
                  <h1 className="min-w-0 text-[15px] font-semibold">
                    <button type="button" className="block max-w-full truncate" title={`${tema.title} (clique para renomear)`} onClick={() => setDialog({ kind: 'rename', terminal: tema })}>
                      {tema.title}
                    </button>
                  </h1>
                ) : (
                  <TrocarProjeto projects={projects} current={project} onPick={(f) => abrir(f)} onAdd={() => setDialog({ kind: 'project' })} />
                )}
                <span className="ml-auto" />
                {doProjeto.length > 0 && <MenuDeTemas abertos={abertos} atual={tema?.id} folder={project.folder} buscando={buscando} onBuscando={setBuscando} onAbrir={(id) => abrir(project.folder, id)} />}
                {noTerminal ? (
                  <Button size="sm" variant="ghost" onClick={voltarAoChat}>
                    Voltar ao chat
                  </Button>
                ) : (
                  tema && (
                    <Button size="sm" variant="ghost" className="@max-md/oficina:px-2" aria-label="Novo tema" title="Novo tema (⌘N)" onClick={novoTema}>
                      <SquarePen className="hidden @max-md/oficina:block" />
                      <span className="@max-md/oficina:hidden">Novo tema</span>
                    </Button>
                  )
                )}
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button size="icon-sm" variant="ghost" aria-label="Mais opções">
                      <MoreHorizontal />
                    </Button>
                  </DropdownMenuTrigger>
                  {/* O foco volta à caixa ou ao diálogo, não ao botão dos três pontinhos. */}
                  <DropdownMenuContent align="end" className="w-64" onCloseAutoFocus={(e) => e.preventDefault()}>
                    <DropdownMenuItem onSelect={atalhos.current.terminal}>
                      {noTerminal ? 'Voltar ao chat' : tema ? 'Abrir no terminal' : 'Novo tema no terminal'}
                      <DropdownMenuShortcut>⌘⇧T</DropdownMenuShortcut>
                    </DropdownMenuItem>
                    {tema && (
                      <>
                        <DropdownMenuItem onSelect={() => abrirAoLado(`/terminais?p=${encodeURIComponent(tema.folder)}&t=${tema.id}`)}>Abrir ao lado</DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => setDialog({ kind: 'rename', terminal: tema })}>Renomear</DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => setDialog({ kind: 'link', terminal: tema })}>Ligar a uma demanda</DropdownMenuItem>
                        <DropdownMenuItem onSelect={outroTema}>Começar outro tema daqui</DropdownMenuItem>
                      </>
                    )}
                    {tema && !noTerminal && (
                      <>
                        <DropdownMenuItem onSelect={() => setPainel({ kind: 'aparte', primeira: null })}>
                          Perguntar à parte
                          <DropdownMenuShortcut>⌘;</DropdownMenuShortcut>
                        </DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => setTimeout(() => setBuscandoAqui(true))}>
                          Buscar na conversa
                          <DropdownMenuShortcut>⌘F</DropdownMenuShortcut>
                        </DropdownMenuItem>
                        <DropdownMenuItem onSelect={alternarDetalhe}>
                          {detalhado ? 'Recolher os passos' : 'Mostrar todos os passos'}
                          <DropdownMenuShortcut>⌃O</DropdownMenuShortcut>
                        </DropdownMenuItem>
                      </>
                    )}
                    <DropdownMenuItem onSelect={() => setPainel({ kind: 'ferramentas' })}>Ferramentas conectadas</DropdownMenuItem>
                    {tema && (
                      <>
                        <DropdownMenuItem onSelect={() => setPainel({ kind: 'arquivos' })}>Arquivos e memória</DropdownMenuItem>
                        <DropdownMenuItem onSelect={fecharTema}>Fechar tema</DropdownMenuItem>
                      </>
                    )}
                    <DropdownMenuSeparator />
                    <DropdownMenuSub>
                      <DropdownMenuSubTrigger>Mais</DropdownMenuSubTrigger>
                      <DropdownMenuSubContent>
                        <DropdownMenuItem onSelect={() => setPainel({ kind: 'regras' })}>Permissões</DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => setAtalhosAbertos(true)}>
                          Atalhos
                          <DropdownMenuShortcut>⌘/</DropdownMenuShortcut>
                        </DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => window.open(`vscode://file${encodeURI(project.folder)}`)}>Abrir no VS Code</DropdownMenuItem>
                        {noTerminal && <DropdownMenuItem onSelect={() => setFull(!full)}>{full ? 'Sair da tela cheia' : 'Tela cheia'}</DropdownMenuItem>}
                        {tema?.demanda && (
                          <DropdownMenuItem onSelect={() => act(api<DemandaDetail>(`/demandas/${tema.demanda!.id}`).then((d) => navigator.clipboard.writeText(demandaClipboard(d))))}>Copiar demanda</DropdownMenuItem>
                        )}
                        {tema && (
                          <DropdownMenuItem
                            onSelect={() => {
                              act(api(`/terminais/${tema.id}`, { method: 'PATCH', body: { archived: true } }))
                              semTema()
                            }}
                          >
                            Arquivar tema
                          </DropdownMenuItem>
                        )}
                      </DropdownMenuSubContent>
                    </DropdownMenuSub>
                  </DropdownMenuContent>
                </DropdownMenu>
              </header>
              {noTerminal ? (
                <div className="mx-3.5 mb-3.5 flex min-h-0 flex-1 flex-col overflow-hidden rounded-[14px] bg-black">
                  <TerminalPanel key={tema.id} bare query={`id=${tema.id}`} onState={estadoDoTerminal} />
                </div>
              ) : heroi ? (
                <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-7 overflow-y-auto px-6 pb-16 @max-md/oficina:px-2.5">
                  <CachorroVivo traco className="h-[136px] w-auto" />
                  <h2 className="text-center text-[25px] font-semibold tracking-[-0.02em] text-balance">{tema?.demanda ? tema.demanda.subject : `O que vamos aprontar no ${project.name}?`}</h2>
                  <div className="w-full max-w-[640px]">{composer}</div>
                </div>
              ) : (
                <>
                  {tema ? (
                    chat.erro ? (
                      <p className="m-auto text-muted-foreground">{chat.erro}</p>
                    ) : (
                      <AbrirArquivo value={abrirArquivo}>
                      <Conversa
                        key={tema.id}
                        chat={chat}
                        balao={balao}
                        topo={chat.pronto && <LinhasDeTemas temas={outros} onAbrir={(t) => abrir(t.folder, t.id)} />}
                        onResponder={responder}
                        onRevisar={(foco) => setPainel({ kind: 'alteracoes', foco })}
                        onVoltar={pedirVolta}
                        detalhado={detalhado}
                        buscando={buscandoAqui}
                        onFecharBusca={() => setBuscandoAqui(false)}
                        onAgora={mandarAgora}
                        onTirar={(item, editar) => void tirarDaFila(item, editar)}
                        onSegundoPlano={mandarParaTras}
                      />
                      </AbrirArquivo>
                    )
                  ) : (
                    <div className="mx-auto flex min-h-0 w-full max-w-[748px] flex-1 flex-col justify-end px-[34px] pb-7 @max-md/oficina:px-3">
                      <LinhasDeTemas temas={outros} onAbrir={(t) => abrir(t.folder, t.id)} />
                    </div>
                  )}
                  <div className="mx-auto w-full max-w-[748px] shrink-0 px-[34px] pb-[max(12px,env(safe-area-inset-bottom))] @max-md/oficina:px-2.5">
                    {tema && !!chat.estado?.tarefas.length && <Andamento key={tema.id} id={tema.id} tarefas={chat.estado.tarefas} />}
                    {composer}
                  </div>
                </>
              )}
            </div>
            {painel?.kind === 'alteracoes' && tema && (
              <PainelAlteracoes key={tema.id} id={tema.id} foco={painel.foco} versao={JSON.stringify([chat.estado?.mudancas, !!chat.estado?.trabalhando])} onFechar={() => setPainel(null)} onPronto={load} onMandar={(text) => enviar(text, [])} />
            )}
            {painel?.kind === 'aparte' && tema && <PainelAparte key={tema.id} id={tema.id} primeira={painel.primeira} onFechar={() => setPainel(null)} />}
            {painel?.kind === 'ferramentas' && <PainelFerramentas folder={project.folder} id={tema?.id} onFechar={() => setPainel(null)} />}
            {painel?.kind === 'regras' && <PainelRegras folder={project.folder} onFechar={() => setPainel(null)} />}
            {painel?.kind === 'voltar' && tema && (
              <PainelVoltar
                key={tema.id}
                id={tema.id}
                alvo={painel.alvo}
                onFechar={() => setPainel(null)}
                onVoltou={(text) => {
                  setPainel(null)
                  rascunhos.set(tema.id, text)
                  setReleitura((n) => n + 1)
                }}
              />
            )}
            {painel?.kind === 'arquivos' && tema && <OficinaPanel key={tema.id} terminalId={tema.id} place={{ name: project.name, path: project.path }} onClose={() => setPainel(null)} />}
          </div>
        )
      )}
      {atalhosAbertos && <Atalhos onFechar={() => setAtalhosAbertos(false)} />}
      {dialog?.kind === 'new' && (
        <NewTerminalDialog
          projects={all}
          folder={dialog.folder}
          demandaId={dialog.demanda}
          onClose={() => setDialog(null)}
          onCreated={(id, pasta) => {
            setDialog(null)
            load().then(() => abrir(pasta, id))
          }}
        />
      )}
      {dialog?.kind === 'project' && (
        <AddProjectDialog
          removed={all.filter((p) => !projects.includes(p))}
          onClose={() => setDialog(null)}
          onAdded={(pasta) => {
            setDialog(null)
            load().then(() => abrir(pasta))
          }}
        />
      )}
      {dialog?.kind === 'rename' && <RenameDialog terminal={dialog.terminal} onClose={() => setDialog(null)} onDone={done} />}
      {dialog?.kind === 'link' && <LinkDemandaDialog terminal={dialog.terminal} onClose={() => setDialog(null)} onDone={done} />}
    </div>
  )
}

// O nome do projeto troca de projeto: com o menu recolhido, é o caminho até os outros.
function TrocarProjeto({ projects, current, onPick, onAdd }: { projects: TerminalProject[]; current: TerminalProject; onPick: (folder: string) => void; onAdd: () => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="-ml-1 flex min-w-0 items-center gap-1 rounded-md px-1 outline-none hover:bg-muted">
        <span className="truncate text-[16px] font-semibold tracking-[-0.01em]">{current.name}</span>
        <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        {projects.map((p) => {
          const { cor, Icone } = aparencia(p.folder)
          return (
            <DropdownMenuItem key={p.folder} onSelect={() => onPick(p.folder)}>
              <span className="flex size-4 items-center justify-center">{Icone ? <Icone className={cn('size-3.5', cor.text)} /> : <span className={cn('size-2 rounded-full', cor.dot)} />}</span>
              <span className="flex-1 truncate">{p.name}</span>
              {p.folder === current.folder && <Check className="text-muted-foreground" />}
            </DropdownMenuItem>
          )
        })}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onAdd}>
          <Plus />
          Adicionar projeto
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
