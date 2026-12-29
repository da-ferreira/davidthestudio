import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import type { AgentKind, AgentStatus, AppleIaStatus, Connections, EmailStatus, GithubKanbans, OpenProjectStatus } from '@studio/shared'
import { Checkbox } from '@/components/ui/checkbox'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Topbar } from '@/components/topbar'
import { ApiError, api } from '@/lib/api'

const NAME: Record<AgentKind, string> = { claude: 'Claude Code', codex: 'Codex' }
const METHOD = { subscription: 'assinatura', apikey: 'chave de API' }

function useAct(load: () => Promise<unknown>) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    try {
      await fn()
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Falhou')
    }
    await load()
    setBusy(false)
  }
  return { busy, error, act }
}

function Section({ title, badge, action, children }: { title: string; badge: ReactNode; action?: ReactNode; children?: ReactNode }) {
  return (
    <section className="flex max-w-[720px] flex-col gap-4 rounded-[14px] border border-line px-5 py-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span className="font-medium">{title}</span>
        {badge}
        {action && <div className="ml-auto">{action}</div>}
      </div>
      {children}
    </section>
  )
}

const Connected = ({ text }: { text: string }) => (
  <Badge className="max-w-full bg-success-soft text-success">
    <span className="truncate">{text}</span>
  </Badge>
)
const Disconnected = () => <Badge className="bg-muted text-subtle">Não conectado</Badge>
const ErrorText = ({ text }: { text: string | null }) => text && <span className="text-[13px] text-destructive">{text}</span>

function SecretForm({ hint, placeholder, button, busy, onSave }: { hint: string; placeholder: string; button: string; busy: boolean; onSave: (v: string) => Promise<unknown> }) {
  const [value, setValue] = useState('')
  const submit = (e: FormEvent) => {
    e.preventDefault()
    onSave(value).then(() => setValue(''))
  }
  return (
    <form onSubmit={submit} className="flex flex-col gap-2">
      <span className="text-[13px] text-muted-foreground">{hint}</span>
      <div className="flex gap-2">
        <Input type="password" autoComplete="off" placeholder={placeholder} value={value} onChange={(e) => setValue(e.target.value)} className="font-mono" />
        <Button type="submit" size="sm" variant="outline" className="h-9" disabled={busy || !value.trim()}>
          {button}
        </Button>
      </div>
    </form>
  )
}

function AgentCard({ agent, status, load }: { agent: AgentKind; status: AgentStatus; load: () => Promise<unknown> }) {
  const { busy, error, act } = useAct(load)
  const [code, setCode] = useState('')
  const base = `/me/agents/${agent}`
  const login = status.login
  const machineLogout = status.machine && status.method === 'subscription'

  const sendCode = (e: FormEvent) => {
    e.preventDefault()
    act(() => api(`${base}/code`, { method: 'POST', body: { code } }).then(() => setCode('')))
  }

  return (
    <Section
      title={NAME[agent]}
      badge={status.connected ? <Connected text={`Conectado · ${[status.method && METHOD[status.method], status.account].filter(Boolean).join(' · ')}`} /> : <Disconnected />}
      action={
        status.connected && (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => act(() => api(`${base}/logout`, { method: 'POST' }))}>
            Sair
          </Button>
        )
      }
    >
      {machineLogout && <span className="text-[13px] text-muted-foreground">Você usa o login do {NAME[agent]} desta máquina; sair desconecta ele aqui também.</span>}
      {!status.connected && (
        <>
          {login ? (
            <div className="flex flex-col gap-3">
              <span className="text-[13px] text-muted-foreground">
                1.{' '}
                <a href={login.url} target="_blank" rel="noreferrer" className="text-foreground underline">
                  Abra o login
                </a>{' '}
                e entre na sua conta{agent === 'codex' ? '.' : ' do Claude.'}
              </span>
              {agent === 'codex' ? (
                <span className="text-[13px] text-muted-foreground">
                  2. Digite este código lá: <span className="font-mono text-[15px] text-foreground">{login.code}</span>. Esta tela atualiza sozinha.
                </span>
              ) : (
                <form onSubmit={sendCode} className="flex flex-col gap-2">
                  <span className="text-[13px] text-muted-foreground">2. Cole aqui o código que aparece no final.</span>
                  <div className="flex gap-2">
                    <Input autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} className="font-mono" />
                    <Button type="submit" size="sm" className="h-9" disabled={busy || !code.trim()}>
                      Conectar
                    </Button>
                  </div>
                </form>
              )}
              <Button size="sm" variant="ghost" className="self-start text-muted-foreground" disabled={busy} onClick={() => act(() => api(`${base}/login/cancel`, { method: 'POST' }))}>
                Cancelar login
              </Button>
            </div>
          ) : (
            <div className="flex items-center gap-3">
              <Button size="sm" disabled={busy} onClick={() => act(() => api(`${base}/login`, { method: 'POST' }))}>
                Entrar com {agent === 'codex' ? 'ChatGPT' : 'Claude'}
              </Button>
              <span className="text-[13px] text-muted-foreground">Usa a sua assinatura.</span>
            </div>
          )}
          <div className="border-t border-line pt-4">
            <SecretForm
              hint={agent === 'codex' ? 'Ou use uma chave de API da OpenAI.' : 'Ou use uma chave de API da Anthropic.'}
              placeholder={agent === 'codex' ? 'sk-…' : 'sk-ant-…'}
              button="Salvar chave"
              busy={busy}
              onSave={(key) => act(() => api(`${base}/api-key`, { method: 'POST', body: { key } }))}
            />
          </div>
        </>
      )}
      <ErrorText text={error} />
    </Section>
  )
}

