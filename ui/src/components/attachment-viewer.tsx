import { Download, FileText } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'

export type ViewedFile = { fileName: string; contentType: string; src: string; description: string }

const withParam = (src: string, p: string) => `${src}${src.includes('?') ? '&' : '?'}${p}`
const native = (type: string) => type.startsWith('text/') || type === 'application/pdf' || type === 'application/json'

// converts: o servidor sabe converter o resto (Quick Look) com ?previa=1.
export function AttachmentViewer({ file: a, converts, onClose }: { file: ViewedFile | null; converts?: boolean; onClose: () => void }) {
  return (
    <Dialog open={!!a} onOpenChange={(open) => !open && onClose()}>
      {a && (
        <DialogContent showCloseButton={false} className="flex h-[88vh] w-[min(1100px,calc(100%-2rem))] flex-col gap-0 overflow-hidden p-0 sm:max-w-none">
          <div className="flex items-center gap-3 border-b border-line px-4 py-3">
            <div className="flex min-w-0 flex-col">
              <DialogTitle className="truncate text-[14px] font-medium">{a.fileName}</DialogTitle>
              <DialogDescription className="truncate text-[12px]">{a.description}</DialogDescription>
            </div>
            <Button size="sm" variant="outline" className="ml-auto" asChild>
              <a href={withParam(a.src, 'baixar=1')} download={a.fileName}>
                <Download className="size-3.5" />
                Baixar
              </a>
            </Button>
            <Button size="sm" variant="ghost" onClick={onClose}>
              Fechar
            </Button>
          </div>
          {/^image\/(png|jpe?g|gif|webp|svg\+xml|bmp|avif)$/.test(a.contentType) ? (
            <div className="flex min-h-0 flex-1 items-center justify-center bg-surface p-4">
              <img src={a.src} alt={a.fileName} className="max-h-full max-w-full object-contain" />
            </div>
          ) : a.contentType.startsWith('video/') ? (
            <div className="flex min-h-0 flex-1 items-center justify-center bg-black">
              <video src={a.src} controls className="max-h-full max-w-full" />
            </div>
          ) : a.contentType.startsWith('audio/') ? (
            <div className="flex flex-1 items-center justify-center bg-surface">
              <audio src={a.src} controls />
            </div>
          ) : native(a.contentType) || converts ? (
            <iframe src={native(a.contentType) ? a.src : withParam(a.src, 'previa=1')} title={a.fileName} className="min-h-0 w-full flex-1 bg-white" />
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 bg-surface text-muted-foreground">
              <FileText className="size-8" />
              <span>Esse tipo de arquivo não tem pré-visualização. Baixe para abrir.</span>
            </div>
          )}
        </DialogContent>
      )}
    </Dialog>
  )
}
