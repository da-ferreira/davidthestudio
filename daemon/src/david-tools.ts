import fs from 'node:fs'
import path from 'node:path'
import type { DemandaOrigem, User } from '@studio/shared'
import * as demandas from './demandas/index.ts'
import * as g from './git.ts'
import { HttpError } from './http-error.ts'
import type { Tool } from './studio-tools.ts'
import { createTerminal, listTerminals } from './terminal-sessions.ts'

type Args = Record<string, unknown>
export type DavidCtx = { user: User }

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
const dia = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

// "ontem" é o dia de ontem inteiro; "hoje" e "semana" vão até agora; uma data AAAA-MM-DD é aquele dia.
function periodo(v: unknown): { desde: Date; ate: Date; nome: string } {
  const hoje = new Date()
  hoje.setHours(0, 0, 0, 0)
  const s = str(v) ?? 'ontem'
  if (s === 'hoje') return { desde: hoje, ate: new Date(), nome: 'hoje' }
  if (s === 'semana') return { desde: new Date(hoje.getTime() - 6 * 864e5), ate: new Date(), nome: 'últimos 7 dias' }
  const d = s === 'ontem' ? new Date(hoje.getTime() - 864e5) : new Date(`${s}T00:00:00`)
  if (Number.isNaN(d.getTime())) throw new HttpError(400, 'Período: hoje, ontem, semana ou AAAA-MM-DD')
  return { desde: d, ate: new Date(d.getTime() + 864e5), nome: s === 'ontem' ? `ontem (${dia(d)})` : dia(d) }
}

function reposOf(root: string) {
  if (!fs.existsSync(root)) return []
  if (fs.existsSync(path.join(root, '.git'))) return [root]
  return fs
    .readdirSync(root, { withFileTypes: true })
    .filter((d) => (d.isDirectory() || d.isSymbolicLink()) && fs.existsSync(path.join(root, d.name, '.git')))
    .map((d) => path.join(root, d.name))
}

const out = (cwd: string, args: string[]) => g.git(cwd, args).catch(() => '')

async function repoResumo(dir: string, desde: Date, ate: Date, email: string) {
  const author = (await out(dir, ['config', 'user.email'])) || email
  const [branch, status, unpushed, log] = await Promise.all([
    out(dir, ['branch', '--show-current']),
    out(dir, ['status', '--porcelain']),
    out(dir, ['rev-list', '--count', '@{upstream}..HEAD']),
    out(dir, ['log', '--all', `--author=${author}`, `--since=${desde.toISOString()}`, `--until=${ate.toISOString()}`, '--date=format:%d/%m %H:%M', '--pretty=%h %ad %s']),
  ])
  const sujos = status ? status.split('\n').length : 0
  const commits = log ? log.split('\n') : []
  return { branch, sujos, semPush: Number(unpushed) || 0, commits }
}

type Atividade = { name: string; path: string; linhas: string[]; commits: number }

// Por projeto da Oficina: commits da pessoa no período, pendências do git e terminais usados.
export async function atividade(user: User, periodoArg: unknown) {
  const { desde, ate, nome } = periodo(periodoArg)
  const { projects, terminals } = listTerminals(user)
  const ativos: Atividade[] = []
  const parados: string[] = []
  for (const p of projects) {
    const linhas: string[] = []
    let commits = 0
    for (const dir of reposOf(p.folder)) {
      const r = await repoResumo(dir, desde, ate, user.email)
      if (!r.commits.length && !r.sujos && !r.semPush) continue
      commits += r.commits.length
      const nomeRepo = dir === p.folder ? '' : `${path.basename(dir)} · `
      linhas.push(`  ${nomeRepo}branch ${r.branch || '?'} · ${r.sujos} arquivo(s) sem commit · ${r.semPush} commit(s) sem push`)
      for (const cm of r.commits.slice(0, 15)) linhas.push(`    ${cm}`)
      if (r.commits.length > 15) linhas.push(`    … mais ${r.commits.length - 15} commits`)
    }
    const usados = terminals.filter((t) => t.folder === p.folder && !t.archived && new Date(t.updatedAt) >= desde && new Date(t.updatedAt) < ate)
    for (const t of usados) linhas.push(`  terminal "${t.title}"${t.demanda ? ` (demanda ${t.demanda.label})` : ''}${t.running ? ' · aberto agora' : ''} → /terminais?t=${t.id}`)
    if (linhas.length) ativos.push({ name: p.name, path: p.path, linhas, commits })
    else parados.push(p.name)
  }
  return { nome, ativos, parados }
}