function GithubCard({ status, load }: { status: Connections['github']; load: () => Promise<unknown> }) {
  const { busy, error, act } = useAct(load)
  return (
    <Section
      title="GitHub"
      badge={status.connected ? <Connected text={status.account ? `Conectado · ${status.account}` : 'Conectado · login desta máquina'} /> : <Disconnected />}
      action={
        status.account && (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => act(() => api('/me/github', { method: 'DELETE' }))}>
            Remover token
          </Button>
        )
      }
    >
      <span className="text-[13px] text-muted-foreground">Clonar repositórios, subir branches e abrir PRs usam a sua conta.</span>
      {!status.account && (
        <SecretForm
          hint={
            status.machine
              ? 'Para usar outra conta em vez da desta máquina, cole um token com os escopos repo, project e notifications (kanbans e notificações).'
              : 'Cole um token pessoal com os escopos repo, project e notifications (kanbans e notificações).'
          }
          placeholder="ghp_… ou github_pat_…"
          button="Salvar token"
          busy={busy}
          onSave={(token) => act(() => api('/me/github', { method: 'PUT', body: { token } }))}
        />
      )}
      <ErrorText text={error} />
    </Section>
  )
}

function OpenProjectCard() {
  const [status, setStatus] = useState<OpenProjectStatus | null>(null)
  const [url, setUrl] = useState('')
  const [token, setToken] = useState('')
  const load = () => api<OpenProjectStatus>('/me/openproject').then(setStatus)
  const { busy, error, act } = useAct(load)
  useEffect(() => {
    load()
  }, [])

  const submit = (e: FormEvent) => {
    e.preventDefault()
    act(() => api('/me/openproject', { method: 'PUT', body: { url, token } }).then(() => setToken('')))
  }

  if (!status) return null
  return (
    <Section
      title="OpenProject"
      badge={status.connected ? <Connected text={`Conectado · ${status.account}`} /> : <Disconnected />}
      action={
        status.connected && (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => act(() => api('/me/openproject', { method: 'DELETE' }))}>
            Desconectar
          </Button>
        )
      }
    >
      <span className="text-[13px] text-muted-foreground">
        {status.connected ? (
          <>
            As suas demandas e notificações vêm de <span className="font-mono text-foreground">{status.url}</span>.
          </>
        ) : (
          'Traz as suas demandas e notificações para o studio.'
        )}
      </span>
      {!status.connected && (
        <form onSubmit={submit} className="flex flex-col gap-2">
          <span className="text-[13px] text-muted-foreground">
            Endereço do OpenProject e um token de API (no OpenProject: Minha conta → Tokens de acesso → API).
          </span>
          <Input type="url" name="openproject-url" autoComplete="off" placeholder="http://servidor:8080" value={url} onChange={(e) => setUrl(e.target.value)} className="font-mono" />
          <div className="flex gap-2">
            <Input type="password" autoComplete="new-password" placeholder="Token de API" value={token} onChange={(e) => setToken(e.target.value)} className="font-mono" />
            <Button type="submit" size="sm" variant="outline" className="h-9" disabled={busy || !url.trim() || !token.trim()}>
              Conectar
            </Button>
          </div>
          {url.startsWith('http://') && (
            <span className="text-[13px] text-warning">Endereço sem https: o token e o conteúdo passam sem criptografia pela rede.</span>
          )}
        </form>
      )}
      <ErrorText text={error} />
    </Section>
  )
}

