import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router'
import type { DemandaDetail, WorkspaceDetail } from '@studio/shared'
import { Topbar } from '@/components/topbar'
import { TerminalPanel } from '@/components/terminal-panel'
import { api } from '@/lib/api'

export function RootTerminal() {
  const { id, demanda } = useParams()
  const [ws, setWs] = useState<WorkspaceDetail | null>(null)
  const [label, setLabel] = useState(`#${demanda}`)

  useEffect(() => {
    api<WorkspaceDetail>(`/workspaces/${id}`).then(setWs)
  }, [id])

  useEffect(() => {
    api<DemandaDetail>(`/demandas/${demanda}`)
      .then((d) => setLabel(d.label))
      .catch(() => {})
  }, [demanda])

  return (
    <>
      <Topbar crumbs={[ws?.name ?? '…', 'Terminal na raiz', label]} />
      <div className="flex min-h-0 flex-1 flex-col gap-3 px-8 py-5">
        <p className="text-[13px] text-muted-foreground">
          Claude Code em <span className="font-mono">{ws?.path ?? '…'}</span>, com o contexto da{' '}
          <Link to={`/demandas/${demanda}`} className="underline underline-offset-2">
            demanda {label}
          </Link>
          . Aqui ele mexe direto nos repositórios do workspace, sem worktree.
        </p>
        <TerminalPanel query={`workspace=${id}&demanda=${demanda}`} />
      </div>
    </>
  )
}