export const DAVID_TOOLS: Tool<DavidCtx>[] = [
  {
    name: 'resumo_projetos',
    description:
      'O que aconteceu em cada projeto da Oficina num período: commits da pessoa, arquivos sem commit, commits sem push, branch atual e os terminais da Oficina usados. ' +
      'Use para "o que fiz ontem", "onde parei", "o que ficou pela metade". periodo: hoje, ontem (padrão), semana ou AAAA-MM-DD.',
    inputSchema: { type: 'object', properties: { periodo: { type: 'string' } } },
    run: async (a: Args, c) => {
      const { nome, ativos, parados } = await atividade(c.user, a.periodo)
      const blocos = ativos.map((p) => `${p.name} (${p.path})\n${p.linhas.join('\n')}`)
      return [`Período: ${nome}.`, ...blocos, parados.length ? `Sem atividade nem pendência: ${parados.join(', ')}.` : ''].filter(Boolean).join('\n\n')
    },
  },
  {
    name: 'listar_demandas',
    description:
      'Demandas abertas da pessoa no OpenProject e nos kanbans do GitHub, ordenadas por prazo. Cada linha tem o link da tela da demanda no studio. ' +
      'origem: openproject ou github (sem ela, as duas). prazo: atrasadas, hoje, semana ou sem.',
    inputSchema: {
      type: 'object',
      properties: { origem: { type: 'string', enum: ['openproject', 'github'] }, prazo: { type: 'string', enum: ['atrasadas', 'hoje', 'semana', 'sem'] }, busca: { type: 'string' } },
    },
    run: async (a, c) => {
      const origens: DemandaOrigem[] = a.origem === 'github' || a.origem === 'openproject' ? [a.origem] : ['openproject', 'github']
      const partes = await Promise.all(
        origens.map(async (o) => {
          try {
            const page = await demandas.listDemandas(c.user, { origem: o, situacao: 'abertas', ordem: 'prazo', prazo: str(a.prazo) as never, q: str(a.busca) })
            const linhas = page.items.slice(0, 40).map((d) => `- ${d.label} ${d.subject} · ${d.status?.name ?? '—'} · prazo ${d.dueDate ?? '—'} · ${d.project?.name ?? ''} → /demandas/${d.id}`)
            return `${demandas.NOME[o]} (${page.total}):\n${linhas.join('\n') || '- nenhuma'}`
          } catch (err) {
            return `${demandas.NOME[o]}: indisponível (${err instanceof Error ? err.message : 'erro'})`
          }
        }),
      )
      return `Hoje é ${dia(new Date())}.\n\n${partes.join('\n\n')}`
    },
  },
  {
    name: 'listar_terminais',
    description: 'Terminais da Oficina (Claude interativo por projeto): título, projeto, demanda ligada, se está aberto e quando mexeu por último, com o link para abrir.',
    inputSchema: { type: 'object', properties: {} },
    run: (_a, c) => {
      const { projects, terminals } = listTerminals(c.user)
      const nome = new Map(projects.map((p) => [p.folder, p.name]))
      const ativos = terminals.filter((t) => !t.archived)
      if (!ativos.length) return 'Nenhum terminal na Oficina.'
      return ativos
        .slice(0, 40)
        .map((t) => `- "${t.title}" · ${nome.get(t.folder) ?? t.folder}${t.demanda ? ` · demanda ${t.demanda.label}` : ''} · ${t.running ? 'aberto' : 'parado'} · ${t.updatedAt.slice(0, 16).replace('T', ' ')} → /terminais?t=${t.id}`)
        .join('\n')
    },
  },
  {
    name: 'abrir_na_oficina',
    description:
      'Cria um terminal da Oficina num projeto, opcionalmente ligado a uma demanda, para a pessoa (ou o Claude de lá) mexer no código. ' +
      'Você não edita arquivos: quando o pedido é mudar código, crie o terminal e devolva o link. pasta: caminho do projeto (veja resumo_projetos ou listar_terminais).',
    inputSchema: {
      type: 'object',
      properties: { pasta: { type: 'string' }, nome: { type: 'string' }, demanda: { type: 'string', description: 'id da demanda (o que vem depois de /demandas/ no link)' } },
      required: ['pasta'],
    },
    run: async (a, c) => {
      const pasta = str(a.pasta) ?? ''
      const { id } = await createTerminal(c.user, { folder: pasta, name: str(a.nome), demanda: str(a.demanda) })
      return `Terminal criado. Link para a pessoa abrir: /terminais?t=${id}`
    },
  },
]
