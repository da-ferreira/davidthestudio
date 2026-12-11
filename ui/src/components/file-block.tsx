import { useState } from 'react'
import { ChevronRight } from 'lucide-react'
import type { FileChange } from '@studio/shared'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'

const STATUS_LABEL = { A: 'novo', M: 'alterado', D: 'removido' }

export function FileBlock({ file, defaultOpen = true, wrap = false }: { file: FileChange; defaultOpen?: boolean; wrap?: boolean }) {
  const [open, setOpen] = useState(defaultOpen)
  const lines = file.patch.split('\n')
  const body = lines.slice(
    Math.max(
      0,
      lines.findIndex((l) => l.startsWith('@@')),
    ),
  )

  return (
    <div className="overflow-hidden rounded-[12px] border border-line">
      <button type="button" onClick={() => setOpen(!open)} className="flex w-full items-center gap-2.5 bg-surface px-3 py-2 text-left">
        <ChevronRight className={cn('size-3.5 text-muted-foreground transition-transform', open && 'rotate-90')} />
        <span className={cn('font-mono text-[12.5px]', wrap && 'min-w-0 truncate')}>{file.path}</span>
        <Badge variant="outline" className="font-normal">
          {STATUS_LABEL[file.status] ?? file.status}
        </Badge>
        <span className="ml-auto font-mono text-[12px] text-success">+{file.additions}</span>
        <span className="font-mono text-[12px] text-red-600 dark:text-red-400">−{file.deletions}</span>
      </button>
      {open && (
        <pre className={cn('py-1 font-mono text-[12px] leading-[1.6]', wrap ? 'break-all whitespace-pre-wrap' : 'overflow-x-auto')}>
          {file.patch ? (
            body.map((l, i) => (
              <div
                key={i}
                className={cn(
                  'px-3',
                  l.startsWith('+') && 'bg-success-soft text-green-900 dark:text-green-200',
                  l.startsWith('-') && 'bg-danger-soft text-red-900 dark:text-red-200',
                  l.startsWith('@@') && 'text-info/70',
                )}
              >
                {l || ' '}
              </div>
            ))
          ) : (
            <div className="px-3 text-muted-foreground">Arquivo binário</div>
          )}
        </pre>
      )}
    </div>
  )
}
