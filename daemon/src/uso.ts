import type { User, UsoItem, UsoResumo, UsoTipo } from '@studio/shared'
import { db } from './db.ts'
import { HttpError } from './http-error.ts'

// Rotas que contam como ação da pessoa; as que a tela chama sozinha (gravar quadro, ler listas) ficam de fora.
export const ACOES: Record<string, string> = {
  'POST /api/chat': 'Oficina: novo tema',
  'POST /api/chat/:id/mensagens': 'Oficina: mensagem',
  'POST /api/chat/:id/responder': 'Oficina: responder pergunta',
  'POST /api/chat/:id/parar': 'Oficina: parar',
  'POST /api/chat/:id/fila/enviar': 'Oficina: enviar agora',
  'DELETE /api/chat/:id/fila/:item': 'Oficina: tirar da fila',
  'POST /api/chat/:id/segundo-plano': 'Oficina: segundo plano',
  'POST /api/chat/:id/aparte': 'Oficina: pergunta à parte',
  'POST /api/chat/:id/guardar': 'Oficina: guardar tema',
  'POST /api/chat/:id/voltar': 'Oficina: voltar no tempo',
  'POST /api/chat/:id/outro': 'Oficina: outro tema',
  'POST /api/chat/:id/assumir': 'Oficina: voltar do terminal ao chat',
  'POST /api/chat/:id/commit': 'Oficina: commit',
  'POST /api/chat/anexos': 'Oficina: anexar arquivo',
  'POST /api/terminais/:id/alteracoes/commit': 'Oficina: sugerir commit',
  'PUT /api/terminais/:id/arquivo': 'Oficina: editar arquivo',
  'POST /api/voz/transcrever': 'Microfone',
  'POST /api/apple-ia/revisar': 'IA da Apple: revisar',
  'POST /api/demandas': 'Demandas: criar',
  'POST /api/demandas/nova/rascunho': 'Demandas: escrever com IA',
  'PATCH /api/demandas/:id': 'Demandas: editar',
  'POST /api/demandas/:id/rascunho': 'Demandas: comentário com IA',
  'POST /api/demandas/:id/comentarios': 'Demandas: comentar',
  'POST /api/demandas/:id/anexos': 'Demandas: anexar',
  'POST /api/demandas/:id/observar': 'Demandas: observar',
  'POST /api/email/enviar': 'E-mail: enviar',
  'POST /api/email/ia': 'E-mail: perguntar à IA',
  'POST /api/email/rascunho': 'E-mail: rascunho com IA',
  'PATCH /api/email/mensagens/:uid': 'E-mail: marcar ou mover',
  'DELETE /api/email/mensagens/:uid': 'E-mail: apagar',
  'POST /api/david': 'david: nova conversa',
  'POST /api/david/:id/mensagens': 'david: mensagem',
  'POST /api/memorias': 'Memória: lembrar',
  'DELETE /api/memorias/:id': 'Memória: esquecer',
  'POST /api/lousas': 'Quadro: criar',
  'POST /api/lousas/:id/ia': 'Quadro: desenhar com IA',
  'POST /api/tutoriais': 'Tutoriais: criar',
}

// Contadas fora da lista acima: pela tela (abrir ao lado, comandos que abrem telas nossas) ou dentro da própria rota.
const OUTRAS = ['Abrir ao lado', 'Abrir em janela', 'Oficina: abrir no terminal', 'Oficina: imagem na mensagem']

const hoje = () => new Date().toLocaleDateString('sv-SE')

export function contar(user: User, tipo: UsoTipo, nome: string) {
  db.prepare('INSERT INTO uso (user_id, dia, tipo, nome, vezes) VALUES (?, ?, ?, ?, 1) ON CONFLICT DO UPDATE SET vezes = vezes + 1').run(user.id, hoje(), tipo, nome)
}

export function contarDaTela(user: User, tipo: unknown, nome: unknown) {
  const n = typeof nome === 'string' ? nome.trim().slice(0, 80) : ''
  if ((tipo !== 'tela' && tipo !== 'acao') || !n) throw new HttpError(400, 'Uso inválido')
  contar(user, tipo, n)
}

export function resumo(user: User, dias: number): UsoResumo {
  const desde = dias > 0 ? new Date(Date.now() - (dias - 1) * 86_400_000).toLocaleDateString('sv-SE') : ''
  const rows = db
    .prepare('SELECT tipo, nome, SUM(vezes) AS vezes, COUNT(*) AS dias, MAX(dia) AS ultimo FROM uso WHERE user_id = ? AND dia >= ? GROUP BY tipo, nome ORDER BY vezes DESC')
    .all(user.id, desde) as (UsoItem & { tipo: UsoTipo })[]
  const desdeQuando = db.prepare('SELECT MIN(dia) AS d FROM uso WHERE user_id = ?').get(user.id) as { d: string | null }
  const sem = (tipo: UsoTipo) => rows.filter((r) => r.tipo === tipo).map(({ nome, vezes, dias, ultimo }) => ({ nome, vezes, dias, ultimo }))
  return { telas: sem('tela'), acoes: sem('acao'), acoesConhecidas: [...new Set([...Object.values(ACOES), ...OUTRAS])], desde: desdeQuando.d }
}
