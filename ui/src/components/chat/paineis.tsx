import { useEffect, useRef, useState } from 'react'
import { ArrowUp, ChevronRight, Loader2, X } from 'lucide-react'
import type { ChatAlteracoes, ChatAparte, ChatCommitFeito, ChatEvento, ChatFerramenta, ChatRegra, FileChange } from '@studio/shared'
import { Cachorro, comemorar } from '@/components/cachorro'
import { type Comentario, Diff, MaisMenos } from '@/components/chat/diff'
import { Markdown } from '@/components/markdown'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { api } from '@/lib/api'
import { useAppleIa } from '@/lib/apple-ia'
import { diaDe } from '@/lib/chat'
import { cn } from '@/lib/utils'

export function Painel({ titulo, extra, onFechar, children }: { titulo: string; extra?: React.ReactNode; onFechar: () => void; children: React.ReactNode }) {
  return (
    <aside className="flex min-h-0 w-1/2 max-w-[720px] shrink-0 flex-col border-l @max-3xl/oficina:absolute @max-3xl/oficina:inset-0 @max-3xl/oficina:z-10 @max-3xl/oficina:w-full @max-3xl/oficina:max-w-none @max-3xl/oficina:border-0 @max-3xl/oficina:bg-background">
      <header className="flex h-[52px] shrink-0 items-center gap-3 pr-3 pl-6">
        <h2 className="min-w-0 flex-1 truncate text-[15px] font-semibold">{titulo}</h2>
        {extra}
        <Button size="icon-sm" variant="ghost" aria-label="Fechar" title="Fechar" onClick={onFechar}>
          <X />
        </Button>
      </header>
      {children}
    </aside>
  )
}

const Aviso = ({ children, erro }: { children: React.ReactNode; erro?: boolean }) => <p className={cn('px-6 py-3 text-[14px]', erro ? 'text-destructive' : 'text-muted-foreground')}>{children}</p>

type Arquivo = FileChange & { repo: string }

