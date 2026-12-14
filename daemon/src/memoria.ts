import crypto from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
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

type Row = { id: string; categoria: MemoriaCategoria; texto: string; projeto: string | null; origem: string; created_at: string; updated_at: string }

const toMemoria = (r: Row): Memoria => ({ id: r.id, categoria: r.categoria, texto: r.texto, projeto: r.projeto, origem: r.origem, createdAt: r.created_at, updatedAt: r.updated_at })

function categoria(v: unknown): MemoriaCategoria {
  if (typeof v === 'string' && v in CATEGORIAS) return v as MemoriaCategoria
  throw new HttpError(400, `Categoria inválida: use ${Object.keys(CATEGORIAS).join(', ')}`)
}

function texto(v: unknown) {
  const t = typeof v === 'string' ? v.trim() : ''
  if (!t) throw new HttpError(400, 'Escreva o que lembrar')
  return t
}

// Pasta absoluta, sem barra no fim; vazio é "vale para tudo".
function projeto(v: unknown) {
  const t = typeof v === 'string' ? v.trim() : ''
  return t ? path.resolve(t.replace(/^~(?=$|\/)/, os.homedir())) : null
}

// Do projeto: a pasta é a do projeto ou está dentro dele (o Claude pode estar numa subpasta).
const doProjeto = (m: Memoria, dir: string) => !!m.projeto && (dir === m.projeto || dir.startsWith(m.projeto + path.sep))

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
  db.prepare('INSERT INTO memorias (id, user_id, categoria, texto, projeto, origem) VALUES (?, ?, ?, ?, ?, ?)').run(id, userId, categoria(input.categoria), texto(input.texto), projeto(input.projeto), origem)
  return toMemoria(getRow(userId, id))
}

export function updateMemoria(userId: string, id: string, input: Partial<NovaMemoria>): Memoria {
  const r = getRow(userId, id)
  db.prepare("UPDATE memorias SET categoria = ?, texto = ?, projeto = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?").run(
    input.categoria === undefined ? r.categoria : categoria(input.categoria),
    input.texto === undefined ? r.texto : texto(input.texto),
    input.projeto === undefined ? r.projeto : projeto(input.projeto),
    id,
  )
  return toMemoria(getRow(userId, id))
}

export function deleteMemoria(userId: string, id: string) {
  getRow(userId, id)
  db.prepare('DELETE FROM memorias WHERE id = ?').run(id)
}

const porCategoria = (items: Memoria[]) =>
  (Object.keys(CATEGORIAS) as MemoriaCategoria[])
    .map((c) => {
      const of = items.filter((m) => m.categoria === c)
      return of.length ? `${CATEGORIAS[c]}:\n${of.map((m) => `- [${m.id}] ${m.texto}`).join('\n')}` : ''
    })
    .filter(Boolean)
    .join('\n\n')

// Texto que entra nas instruções do david: o geral por categoria e depois cada projeto.
// Com uma pasta, só o geral e o daquele projeto.
export function memoriaPrompt(userId: string, pasta?: string | null) {
  const dir = projeto(pasta)
  const items = listMemorias(userId).filter((m) => !m.projeto || !dir || doProjeto(m, dir))
  if (!items.length) return 'Ainda não há nada guardado na memória.'
  const pastas = [...new Set(items.map((m) => m.projeto).filter((p): p is string => !!p))]
  return [
    porCategoria(items.filter((m) => !m.projeto)),
    ...pastas.map((p) => `Do projeto ${path.basename(p)} (${p}):\n${porCategoria(items.filter((m) => m.projeto === p))}`),
  ]
    .filter(Boolean)
    .join('\n\n')
}

// Para o terminal da Oficina: só o que é do projeto, já que o geral ele lê por listar_memorias.
export function memoriaDoProjeto(userId: string, pasta: string) {
  const items = listMemorias(userId).filter((m) => doProjeto(m, pasta))
  return items.length ? porCategoria(items) : ''
}

const PROJETO = { type: 'string', description: 'Caminho absoluto da pasta do projeto.' }

type Ctx = { userId: string; origem: string }

export const MEMORIA_TOOLS: Tool<Ctx>[] = [
  {
    name: 'listar_memorias',
    description:
      'Lista o que está guardado na memória do david the studio sobre a pessoa: preferências, projetos, pessoas e rotina, com o id de cada item. ' +
      'Com projeto (a pasta em que você está), traz o geral e só o daquele projeto.',
    inputSchema: { type: 'object', properties: { projeto: PROJETO } },
    run: (a, c) => memoriaPrompt(c.userId, typeof a.projeto === 'string' ? a.projeto : null),
  },
  {
    name: 'lembrar',
    description:
      'Guarda uma preferência ou um fato durável sobre a pessoa, os projetos dela, pessoas com quem trabalha ou a rotina. ' +
      'Use quando ela pedir ("lembre que…") ou quando disser algo que vale para as próximas conversas. Uma frase curta e direta. ' +
      'Não guarde senhas, tokens nem nada que só importa agora. Se já existe um item parecido, edite-o com o id em vez de criar outro. ' +
      'Se só vale para um projeto (uma decisão do repositório, um comando do projeto), passe projeto.',
    inputSchema: {
      type: 'object',
      properties: {
        texto: { type: 'string' },
        categoria: { type: 'string', enum: Object.keys(CATEGORIAS) },
        projeto: { ...PROJETO, description: 'Pasta do projeto, quando o item só vale para ele (ex.: uma decisão do repositório). Sem ela, vale para tudo.' },
        id: { type: 'string', description: 'Para corrigir um item que já existe (veja listar_memorias).' },
      },
      required: ['texto', 'categoria'],
    },
    run: (a, c) => {
      const input = { texto: String(a.texto ?? ''), categoria: a.categoria as MemoriaCategoria, ...(a.projeto !== undefined && { projeto: typeof a.projeto === 'string' ? a.projeto : null }) }
      const m = typeof a.id === 'string' && a.id ? updateMemoria(c.userId, a.id, input) : createMemoria(c.userId, input, c.origem)
      return `Guardado na memória (id ${m.id}, ${CATEGORIAS[m.categoria]}${m.projeto ? `, projeto ${path.basename(m.projeto)}` : ''}): ${m.texto}`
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