function EmailCard() {
  const [status, setStatus] = useState<EmailStatus | null>(null)
  const [adding, setAdding] = useState(false)
  const [address, setAddress] = useState('')
  const [password, setPassword] = useState('')
  const [advanced, setAdvanced] = useState(false)
  const [imap, setImap] = useState({ host: '', port: '993' })
  const [smtp, setSmtp] = useState({ host: '', port: '465' })
  const [notice, setNotice] = useState<string | null>(null)
  const load = () =>
    api<EmailStatus>('/me/email').then((s) => {
      setStatus(s)
      const login = s.microsoft.login
      if (login && !login.waiting) setNotice(login.error ?? login.warning)
    })
  const { busy, error, act } = useAct(load)
  useEffect(() => {
    load()
  }, [])
  const waiting = !!status?.microsoft.login?.waiting
  // Enquanto o login da Microsoft acontece no navegador, confere de tempos em tempos se voltou.
  useEffect(() => {
    if (!waiting) return
    const t = setInterval(load, 2000)
    return () => clearInterval(t)
  }, [waiting])

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const server = (s: { host: string; port: string }) => (advanced && s.host.trim() ? { host: s.host.trim(), port: Number(s.port) } : undefined)
    act(() =>
      api('/me/email', { method: 'PUT', body: { address, password, imap: server(imap), smtp: server(smtp) } }).then(() => {
        setPassword('')
        setAddress('')
        setAdding(false)
      }),
    )
  }
  const microsoft = () => {
    setNotice(null)
    act(() => api<{ url: string }>('/me/email/microsoft', { method: 'POST' }).then(({ url }) => window.open(url, '_blank')))
  }

  if (!status) return null
  const { accounts } = status
  const showForm = adding || !accounts.length
  return (
    <Section
      title="E-mail"
      badge={accounts.length ? <Connected text={accounts.length === 1 ? 'Conectado' : `${accounts.length} contas`} /> : <Disconnected />}
      action={
        <div className="flex gap-2">
          {status.microsoft.available && (
            <Button size="sm" variant="outline" disabled={busy || waiting} onClick={microsoft}>
              Entrar com Microsoft
            </Button>
          )}
          {accounts.length > 0 && !adding && (
            <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
              Adicionar e-mail
            </Button>
          )}
        </div>
      }
    >
      {accounts.map((a) => (
        <div key={a.id} className="flex items-center gap-3 text-[13px]">
          <div className="flex min-w-0 flex-col">
            <span className="font-medium">{a.address}</span>
            <span className="text-muted-foreground">
              {a.login === 'microsoft' ? 'Conta Microsoft · ' : ''}
              <span className="font-mono">{a.imap.host}</span> e <span className="font-mono">{a.smtp.host}</span>
            </span>
          </div>
          <Button size="sm" variant="outline" className="ml-auto" disabled={busy} onClick={() => act(() => api(`/me/email/${a.id}`, { method: 'DELETE' }))}>
            Desconectar
          </Button>
        </div>
      ))}
      {waiting && (
        <div className="flex items-center gap-3 text-[13px] text-muted-foreground">
          Termine o login da Microsoft no navegador…
          <button type="button" className="underline underline-offset-2 hover:text-foreground" onClick={() => act(() => api('/me/email/microsoft', { method: 'DELETE' }))}>
            Cancelar
          </button>
        </div>
      )}
      {showForm && (
        <>
          <span className="text-[13px] text-muted-foreground">
            Qualquer e-mail com IMAP e SMTP (Locaweb, Gmail…). Os servidores são descobertos pelo domínio.
            {status.microsoft.available && ' Para Outlook do Microsoft 365, use "Entrar com Microsoft".'}
          </span>
          <form onSubmit={submit} className="flex flex-col gap-2">
            <Input type="email" name="email" autoComplete="off" placeholder="voce@empresa.com.br" value={address} onChange={(e) => setAddress(e.target.value)} />
            <div className="flex gap-2">
              <Input type="password" autoComplete="new-password" placeholder="Senha (no Gmail, uma senha de app)" value={password} onChange={(e) => setPassword(e.target.value)} />
              <Button type="submit" size="sm" variant="outline" className="h-9" disabled={busy || !address.trim() || !password}>
                {busy ? 'Testando…' : 'Conectar'}
              </Button>
              {adding && (
                <Button type="button" size="sm" variant="ghost" className="h-9" onClick={() => setAdding(false)}>
                  Cancelar
                </Button>
              )}
            </div>
            <button type="button" className="self-start text-[13px] text-muted-foreground underline underline-offset-2 hover:text-foreground" onClick={() => setAdvanced(!advanced)}>
              {advanced ? 'Descobrir servidores sozinho' : 'Informar servidores'}
            </button>
            {advanced &&
              ([
                ['IMAP (leitura)', imap, setImap],
                ['SMTP (envio)', smtp, setSmtp],
              ] as const).map(([label, v, set]) => (
                <div key={label} className="flex items-center gap-2">
                  <span className="w-28 shrink-0 text-[13px] text-muted-foreground">{label}</span>
                  <Input placeholder="servidor" value={v.host} onChange={(e) => set({ ...v, host: e.target.value })} className="font-mono" />
                  <Input placeholder="porta" value={v.port} onChange={(e) => set({ ...v, port: e.target.value })} className="w-24 font-mono" />
                </div>
              ))}
          </form>
        </>
      )}
      <ErrorText text={error ?? notice} />
    </Section>
  )
}