export function PainelAlteracoes({ id, versao, foco, onFechar, onPronto, onMandar }: { id: string; versao: string; foco: boolean; onFechar: () => void; onPronto: () => void; onMandar: (text: string) => Promise<unknown> }) {
  const [todas, setTodas] = useState(false)
  const [dados, setDados] = useState<ChatAlteracoes | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [aberto, setAberto] = useState<string | null | undefined>(undefined)
  const [mensagem, setMensagem] = useState('')
  const [ocupado, setOcupado] = useState<'push' | 'commit' | null>(null)
  const [feitos, setFeitos] = useState<ChatCommitFeito[] | null>(null)
  const appleIa = useAppleIa()
  const sugerida = useRef(false)
  const caixa = useRef<HTMLTextAreaElement>(null)
  const [comentarios, setComentarios] = useState<(Comentario & { arquivo: string })[]>([])
  // Lido no mesmo instante em que o último comentário é guardado (⌘Enter).
  const atuais = useRef(comentarios)
  const guardar = (cs: typeof comentarios) => setComentarios((atuais.current = cs))
  const comentar = (arquivo: string, c: Comentario) => guardar([...atuais.current.filter((x) => x.arquivo !== arquivo || x.linha !== c.linha), ...(c.texto ? [{ ...c, arquivo }] : [])])
  const mandar = () => {
    if (!atuais.current.length) return
    const texto = atuais.current.map((c) => `- \`${c.arquivo}:${c.n}\`${c.trecho ? ` (\`${c.trecho.replace(/`/g, "'").slice(0, 120)}\`)` : ''}: ${c.texto}`).join('\n')
    onMandar(`Sobre as alterações:\n${texto}`).then(
      () => guardar([]),
      (e: Error) => setErro(e.message),
    )
  }

  useEffect(() => {
    let velho = false
    api<ChatAlteracoes>(`/chat/${id}/alteracoes${todas ? '?todas=1' : ''}`).then(
      (d) => {
        if (velho) return
        setDados(d)
        setErro(null)
      },
      (e: Error) => !velho && setErro(e.message),
    )
    return () => {
      velho = true
    }
  }, [id, todas, versao])

  const repos = dados?.repos ?? []
  const arquivos: Arquivo[] = repos.flatMap((r) => r.files.map((f) => ({ ...f, repo: r.name })))
  const chave = (a: Arquivo) => `${a.repo}/${a.path}`
  const visivel = aberto === undefined ? arquivos[0] && chave(arquivos[0]) : aberto

  // A sugestão vem uma vez, e só se a pessoa ainda não escreveu nada.
  useEffect(() => {
    if (!appleIa || sugerida.current || !arquivos.length) return
    sugerida.current = true
    const r = repos[0]
    api<{ mensagem: string }>(`/terminais/${id}/alteracoes/commit`, { method: 'POST', body: { repo: r.name, arquivos: r.files.map((f) => f.path) } }).then(
      (s) => setMensagem((m) => m || s.mensagem),
      () => {},
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appleIa, arquivos.length])
  useEffect(() => {
    if (foco) caixa.current?.focus()
  }, [foco, !!arquivos.length])

  const commit = (push: boolean) => {
    setOcupado(push ? 'push' : 'commit')
    setErro(null)
    api<ChatCommitFeito[]>(`/chat/${id}/commit`, { method: 'POST', body: { mensagem, push, arquivos: arquivos.map((a) => ({ repo: a.repo, path: a.path })) } })
      .then((f) => {
        const falha = f.find((x) => x.error)
        if (falha) setErro(`${falha.repo}: ${falha.sha ? 'o commit foi feito, mas não deu para enviar. ' : ''}${falha.error}`)
        setFeitos(f.filter((x) => x.sha))
        if (!falha) comemorar()
        setMensagem('')
        setTodas(false)
        onPronto()
        return api<ChatAlteracoes>(`/chat/${id}/alteracoes`).then(setDados)
      })
      .catch((e: Error) => setErro(e.message))
      .finally(() => setOcupado(null))
  }

  return (
    <Painel titulo="Alterações" onFechar={onFechar} extra={arquivos.length > 0 && <MaisMenos mais={arquivos.reduce((n, a) => n + a.additions, 0)} menos={arquivos.reduce((n, a) => n + a.deletions, 0)} />}>
      <div className="min-h-0 flex-1 overflow-y-auto px-6">
        {!dados && !erro && <Aviso>Montando o diff…</Aviso>}
        {feitos?.map((f) => (
          <p key={f.repo} className="py-2 text-[14px]">
            Commit <span className="font-mono text-[13px]">{f.sha}</span> no {f.repo}
            {f.enviado && ', enviado'}.
          </p>
        ))}
        {dados && !arquivos.length && !feitos && <p className="py-2 text-[14px] text-muted-foreground">Nada para revisar neste tema.</p>}
        {repos.map((r) => (
          <section key={r.name}>
            {(repos.length > 1 || todas) && (
              <p className="pt-3 pb-1 text-[13px] text-muted-foreground">
                {r.name}
                {r.branch && `, ${r.branch}`}
              </p>
            )}
            {r.files.map((f) => {
              const k = `${r.name}/${f.path}`
              return (
                <div key={k} className="border-b border-line">
                  <button type="button" aria-expanded={visivel === k} onClick={() => setAberto(visivel === k ? null : k)} className="flex h-[46px] w-full items-center gap-3 text-left">
                    <span className="min-w-0 flex-1 truncate font-mono text-[13px]" title={f.path}>
                      {f.path}
                    </span>
                    {f.status !== 'M' && <span className="text-[12.5px] text-muted-foreground">{f.status === 'A' ? 'novo' : 'removido'}</span>}
                    <MaisMenos mais={f.additions} menos={f.deletions} />
                    <ChevronRight className={cn('size-4 text-muted-foreground transition-transform', visivel === k && 'rotate-90')} />
                  </button>
                  {visivel === k && <Diff patch={f.patch} className="mb-3" comentarios={comentarios.filter((c) => c.arquivo === k)} onComentar={(c) => comentar(k, c)} onMandar={mandar} />}
                </div>
              )
            })}
          </section>
        ))}
        {!!dados?.outros && (
          <button type="button" onClick={() => setTodas(true)} className="py-3 text-left text-[13.5px] text-muted-foreground hover:text-foreground">
            Incluir {dados.outros === 1 ? 'mais 1 arquivo mudado' : `mais ${dados.outros} arquivos mudados`} no projeto, fora deste tema
          </button>
        )}
      </div>
      {erro && <Aviso erro>{erro}</Aviso>}
      {comentarios.length > 0 ? (
        <div className="flex shrink-0 gap-1 px-6 pt-3 pb-5">
          <Button size="sm" title="⌘Enter" onClick={mandar}>
            Mandar {comentarios.length === 1 ? '1 comentário' : `${comentarios.length} comentários`}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => guardar([])}>
            Descartar
          </Button>
        </div>
      ) : arquivos.length > 0 && (
        <div className="flex shrink-0 flex-col gap-2.5 px-6 pt-3 pb-5">
          <Textarea
            ref={caixa}
            rows={1}
            value={mensagem}
            aria-label="Mensagem do commit"
            placeholder="O que mudou?"
            onChange={(e) => setMensagem(e.target.value)}
            className="min-h-0 resize-none rounded-none border-0 bg-transparent p-0 text-[15px] shadow-none focus-visible:ring-0 dark:bg-transparent"
          />
          <div className="flex gap-1">
            <Button size="sm" disabled={!mensagem.trim() || !!ocupado} onClick={() => commit(true)}>
              {ocupado === 'push' && <Loader2 className="animate-spin" />}
              Commit e push
            </Button>
            <Button size="sm" variant="ghost" disabled={!mensagem.trim() || !!ocupado} onClick={() => commit(false)}>
              {ocupado === 'commit' && <Loader2 className="animate-spin" />}
              Só commit
            </Button>
          </div>
        </div>
      )}
    </Painel>
  )
}

const CONHECIDAS: Record<string, [string, string]> = {
  david: ['david', 'demandas, e-mail, memória, quadro, navegador'],
  'figma-bridge': ['Figma', 'arquivo aberto no computador'],
  'claude-in-chrome': ['Chrome', 'seu navegador'],
}
const nomeDaFerramenta = (f: ChatFerramenta): [string, string] => {
  if (CONHECIDAS[f.name]) return CONHECIDAS[f.name]
  const conta = f.name.startsWith('claude.ai ')
  const nome = f.name.replace(/^claude\.ai /, '').replace(/^plugin:[^:]+:/, '')
  return [nome[0].toUpperCase() + nome.slice(1), conta ? 'sua conta Claude' : f.ferramentas ? `${f.ferramentas} ferramentas` : '']
}

export function PainelFerramentas({ folder, id, onFechar }: { folder: string; id?: string; onFechar: () => void }) {
  const [lista, setLista] = useState<ChatFerramenta[] | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [entrando, setEntrando] = useState<string | null>(null)
  const carregar = () =>
    api<ChatFerramenta[]>(`/chat/ferramentas?${new URLSearchParams({ folder, ...(id && { id }) })}`).then(setLista, (e: Error) => setErro(e.message))
  const conectando = !lista || lista.some((f) => f.status === 'pending')
  useEffect(() => {
    void carregar()
    const t = setInterval(carregar, conectando ? 1500 : 15_000)
    return () => clearInterval(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folder, id, conectando])
  const conectar = (name: string) => {
    setEntrando(name)
    setErro(null)
    api('/chat/ferramentas/conectar', { method: 'POST', body: { folder, id, name } })
      .then(carregar)
      .catch((e: Error) => setErro(e.message))
      .finally(() => setEntrando(null))
  }
  const ordem = [...(lista ?? [])].sort((a, b) => Number(b.status === 'connected') - Number(a.status === 'connected') || Number(b.name in CONHECIDAS) - Number(a.name in CONHECIDAS))
  return (
    <Painel titulo="Ferramentas conectadas" onFechar={onFechar}>
      <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-5">
        {!lista && !erro && <p className="py-2 text-[14px] text-muted-foreground">Farejando as ferramentas…</p>}
        {ordem.map((f) => {
          const [nome, dica] = nomeDaFerramenta(f)
          const ligada = f.status === 'connected'
          const pode = f.status === 'needs-auth' || f.status === 'failed'
          return (
            <div key={f.name} className="flex h-[46px] items-center gap-2.5 border-b border-line text-[14.5px]">
              <span className={cn('shrink-0 font-medium', !ligada && 'text-muted-foreground')}>{nome}</span>
              <span className="min-w-0 truncate text-[13.5px] text-muted-foreground" title={f.error}>
                {f.status === 'needs-auth' ? 'precisa entrar' : f.status === 'failed' ? (f.error ?? 'não conectou') : dica}
              </span>
              <span className="ml-auto shrink-0 text-[13.5px] text-muted-foreground">
                {pode ? (
                  <Button size="sm" variant="ghost" className="text-foreground" disabled={!!entrando} onClick={() => conectar(f.name)}>
                    {entrando === f.name ? 'Esperando você…' : f.status === 'failed' ? 'Tentar de novo' : 'Entrar'}
                  </Button>
                ) : ligada ? (
                  'ligado'
                ) : f.status === 'pending' ? (
                  'conectando'
                ) : (
                  'desligado'
                )}
              </span>
            </div>
          )
        })}
        {erro && <p className="py-3 text-[13.5px] text-destructive">{erro}</p>}
      </div>
    </Painel>
  )
}

const ONDE = { local: 'neste projeto, só você', projeto: 'neste projeto, no repositório', global: 'em todos os projetos' }
const TIPO = { allow: 'Faz sem perguntar', ask: 'Sempre pergunta', deny: 'Nunca faz' }

export function PainelRegras({ folder, onFechar }: { folder: string; onFechar: () => void }) {
  const [regras, setRegras] = useState<ChatRegra[] | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const falhou = (e: Error) => setErro(e.message)
  useEffect(() => {
    api<ChatRegra[]>(`/chat/regras?folder=${encodeURIComponent(folder)}`).then(setRegras, falhou)
  }, [folder])
  return (
    <Painel titulo="Permissões" onFechar={onFechar}>
      <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-5">
        {erro && <p className="py-3 text-[13.5px] text-destructive">{erro}</p>}
        {regras?.length === 0 && <p className="py-2 text-[14px] text-muted-foreground">Nenhuma regra ainda. Elas aparecem aqui quando você responde “Sempre neste projeto”.</p>}
        {(['allow', 'ask', 'deny'] as const).map((tipo) => {
          const desta = regras?.filter((r) => r.tipo === tipo) ?? []
          return (
            desta.length > 0 && (
              <section key={tipo} className="pb-4">
                <h3 className="py-2 text-[13px] text-muted-foreground">{TIPO[tipo]}</h3>
                {desta.map((r) => (
                  <div key={r.arquivo + r.regra} className="flex min-h-[42px] items-center gap-3 border-b border-line py-1.5">
                    <span className="min-w-0 flex-1 truncate font-mono text-[13px]" title={r.regra}>
                      {r.regra}
                    </span>
                    <span className="shrink-0 text-[12.5px] text-muted-foreground">{ONDE[r.arquivo]}</span>
                    <Button size="sm" variant="ghost" onClick={() => api<ChatRegra[]>('/chat/regras/tirar', { method: 'POST', body: { folder, ...r } }).then(setRegras, falhou)}>
                      Tirar
                    </Button>
                  </div>
                ))}
              </section>
            )
          )
        })}
      </div>
    </Painel>
  )
}

export function PainelVoltar({ id, alvo, onFechar, onVoltou }: { id: string; alvo: string | null; onFechar: () => void; onVoltou: (text: string) => void }) {
  const [eventos, setEventos] = useState<ChatEvento[] | null>(null)
  const [escolhida, setEscolhida] = useState(alvo)
  const [ocupado, setOcupado] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  useEffect(() => setEscolhida(alvo), [alvo])
  useEffect(() => {
    api<ChatEvento[]>(`/chat/${id}/historico`).then(setEventos, (e: Error) => setErro(e.message))
  }, [id])
  const minhas = (eventos ?? []).flatMap((e) => (e.type === 'user' && !/^[/!]/.test(e.text) ? [e] : [])).reverse()
  const voltar = (arquivos: boolean) => {
    setOcupado(true)
    setErro(null)
    api<{ text: string }>(`/chat/${id}/voltar`, { method: 'POST', body: { mensagem: escolhida, arquivos } })
      .then((r) => onVoltou(r.text))
      .catch((e: Error) => setErro(e.message))
      .finally(() => setOcupado(false))
  }
  return (
    <Painel titulo="Voltar para antes de…" onFechar={onFechar}>
      <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-5">
        {minhas.map((m) => (
          <div key={m.id} className="border-b border-line">
            <button type="button" aria-expanded={escolhida === m.id} onClick={() => setEscolhida(escolhida === m.id ? null : m.id)} className="flex min-h-[46px] w-full items-center gap-3 py-2 text-left">
              <span className={cn('min-w-0 flex-1 text-[14.5px]', escolhida === m.id ? 'line-clamp-6' : 'truncate')}>{m.text || 'Imagem'}</span>
              <span className="shrink-0 text-[12.5px] text-faint">{diaDe(m.at, true)}</span>
            </button>
            {escolhida === m.id && (
              <div className="flex gap-1 pb-3">
                <Button size="sm" disabled={ocupado} onClick={() => voltar(true)}>
                  Conversa e arquivos
                </Button>
                <Button size="sm" variant="ghost" disabled={ocupado} onClick={() => voltar(false)}>
                  Só a conversa
                </Button>
              </div>
            )}
          </div>
        ))}
        {erro && <p className="py-3 text-[13.5px] text-destructive">{erro}</p>}
      </div>
    </Painel>
  )
}

const apartes = new Map<string, ChatAparte[]>()

// Pergunta à parte (/btw): enxerga a conversa, mas não entra nela nem para o que ele está fazendo.
export function PainelAparte({ id, primeira, onFechar }: { id: string; primeira: string | null; onFechar: () => void }) {
  const [feitas, setFeitas] = useState<ChatAparte[]>(() => apartes.get(id) ?? [])
  const [esperando, setEsperando] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [erro, setErro] = useState<string | null>(null)
  const fim = useRef<HTMLDivElement>(null)
  const mandada = useRef<string | null>(null)
  const perguntar = (pergunta: string) => {
    if (!pergunta.trim() || esperando) return
    setEsperando(pergunta)
    setText('')
    setErro(null)
    api<ChatAparte>(`/chat/${id}/aparte`, { method: 'POST', body: { pergunta, antes: apartes.get(id) ?? [] } })
      .then((r) => {
        const todas = [...(apartes.get(id) ?? []), r]
        apartes.set(id, todas)
        setFeitas(todas)
      })
      .catch((e: Error) => {
        setErro(e.message)
        setText(pergunta)
      })
      .finally(() => setEsperando(null))
  }
  useEffect(() => {
    if (!primeira || mandada.current === primeira) return
    mandada.current = primeira
    perguntar(primeira)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [primeira])
  useEffect(() => {
    void fim.current?.scrollIntoView({ block: 'end' })
  }, [feitas, esperando])
  const minha = (t: string) => <p className="max-w-[85%] self-end rounded-[20px] rounded-br-[6px] bg-muted px-4 py-2 text-[15px] leading-6 whitespace-pre-wrap">{t}</p>
  return (
    <Painel titulo="Pergunta à parte" onFechar={onFechar}>
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-6 py-3">
        {!feitas.length && !esperando && <p className="text-[14px] text-muted-foreground">Ele responde com base na conversa, sem parar o que está fazendo.</p>}
        {feitas.map((a, i) => (
          <div key={i} className="flex flex-col gap-4">
            {minha(a.pergunta)}
            <Markdown text={a.resposta} codigoFechado className="text-[15px] text-body" />
          </div>
        ))}
        {esperando && (
          <>
            {minha(esperando)}
            <span className="flex items-center gap-2.5 text-[14px]">
              <Cachorro gesto="farejar" className="size-[26px] border border-line" />
              <span className="brilho font-medium">Farejando</span>
            </span>
          </>
        )}
        {erro && <p className="text-[13.5px] text-destructive">{erro}</p>}
        <div ref={fim} />
      </div>
      <form
        className="mx-6 mb-5 flex shrink-0 items-center gap-1 rounded-[24px] border border-line-strong p-1.5 pl-4"
        onSubmit={(e) => {
          e.preventDefault()
          perguntar(text)
        }}
      >
        <input autoFocus value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && onFechar()} placeholder="Perguntar à parte" aria-label="Perguntar à parte" className="min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-faint pointer-coarse:text-base" />
        <Button size="icon-sm" className="size-[34px]" variant={text.trim() ? 'default' : 'secondary'} disabled={!text.trim() || !!esperando} aria-label="Perguntar">
          <ArrowUp />
        </Button>
      </form>
    </Painel>
  )
}
