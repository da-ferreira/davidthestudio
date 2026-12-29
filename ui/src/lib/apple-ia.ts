import { useEffect, useState } from 'react'
import type { AppleIaStatus } from '@studio/shared'
import { api } from '@/lib/api'

// O estado não muda durante o uso: pergunta uma vez por janela.
let status: Promise<AppleIaStatus> | null = null

export function useAppleIa() {
  const [ok, setOk] = useState(false)
  useEffect(() => {
    status ??= api<AppleIaStatus>('/me/apple-ia').catch((): AppleIaStatus => ({ disponivel: false, motivo: 'indisponivel', motor: 'apple' }))
    status.then((s) => setOk(s.disponivel))
  }, [])
  return ok
}