function GithubKanbansCard() {
  const [data, setData] = useState<GithubKanbans | null>(null)
  const [chosen, setChosen] = useState<Set<string>>(new Set())
  const [loadError, setLoadError] = useState<string | null>(null)
  const show = (d: GithubKanbans) => {
    setData(d)
    setChosen(new Set(d.orgs.flatMap((o) => o.kanbans.filter((k) => k.selected).map((k) => k.id))))
  }
  const load = () =>
    api<GithubKanbans>('/me/github/kanbans')
      .then(show)
      .catch((e) => setLoadError(e instanceof ApiError ? e.message : 'Não deu para ler os kanbans do GitHub'))
  const { busy, error, act } = useAct(load)
  useEffect(() => {
    load()
  }, [])

  const saved = new Set(data?.orgs.flatMap((o) => o.kanbans.filter((k) => k.selected).map((k) => k.id)))
  const dirty = saved.size !== chosen.size || [...chosen].some((id) => !saved.has(id))
  const toggle = (id: string, on: boolean) =>
    setChosen((s) => {
      const n = new Set(s)
      if (on) n.add(id)
      else n.delete(id)
      return n
    })

  return (
    <Section
      title="Kanbans do GitHub"
      badge={saved.size ? <Connected text={`${saved.size} ${saved.size > 1 ? 'escolhidos' : 'escolhido'}`} /> : <Badge className="bg-muted text-subtle">Nenhum escolhido</Badge>}
      action={
        data && (
          <Button size="sm" disabled={busy || !dirty} onClick={() => act(() => api<GithubKanbans>('/me/github/kanbans', { method: 'PUT', body: { ids: [...chosen] } }).then(show))}>
            Salvar
          </Button>
        )
      }
    >
      <span className="text-[13px] text-muted-foreground">As issues dos kanbans (Projects) marcados aparecem em Demandas, e as notificações delas chegam no sino.</span>
      {!data && !loadError && <span className="text-[13px] text-muted-foreground">Lendo as organizações…</span>}
      {data && !data.orgs.length && <span className="text-[13px] text-muted-foreground">Nenhum kanban nas organizações da sua conta.</span>}
      {data?.orgs.map((o) => (
        <div key={o.login} className="flex flex-col gap-2">
          <span className="font-mono text-[13px] text-muted-foreground">{o.login}</span>
          {o.kanbans.map((k) => (
            <label key={k.id} className="flex cursor-pointer items-center gap-2.5 text-[14px]">
              <Checkbox checked={chosen.has(k.id)} onCheckedChange={(v) => toggle(k.id, v === true)} />
              {k.title}
            </label>
          ))}
        </div>
      ))}
      <ErrorText text={loadError ?? error} />
    </Section>
  )
}

