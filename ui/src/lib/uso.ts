import type { UsoTipo } from '@studio/shared'
import { api } from '@/lib/api'

// Nome de cada tela pelo primeiro pedaço do caminho.
export const TELAS: Record<string, string> = {
  '': 'david',
  david: 'david',
  terminais: 'Oficina',
  demandas: 'Demandas',
  email: 'E-mail',
  quadro: 'Quadro',
  memoria: 'Memória',
  tutoriais: 'Tutoriais',
  notificacoes: 'Notificações',
  conexoes: 'Conexões',
  conta: 'Minha conta',
  usuarios: 'Usuários',
  uso: 'Seu uso',
}

export function contarUso(tipo: UsoTipo, nome: string) {
  api('/uso', { method: 'POST', body: { tipo, nome } }).catch(() => {})
}
