import { useCallback, useEffect, useRef, useState } from 'react'
import { useParams } from 'react-router'
import { CaptureUpdateAction, Excalidraw, getSceneVersion, reconcileElements } from '@excalidraw/excalidraw'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import '@excalidraw/excalidraw/index.css'
import { Sparkles, X } from 'lucide-react'
import type { Lousa, LousaScene } from '@studio/shared'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { Topbar } from '@/components/topbar'
import { api } from '@/lib/api'
import { DEFAULT_FONT, fitTexts, LOUSA_EVENT, thumbnailOf } from '@/lib/lousa'
import { Cachorro } from '@/components/cachorro'

type Turn = { from: 'voce' | 'ia'; text: string; error?: boolean }

function useDark() {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'))
  useEffect(() => {
    const obs = new MutationObserver(() => setDark(document.documentElement.classList.contains('dark')))
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    return () => obs.disconnect()
  }, [])
  return dark
}

export function LousaEditor() {
  const { lousaId = '' } = useParams()
  const dark = useDark()
  const [lousa, setLousa] = useState<Lousa | null>(null)
  const [excalidraw, setExcalidraw] = useState<ExcalidrawImperativeAPI | null>(null)
  const [panel, setPanel] = useState(false)
  const version = useRef(-1)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  // Lousas montadas antes de as fontes carregarem têm texto cortado: corrige ao abrir e grava.
  useEffect(() => {
    api<Lousa>(`/lousas/${lousaId}`).then(async (l) => {
      const els = (l.scene?.elements ?? []) as Parameters<typeof fitTexts>[0]
      const fixed = await fitTexts(els)
      if (fixed === els) return setLousa(l)
      const scene = { ...l.scene!, elements: fixed }
      setLousa({ ...l, scene })
      api(`/lousas/${lousaId}`, { method: 'PUT', body: { scene, thumbnail: await thumbnailOf(scene) } })
    })
  }, [lousaId])

  const save = useCallback(async () => {
    if (!excalidraw) return
    timer.current = undefined
    const appState = excalidraw.getAppState()
    const scene: LousaScene = {
      elements: [...excalidraw.getSceneElementsIncludingDeleted()],
      appState: { viewBackgroundColor: appState.viewBackgroundColor, gridModeEnabled: appState.gridModeEnabled },
      files: excalidraw.getFiles(),
    }
    await api(`/lousas/${lousaId}`, { method: 'PUT', body: { scene, thumbnail: await thumbnailOf(scene) } })
  }, [excalidraw, lousaId])

  // Saindo da página com gravação marcada, grava antes.
  useEffect(
    () => () => {
      if (timer.current) {
        clearTimeout(timer.current)
        save()
      }
    },
    [save],
  )

  // O montador gravou o desenho da IA: mescla com o que está na tela, sem perder o que a pessoa fez.
  useEffect(() => {
    if (!excalidraw) return
    const on = async (e: Event) => {
      if ((e as CustomEvent<string>).detail !== lousaId) return
      const remote = await api<Lousa>(`/lousas/${lousaId}`)
      const els = reconcileElements(excalidraw.getSceneElementsIncludingDeleted(), (remote.scene?.elements ?? []) as never, excalidraw.getAppState())
      excalidraw.addFiles(Object.values(remote.scene?.files ?? {}) as never)
      excalidraw.updateScene({ elements: els, captureUpdate: CaptureUpdateAction.NEVER })
    }
    window.addEventListener(LOUSA_EVENT, on)
    return () => window.removeEventListener(LOUSA_EVENT, on)
  }, [excalidraw, lousaId])

  const onChange = (elements: readonly unknown[]) => {
    const v = getSceneVersion(elements as never)
    if (version.current === -1 || v === version.current) {
      version.current = v
      return
    }
    version.current = v
    clearTimeout(timer.current)
    timer.current = setTimeout(save, 1000)
  }

  return (
    <div className="flex h-[var(--tela)] flex-col">
      <Topbar
        crumbs={['Quadro', lousa?.name ?? '']}
        actions={
          <Tooltip>
            <TooltipTrigger asChild>
              <Button size="icon-sm" variant={panel ? 'secondary' : 'default'} aria-label="Desenhar com IA" onClick={() => setPanel((p) => !p)}>
                <Sparkles />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Desenhar com IA</TooltipContent>
          </Tooltip>
        }
      />
      <div className="flex min-h-0 flex-1">
        <div className="relative min-w-0 flex-1">
          {lousa && (
            <Excalidraw
              excalidrawAPI={setExcalidraw}
              initialData={{
                elements: (lousa.scene?.elements ?? []) as never,
                appState: { currentItemFontFamily: DEFAULT_FONT, ...lousa.scene?.appState } as never,
                files: (lousa.scene?.files ?? {}) as never,
                scrollToContent: true,
              }}
              onChange={onChange}
              theme={dark ? 'dark' : 'light'}
              langCode="pt-BR"
            />
          )}
        </div>
        {panel && <IaPanel lousaId={lousaId} onClose={() => setPanel(false)} />}
      </div>
    </div>
  )
}

function IaPanel({ lousaId, onClose }: { lousaId: string; onClose: () => void }) {
  const [turns, setTurns] = useState<Turn[]>([])
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)

  const send = async () => {
    const t = text.trim()
    if (!t || busy) return
    setTurns((ts) => [...ts, { from: 'voce', text: t }])
    setText('')
    setBusy(true)
    try {
      const { reply } = await api<{ reply: string }>(`/lousas/${lousaId}/ia`, { method: 'POST', body: { text: t } })
      setTurns((ts) => [...ts, { from: 'ia', text: reply }])
    } catch (err) {
      setTurns((ts) => [...ts, { from: 'ia', text: err instanceof Error ? err.message : 'Falhou', error: true }])
    } finally {
      setBusy(false)
    }
  }

  return (
    <aside className="flex w-80 max-w-[45%] shrink-0 flex-col border-l">
      <div className="flex h-11 items-center justify-between border-b pr-2 pl-4 font-medium">
        Desenhar com IA
        <Button variant="ghost" size="icon-sm" className="text-muted-foreground" onClick={onClose}>
          <X />
        </Button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
        {!turns.length && <p className="text-muted-foreground">Peça um diagrama, um fluxo ou um protótipo de tela. O desenho aparece no quadro enquanto a IA trabalha.</p>}
        {turns.map((t, i) => (
          <div
            key={i}
            className={
              t.from === 'voce' ? 'self-end rounded-xl bg-secondary px-3 py-2' : t.error ? 'text-destructive' : 'text-foreground'
            }
          >
            {t.text}
          </div>
        ))}
        {busy && (
          <div className="flex items-center gap-2 text-muted-foreground">
            <Cachorro gesto="escrever" className="size-6" />
            Desenhando…
          </div>
        )}
      </div>
      <div className="flex flex-col gap-2 border-t p-3">
        <Textarea
          value={text}
          rows={3}
          placeholder="Ex.: desenha o fluxo de cadastro com as telas de e-mail, código e senha"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              send()
            }
          }}
        />
        <Button disabled={!text.trim() || busy} onClick={send}>
          Desenhar
        </Button>
      </div>
    </aside>
  )
}
