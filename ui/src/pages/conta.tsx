import { useEffect, useState, type FormEvent } from 'react'
import QRCode from 'qrcode'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Link } from 'react-router'
import { Topbar } from '@/components/topbar'
import { ApiError, api } from '@/lib/api'
import { useAuth } from '@/lib/auth'

export function Conta() {
  const { user, refresh } = useAuth()
  const [name, setName] = useState(user.name)
  const [email, setEmail] = useState(user.email)
  const [current, setCurrent] = useState('')
  const [password, setPassword] = useState('')
  const [msg, setMsg] = useState<{ form: 'profile' | 'password'; ok: boolean; text: string } | null>(null)

  const act = (form: 'profile' | 'password', fn: () => Promise<unknown>, ok: string) => async (e: FormEvent) => {
    e.preventDefault()
    try {
      await fn()
      setMsg({ form, ok: true, text: ok })
    } catch (err) {
      setMsg({ form, ok: false, text: err instanceof ApiError ? err.message : 'Falhou' })
    }
  }

  const saveProfile = act('profile', () => api('/me', { method: 'PUT', body: { name, email } }).then(refresh), 'Salvo')
  const savePassword = act(
    'password',
    () =>
      api('/me/password', { method: 'PUT', body: { current, password } }).then(() => {
        setCurrent('')
        setPassword('')
      }),
    'Senha trocada; as outras sessões foram encerradas',
  )

  const note = (form: 'profile' | 'password') =>
    msg?.form === form && <span className={`text-[13px] ${msg.ok ? 'text-muted-foreground' : 'text-destructive'}`}>{msg.text}</span>

  return (
    <>
      <Topbar crumbs={['Minha conta']} />
      <div className="flex flex-1 flex-col gap-6 px-4 py-5 md:px-8 md:py-7">
        <h1 className="text-[30px] font-semibold tracking-[-0.03em]">Minha conta</h1>
        <form onSubmit={saveProfile} className="flex max-w-[480px] flex-col gap-4 rounded-[14px] border border-line px-5 py-4">
          <div className="flex flex-col gap-1">
            <span className="font-medium">Perfil</span>
            <span className="text-[13px] text-muted-foreground">
              Usuário <span className="font-mono">{user.username}</span>. Nome e e-mail assinam os commits que você aprovar.
            </span>
          </div>
          <div className="flex flex-col gap-2">
            <Label>Nome</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="flex flex-col gap-2">
            <Label>E-mail</Label>
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <div className="flex items-center gap-3">
            <Button type="submit" size="sm">
              Salvar
            </Button>
            {note('profile')}
          </div>
        </form>
        <form onSubmit={savePassword} className="flex max-w-[480px] flex-col gap-4 rounded-[14px] border border-line px-5 py-4">
          <span className="font-medium">Senha</span>
          <div className="flex flex-col gap-2">
            <Label>Senha atual</Label>
            <Input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
          </div>
          <div className="flex flex-col gap-2">
            <Label>Nova senha</Label>
            <Input type="password" autoComplete="new-password" placeholder="ao menos 8 caracteres" value={password} onChange={(e) => setPassword(e.target.value)} />
          </div>
          <div className="flex items-center gap-3">
            <Button type="submit" size="sm" variant="outline" disabled={!current || !password}>
              Trocar senha
            </Button>
            {note('password')}
          </div>
        </form>
        <DoisFatores />
        <Link to="/uso" className="w-fit text-[13px] text-muted-foreground hover:text-foreground">
          Ver o que você mais usa no studio →
        </Link>
      </div>
    </>
  )
}

// Verificação em duas etapas: depois da senha, o login pede o código de 6 dígitos de um app autenticador.
function DoisFatores() {
  const [ligado, setLigado] = useState<boolean | null>(null)
  const [novo, setNovo] = useState<{ segredo: string; qr: string } | null>(null)
  const [desligando, setDesligando] = useState(false)
  const [codigo, setCodigo] = useState('')
  const [senha, setSenha] = useState('')
  const [erro, setErro] = useState<string | null>(null)

  useEffect(() => {
    api<{ ligado: boolean }>('/me/2fa').then((r) => setLigado(r.ligado))
  }, [])

  const tentar = (fn: () => Promise<unknown>) => async (e?: FormEvent) => {
    e?.preventDefault()
    setErro(null)
    try {
      await fn()
    } catch (err) {
      setErro(err instanceof ApiError ? err.message : 'Falhou')
    }
  }
  const comecar = tentar(async () => {
    const r = await api<{ segredo: string; uri: string }>('/me/2fa/iniciar', { method: 'POST' })
    setNovo({ segredo: r.segredo, qr: await QRCode.toDataURL(r.uri, { margin: 1, width: 200 }) })
    setCodigo('')
  })
  const confirmar = tentar(async () => {
    await api('/me/2fa/confirmar', { method: 'POST', body: { codigo } })
    setNovo(null)
    setLigado(true)
  })
  const desligar = tentar(async () => {
    await api('/me/2fa/desligar', { method: 'POST', body: { senha, codigo } })
    setDesligando(false)
    setLigado(false)
  })
  const campoCodigo = (
    <Input inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="000000" className="w-[140px] font-mono tracking-[0.3em]" value={codigo} onChange={(e) => setCodigo(e.target.value.replace(/\D/g, ''))} />
  )

  if (ligado === null) return null
  return (
    <section className="flex max-w-[480px] flex-col gap-4 rounded-[14px] border border-line px-5 py-4">
      <div className="flex flex-col gap-1">
        <span className="font-medium">Verificação em duas etapas {ligado && <span className="ml-1.5 rounded-full bg-success-soft px-2 py-0.5 text-[12px] text-success">Ligada</span>}</span>
        <span className="text-[13px] text-muted-foreground">Depois da senha, o login pede o código de 6 dígitos de um app autenticador (1Password, Google Authenticator, o app Senhas do iPhone…).</span>
      </div>
      {!ligado && !novo && (
        <Button size="sm" variant="outline" className="self-start" onClick={() => comecar()}>
          Ligar
        </Button>
      )}
      {novo && (
        <form onSubmit={confirmar} className="flex flex-col gap-3">
          <span className="text-[13px]">Escaneie com o app autenticador e digite o código que ele mostrar.</span>
          <img src={novo.qr} alt="Código QR da verificação em duas etapas" className="size-[200px] rounded-lg border" />
          <span className="text-[12px] text-muted-foreground">
            Sem câmera? Digite a chave: <span className="font-mono break-all text-foreground select-all">{novo.segredo}</span>
          </span>
          <div className="flex items-center gap-2">
            {campoCodigo}
            <Button type="submit" size="sm" disabled={codigo.length !== 6}>
              Confirmar
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setNovo(null)}>
              Cancelar
            </Button>
          </div>
        </form>
      )}
      {ligado && !desligando && (
        <Button size="sm" variant="ghost" className="self-start text-muted-foreground" onClick={() => setDesligando(true)}>
          Desligar
        </Button>
      )}
      {ligado && desligando && (
        <form onSubmit={desligar} className="flex flex-col gap-3">
          <Input type="password" autoComplete="current-password" placeholder="Sua senha" value={senha} onChange={(e) => setSenha(e.target.value)} />
          <div className="flex items-center gap-2">
            {campoCodigo}
            <Button type="submit" size="sm" variant="outline" disabled={!senha || codigo.length !== 6}>
              Desligar
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setDesligando(false)}>
              Cancelar
            </Button>
          </div>
        </form>
      )}
      {erro && <span className="text-[13px] text-destructive">{erro}</span>}
    </section>
  )
}
