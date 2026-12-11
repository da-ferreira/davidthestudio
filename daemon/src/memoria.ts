import crypto from 'node:crypto'
import type { Memoria, MemoriaCategoria, NovaMemoria } from '@studio/shared'
import { db } from './db.ts'
import { HttpError } from './http-error.ts'
import type { Tool } from './studio-tools.ts'

export const CATEGORIAS: Record<MemoriaCategoria, string> = {
  trabalho: 'Como trabalho',
  projetos: 'Projetos',
  pessoas: 'Pessoas',
  rotina: 'Rotina',
}

type Row = { id: string; categoria: MemoriaCategoria; texto: string; origem: string; created_at: string; updated_at: string }

const toMemoria = (r: Row): Memoria => ({ id: r.id, categoria: r.categoria, texto: r.texto, origem: r.origem, createdAt: r.created_at, updatedAt: r.updated_at })

function categoria(v: unknown): MemoriaCategoria {
  if (typeof v === 'string' && v in CATEGORIAS) return v as MemoriaCategoria
  throw new HttpError(400, `Categoria inválida: use ${Object.keys(CATEGORIAS).join(', ')}`)
}

function texto(v: unknown) {
  const t = typeof v === 'string' ? v.trim() : ''
  if (!t) throw new HttpError(400, 'Escreva o que lembrar')
  return t
}

export function listMemorias(userId: string): Memoria[] {
  return (db.prepare('SELECT * FROM memorias WHERE user_id = ? ORDER BY updated_at DESC').all(userId) as Row[]).map(toMemoria)
}

function getRow(userId: string, id: string) {
  const r = db.prepare('SELECT * FROM memorias WHERE id = ? AND user_id = ?').get(id, userId) as Row | undefined
  if (!r) throw new HttpError(404, 'Memória não encontrada')
  return r
}

export function createMemoria(userId: string, input: NovaMemoria, origem: string): Memoria {
  const id = crypto.randomBytes(4).toString('hex')
  db.prepare('INSERT INTO memorias (id, user_id, categoria, texto, origem) VALUES (?, ?, ?, ?, ?)').run(id, userId, categoria(input.categoria), texto(input.texto), origem)
  return toMemoria(getRow(userId, id))
}

export function updateMemoria(userId: string, id: string, input: Partial<NovaMemoria>): Memoria {
  const r = getRow(userId, id)
  db.prepare("UPDATE memorias SET categoria = ?, texto = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?").run(
    input.categoria === undefined ? r.categoria : categoria(input.categoria),
    input.texto === undefined ? r.texto : texto(input.texto),
    id,
  )
  return toMemoria(getRow(userId, id))
}

export function deleteMemoria(userId: string, id: string) {
  getRow(userId, id)
  db.prepare('DELETE FROM memorias WHERE id = ?').run(id)
}

// Texto que entra nas instruções do david: o que ele já sabe da pessoa, por categoria.
export function memoriaPrompt(userId: string) {
  const items = listMemorias(userId)
  if (!items.length) return 'Ainda não há nada guardado na memória.'
  return (Object.keys(CATEGORIAS) as MemoriaCategoria[])
    .map((c) => {
      const of = items.filter((m) => m.categoria === c)
      return of.length ? `${CATEGORIAS[c]}:\n${of.map((m) => `- [${m.id}] ${m.texto}`).join('\n')}` : ''
    })
    .filter(Boolean)
    .join('\n\n')
}

type Ctx = { userId: string; origem: string }

export const MEMORIA_TOOLS: Tool<Ctx>[] = [
  {
    name: 'listar_memorias',
    description: 'Lista o que está guardado na memória do david the studio sobre a pessoa: preferências, projetos, pessoas e rotina, com o id de cada item.',
    inputSchema: { type: 'object', properties: {} },
    run: (_a, c) => memoriaPrompt(c.userId),
  },
  {
    name: 'lembrar',
    description:
      'Guarda uma preferência ou um fato durável sobre a pessoa, os projetos dela, pessoas com quem trabalha ou a rotina. ' +
      'Use quando ela pedir ("lembre que…") ou quando disser algo que vale para as próximas conversas. Uma frase curta e direta. ' +
      'Não guarde senhas, tokens nem nada que só importa agora. Se já existe um item parecido, edite-o com o id em vez de criar outro.',
    inputSchema: {
      type: 'object',
      properties: {
        texto: { type: 'string' },
        categoria: { type: 'string', enum: Object.keys(CATEGORIAS) },
        id: { type: 'string', description: 'Para corrigir um item que já existe (veja listar_memorias).' },
      },
      required: ['texto', 'categoria'],
    },
    run: (a, c) => {
      const input = { texto: String(a.texto ?? ''), categoria: a.categoria as MemoriaCategoria }
      const m = typeof a.id === 'string' && a.id ? updateMemoria(c.userId, a.id, input) : createMemoria(c.userId, input, c.origem)
      return `Guardado na memória (id ${m.id}, ${CATEGORIAS[m.categoria]}): ${m.texto}`
    },
  },
  {
    name: 'esquecer',
    description: 'Apaga um item da memória pelo id (veja listar_memorias). Use quando a pessoa pedir ou quando o item ficou errado.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    run: (a, c) => {
      deleteMemoria(c.userId, String(a.id ?? ''))
      return 'Apagado da memória.'
    },
  },
]