function ClaudeCodeCard() {
  const [connected, setConnected] = useState<boolean | null>(null)
  const load = () => api<{ connected: boolean }>('/me/claude-code').then((s) => setConnected(s.connected))
  const { busy, error, act } = useAct(load)
  useEffect(() => {
    load()
  }, [])

  if (connected === null) return null
  return (
    <Section
      title="Studio no Claude Code (MCP david)"
      badge={connected ? <Connected text="Conectado" /> : <Disconnected />}
      action={
        <Button size="sm" variant="outline" disabled={busy} onClick={() => act(() => api('/me/claude-code', { method: connected ? 'DELETE' : 'POST' }))}>
          {connected ? 'Desconectar' : 'Conectar'}
        </Button>
      }
    >
      <span className="text-[13px] text-muted-foreground">
        {connected
          ? 'O Claude Code desta máquina (e o da Oficina) usa o servidor MCP "david": lê o seu e-mail, só leitura, e desenha no Quadro. Peça, por exemplo, "analisa meu último e-mail" ou "desenha na lousa o fluxo de login". Abra uma sessão nova do Claude Code para ele aparecer.'
          : 'Deixa o Claude Code desta máquina, inclusive o da Oficina, ler os e-mails conectados aqui (só leitura) e desenhar na Lousa.'}
      </span>
      <ErrorText text={error} />
    </Section>
  )
}

const MOTIVO: Record<NonNullable<AppleIaStatus['motivo']>, string> = {
  desligada: 'Desligada',
  'sem-suporte': 'Mac sem suporte',
  baixando: 'Baixando o modelo',
  indisponivel: 'Indisponível',
  'so-mac': 'Só no Mac',
}

const USOS_AUTOMATICOS = [
  ['E-mail que chega', 'classifica (importante, convite, newsletter) e resume em uma linha; aparece no aviso, no sino e na lista da tela E-mail. Newsletter entra só no sino, sem aviso.'],
  ['Avisos do OpenProject e do GitHub', 'resume o comentário ou a alteração que gerou o aviso.'],
  ['Janelinha do ⌥Espaço', 'escreve o resumo do dia acima dos números de Hoje.'],
]
const USOS_NO_CLIQUE = [
  ['Revisar', 'no e-mail (escrever, responder, encaminhar) e no comentário da demanda: corrige e deixa o texto mais claro.'],
  ['Sugerir mensagem de commit', 'na Oficina, painel Alterações, em cada repositório.'],
]

function AppleIaCard() {
  const [status, setStatus] = useState<AppleIaStatus | null>(null)
  useEffect(() => {
    api<AppleIaStatus>('/me/apple-ia').then(setStatus)
  }, [])

  if (!status) return null
  return (
    <Section
      title={status.motor === 'haiku' ? 'IA rápida' : 'IA da Apple'}
      badge={status.disponivel ? <Connected text={status.motor === 'haiku' ? 'Ativa · Claude Haiku' : 'Ativa · neste Mac'} /> : <Badge className="bg-muted text-subtle">{MOTIVO[status.motivo ?? 'indisponivel']}</Badge>}
    >
      <span className="text-[13px] text-muted-foreground">
        {status.motor === 'haiku'
          ? 'Fora do Mac, as tarefas curtas vão ao Claude Haiku pelo seu login do Claude; cada uma gasta um pouco do limite da assinatura.'
          : 'O modelo do próprio Mac, sem internet e sem custo. Funciona sozinho, sem nada para ligar aqui.'}
        {status.motivo === 'desligada' && ' Para usar, ligue em Ajustes do Sistema → Apple Intelligence e Siri.'}
        {status.motivo === 'baixando' && ' O macOS ainda está baixando o modelo; volte daqui a pouco.'}
      </span>
      <div className="flex flex-col gap-1.5 text-[13px]">
        <span className="font-medium">Sozinha, sem você pedir</span>
        <ul className="flex list-disc flex-col gap-1 pl-5 text-muted-foreground">
          {USOS_AUTOMATICOS.map(([onde, oque]) => (
            <li key={onde}>
              <span className="text-foreground">{onde}</span>: {oque}
            </li>
          ))}
        </ul>
        <span className="mt-2 font-medium">Quando você clica</span>
        <ul className="flex list-disc flex-col gap-1 pl-5 text-muted-foreground">
          {USOS_NO_CLIQUE.map(([onde, oque]) => (
            <li key={onde}>
              <span className="text-foreground">{onde}</span>: {oque}
            </li>
          ))}
        </ul>
      </div>
    </Section>
  )
}

