import { useRef, useState } from 'react'
import { Loader2, Paperclip, SpellCheck, Sparkles, X } from 'lucide-react'
import type { EmailOutgoing, EmailRef } from '@studio/shared'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { ApiError, api } from '@/lib/api'
import { useAppleIa } from '@/lib/apple-ia'

// O que abre o formulário: novo, resposta ou encaminhamento, já com destinatários e assunto.
export type ComposeStart = { conta: string; mode: 'novo' | 'responder' | 'encaminhar'; to?: string; cc?: string; subject?: string; ref?: EmailRef }

const MAX_TOTAL = 25 * 1024 * 1024
type File64 = EmailOutgoing['files'][number] & { size: number }

const toBase64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const url = reader.result as string
      resolve(url.slice(url.indexOf(',') + 1))
    }
    reader.onerror = () => reject(new Error(`Não deu para ler ${file.name}`))
    reader.readAsDataURL(file)
  })

const size = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`)

export function EmailCompose({ start, onClose, onSent }: { start: ComposeStart; onClose: () => void; onSent: () => void }) {
  const [to, setTo] = useState(start.to ?? '')
  const [cc, setCc] = useState(start.cc ?? '')
  const [bcc, setBcc] = useState('')
  const [showCopies, setShowCopies] = useState(!!start.cc)
  const [subject, setSubject] = useState(start.subject ?? '')
  const [text, setText] = useState('')
  const [files, setFiles] = useState<File64[]>([])
  const [busy, setBusy] = useState<'draft' | 'revisar' | 'send' | null>(null)
  const appleIa = useAppleIa()
  const [error, setError] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)

  const ref = start.ref
  const refBody = start.mode === 'responder' ? { reply: ref } : start.mode === 'encaminhar' ? { forward: ref } : {}

  const attach = async (list: FileList | null) => {
    const added: File64[] = []
    for (const f of Array.from(list ?? [])) added.push({ fileName: f.name, contentType: f.type || 'application/octet-stream', data: await toBase64(f), size: f.size })
    const all = [...files, ...added]
    if (all.reduce((n, f) => n + f.size, 0) > MAX_TOTAL) return setError('Os anexos passam de 25 MB juntos')
    setFiles(all)
  }

  // O texto já escrito vira a orientação; o resultado fica no campo para revisar antes de enviar.
  const draft = async () => {
    setBusy('draft')
    setError(null)
    try {
      const r = await api<{ subject?: string; text: string }>('/email/rascunho', { method: 'POST', body: { conta: start.conta, hint: text, subject, ...refBody } })
      if (r.subject) setSubject(r.subject)
      setText(r.text)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Falhou')
    } finally {
      setBusy(null)
    }
  }

  // IA da Apple, no próprio Mac: corrige e deixa mais claro o texto do campo.
  const revisar = async () => {
    setBusy('revisar')
    setError(null)
    try {
      setText((await api<{ texto: string }>('/apple-ia/revisar', { method: 'POST', body: { texto: text } })).texto)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Falhou')
    } finally {
      setBusy(null)
    }
  }

  const send = async () => {
    setBusy('send')
    setError(null)
    try {
      await api('/email/enviar', { method: 'POST', body: { conta: start.conta, to, cc, bcc, subject, text, files: files.map((f) => ({ fileName: f.fileName, contentType: f.contentType, data: f.data })), ...refBody } satisfies EmailOutgoing })
      onSent()
      onClose()
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Falhou')
    } finally {
      setBusy(null)
    }
  }

  const title = { novo: 'Novo e-mail', responder: 'Responder', encaminhar: 'Encaminhar' }[start.mode]
  const field = 'h-9 border-0 border-b border-line rounded-none px-0 shadow-none focus-visible:ring-0'

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="flex max-h-[90vh] flex-col gap-4 sm:max-w-[720px]">
        <div className="flex flex-col gap-1">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {start.mode === 'responder' ? 'O e-mail original vai citado embaixo.' : start.mode === 'encaminhar' ? 'A mensagem original e os anexos dela vão junto.' : 'Separe os destinatários por vírgula.'}
          </DialogDescription>
        </div>

        <div className="flex min-h-0 flex-col gap-1 overflow-y-auto">
          <div className="flex items-center gap-3">
            <span className="w-14 shrink-0 text-[13px] text-muted-foreground">Para</span>
            <Input value={to} onChange={(e) => setTo(e.target.value)} className={field} autoFocus={!to} disabled={!!busy} />
            {!showCopies && (
              <button type="button" className="shrink-0 text-[13px] text-muted-foreground hover:text-foreground" onClick={() => setShowCopies(true)}>
                Cc/Cco
              </button>
            )}
          </div>
          {showCopies && (
            <>
              <div className="flex items-center gap-3">
                <span className="w-14 shrink-0 text-[13px] text-muted-foreground">Cc</span>
                <Input value={cc} onChange={(e) => setCc(e.target.value)} className={field} disabled={!!busy} />
              </div>
              <div className="flex items-center gap-3">
                <span className="w-14 shrink-0 text-[13px] text-muted-foreground">Cco</span>
                <Input value={bcc} onChange={(e) => setBcc(e.target.value)} className={field} disabled={!!busy} />
              </div>
            </>
          )}
          <div className="flex items-center gap-3">
            <span className="w-14 shrink-0 text-[13px] text-muted-foreground">Assunto</span>
            <Input value={subject} onChange={(e) => setSubject(e.target.value)} className={field} disabled={!!busy} />
          </div>
          <Textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !busy && send()}
            placeholder={start.mode === 'novo' ? 'Escreva o e-mail, ou só a ideia e clique em Escrever com IA (⌘ + Enter envia)' : 'Escreva a resposta, ou deixe em branco e clique em Escrever com IA (⌘ + Enter envia)'}
            className="mt-3 min-h-[260px] resize-y"
            autoFocus={!!to}
            disabled={!!busy}
          />
          {files.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-2">
              {files.map((f, i) => (
                <span key={i} className="flex items-center gap-1.5 rounded-full bg-surface-2 py-1 pr-1.5 pl-3 text-[12.5px]">
                  {f.fileName}
                  <span className="text-muted-foreground">{size(f.size)}</span>
                  <button type="button" className="rounded-full p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground" onClick={() => setFiles(files.filter((_, j) => j !== i))}>
                    <X className="size-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>

        {error && <div className="rounded-[10px] bg-danger-soft px-3 py-2 text-[13px] text-danger">{error}</div>}

        <div className="flex flex-wrap items-center gap-2">
          <input ref={input} type="file" multiple hidden onChange={(e) => attach(e.target.files).finally(() => (e.target.value = ''))} />
          <Button variant="ghost" size="sm" disabled={!!busy} onClick={() => input.current?.click()}>
            <Paperclip className="size-3.5" />
            Anexar
          </Button>
          <span className="order-last w-full text-[12px] text-muted-foreground md:order-none md:w-auto">Nada é enviado sem você clicar em Enviar.</span>
          <div className="ml-auto flex flex-wrap justify-end gap-2">
            {appleIa && (
              <Button variant="outline" disabled={!!busy || !text.trim()} onClick={revisar} title="Corrige e deixa mais claro, com a IA da Apple no próprio Mac">
                {busy === 'revisar' ? <Loader2 className="size-3.5 animate-spin" /> : <SpellCheck className="size-3.5" />}
                {busy === 'revisar' ? 'Revisando…' : 'Revisar'}
              </Button>
            )}
            <Button variant="outline" disabled={!!busy || (start.mode === 'novo' && !text.trim())} onClick={draft}>
              {busy === 'draft' ? <Loader2 className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
              {busy === 'draft' ? 'Escrevendo…' : 'Escrever com IA'}
            </Button>
            <Button disabled={!!busy || !(to.trim() || cc.trim() || bcc.trim())} onClick={send}>
              {busy === 'send' && <Loader2 className="size-3.5 animate-spin" />}
              Enviar
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