export function Conexoes() {
  const [c, setC] = useState<Connections | null>(null)
  const load = () => api<Connections>('/me/connections').then(setC)
  useEffect(() => {
    load()
  }, [])

  // O login termina em outra aba; acompanha até o agente confirmar.
  const waiting = !!(c?.claude.login || c?.codex.login)
  useEffect(() => {
    if (!waiting) return
    const timer = setInterval(load, 2000)
    return () => clearInterval(timer)
  }, [waiting])

  return (
    <>
      <Topbar crumbs={['Conexões']} />
      <div className="flex flex-1 flex-col gap-6 px-4 py-5 md:px-8 md:py-7">
        <div className="flex flex-col gap-1">
          <h1 className="text-[30px] font-semibold tracking-[-0.03em]">Conexões</h1>
          <span className="text-muted-foreground">Os seus tickets rodam com os agentes conectados aqui.</span>
        </div>
        {c && (
          <>
            <AgentCard agent="claude" status={c.claude} load={load} />
            <AgentCard agent="codex" status={c.codex} load={load} />
            <GithubCard status={c.github} load={load} />
            {c.github.connected && <GithubKanbansCard />}
            <OpenProjectCard />
            <EmailCard />
            <ClaudeCodeCard />
            <AppleIaCard />
            <AppDoMac />
          </>
        )}
      </div>
    </>
  )
}

type Servidor = { obter: () => Promise<{ remoto: string | null }>; definir: (url: string | null) => Promise<void> }
const servidor = (window as unknown as { studioApp?: { servidor?: Servidor } }).studioApp?.servidor

// Só no app do Mac: usar o studio deste Mac ou entrar no da VPS, como um cliente.
function AppDoMac() {
  const [remoto, setRemoto] = useState<string | null | undefined>(undefined)
  const [url, setUrl] = useState('')
  const [erro, setErro] = useState<string | null>(null)
  useEffect(() => {
    servidor?.obter().then((r) => setRemoto(r.remoto))
  }, [])
  if (!servidor || remoto === undefined) return null

  const definir = async (e?: FormEvent, valor: string | null = url.trim()) => {
    e?.preventDefault()
    setErro(null)
    try {
      await servidor.definir(valor && (/^[a-z]+:\/\//i.test(valor) ? valor : `https://${valor}`))
    } catch (err) {
      setErro((err as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
    }
  }

  return (
    <Section title="App do Mac" badge={remoto ? <Connected text={`Ligado a ${new URL(remoto).host}`} /> : <Badge className="bg-muted text-subtle">Studio deste Mac</Badge>}>
      {remoto ? (
        <>
          <span className="text-[13px] text-muted-foreground">
            Este app é uma janela para o studio da VPS: os agentes rodam lá, mesmo com o Mac fechado. O microfone continua transcrevendo aqui no Mac.
          </span>
          <Button size="sm" variant="outline" className="self-start" onClick={() => definir(undefined, null)}>
            Voltar ao studio deste Mac
          </Button>
        </>
      ) : (
        <form onSubmit={definir} className="flex flex-col gap-3">
          <span className="text-[13px] text-muted-foreground">
            Para usar o studio da VPS neste app, como um cliente, digite o endereço dele. O app reabre e pede o login de lá; o studio deste Mac fica parado até você voltar.
          </span>
          <div className="flex flex-wrap gap-2">
            <Input placeholder="studio.seudominio.com" autoCapitalize="off" spellCheck={false} className="min-w-[220px] flex-1 font-mono" value={url} onChange={(e) => setUrl(e.target.value)} />
            <Button type="submit" size="sm" disabled={!url.trim()}>
              Usar este endereço
            </Button>
          </div>
        </form>
      )}
      {erro && <span className="text-[13px] text-destructive">{erro}</span>}
    </Section>
  )
}
