import fs from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify'
import websocket from '@fastify/websocket'
import type { AgentKind, ApiError, ChatAparte, ChatCommit, ChatMensagem, ChatPrefs, ChatRegra, ChatResposta, ChatWs, DavidDia, DemandaOrigem, DemandaPatch, DemandaPerson, DemandaQuery, EmailOutgoing, EmailRef, EmailServer, DavidWs, LousaSave, NewDemanda, NovaDavidConversa, NovaMemoria, NewTerminal, Health, NewTutorial, NewUser, TerminalIn, TerminalOut, TerminalPatch, UploadedImage, User } from '@studio/shared'
import * as auth from './auth.ts'
import { startBackups } from './backup.ts'
import { appleIaStatus, revisar } from './apple-ia.ts'
import * as conn from './connections.ts'
import { CONTAINERS, ensureImage, IMAGE } from './containers.ts'
import { HttpError } from './http-error.ts'
import * as images from './images.ts'
import * as notifications from './notifications.ts'
import * as demandas from './demandas/index.ts'
import * as chat from './chat.ts'
import * as voz from './voz.ts'
import * as claudeCode from './claude-code-mcp.ts'
import * as email from './email.ts'
import { nativelyViewable, quickLook } from './preview.ts'
import * as githubKanbans from './demandas/github.ts'
import * as openproject from './demandas/openproject.ts'
import { draftComment, draftDemanda } from './comment-draft.ts'
import * as lousas from './lousas.ts'
import * as memoria from './memoria.ts'
import * as david from './david.ts'
import * as terminals from './terminals.ts'
import * as sessions from './terminal-sessions.ts'
import * as oficina from './oficina.ts'
import * as tutorials from './tutorials.ts'
import * as usage from './usage.ts'
import * as uso from './uso.ts'
import * as push from './push.ts'
import { doApp } from './navegador.ts'
import * as navServidor from './navegador-servidor.ts'

const PORT = Number(process.env.STUDIO_PORT ?? 4700)
const HOST = process.env.STUDIO_HOST ?? '127.0.0.1'

// Atrás do Caddy o HTTPS termina nele; o cabeçalho X-Forwarded-Proto diz ao daemon para marcar o cookie como Secure.
const app = Fastify({ logger: { level: 'info' }, trustProxy: process.env.STUDIO_TRUST_PROXY === '1' })
await app.register(websocket)

app.setErrorHandler((err, _req, reply) => {
  if (err instanceof HttpError) {
    const body: ApiError = { error: err.message, reasons: err.reasons }
    return reply.status(err.status).send(body)
  }
  app.log.error(err)
  return reply.status(500).send({ error: err instanceof Error ? err.message : 'Erro interno' } satisfies ApiError)
})

declare module 'fastify' {
  interface FastifyRequest {
    user: User
  }
}

// Tudo exige sessão, menos o próprio login, o cadastro inicial e o aceite de convite.
app.addHook('onRequest', async (req) => {
  const url = req.url
  if (url === '/api/health' || url.startsWith('/api/auth/') || !(url.startsWith('/api/') || url.startsWith('/ws/'))) return
  const user = auth.sessionUser(req.headers.cookie)
  if (!user) throw new HttpError(401, 'Entre para continuar')
  req.user = user
  if (url.startsWith('/api/admin/') && !user.admin) throw new HttpError(403, 'Só o administrador pode fazer isso')
})

app.addHook('onResponse', async (req, reply) => {
  const nome = uso.ACOES[`${req.method} ${req.routeOptions.url}`]
  if (!nome || !req.user || reply.statusCode >= 400) return
  uso.contar(req.user, 'acao', nome)
  const body = req.body as { text?: unknown; images?: unknown[] } | undefined
  if (!req.url.startsWith('/api/chat')) return
  const cmd = typeof body?.text === 'string' && /^\/([\w:-]+)/.exec(body.text.trim())
  if (cmd) uso.contar(req.user, 'acao', `Comando /${cmd[1]}`)
  if (body?.images?.length) uso.contar(req.user, 'acao', 'Oficina: imagem na mensagem')
})

function agent(a: string): AgentKind {
  if (a !== 'claude' && a !== 'codex') throw new HttpError(404, 'Agente desconhecido')
  return a
}

const setCookie = (reply: FastifyReply, req: FastifyRequest, token: string | null) =>
  reply.header('set-cookie', auth.sessionCookie(token, req.protocol === 'https'))

app.get('/api/health', async (): Promise<Health> => ({ ok: true, version: '0.0.0' }))

app.get('/api/auth/state', async (req) => auth.authState(req.headers.cookie))
app.post<{ Body: NewUser & { setupCode?: string } }>('/api/auth/setup', async (req, reply) => {
  setCookie(reply, req, auth.setup(req.body, req.body?.setupCode))
  return { ok: true }
})
app.post<{ Body: { username: string; password: string; codigo?: string } }>('/api/auth/login', async (req, reply) => {
  setCookie(reply, req, auth.login(req.body.username, req.body.password, req.body.codigo))
  return { ok: true }
})
app.post('/api/auth/logout', async (req, reply) => {
  auth.endSession(req.headers.cookie)
  setCookie(reply, req, null)
  return { ok: true }
})
app.get<{ Params: { token: string } }>('/api/auth/invites/:token', async (req) => auth.checkInvite(req.params.token))
app.post<{ Params: { token: string }; Body: NewUser }>('/api/auth/invites/:token', async (req, reply) => {
  setCookie(reply, req, auth.acceptInvite(req.params.token, req.body))
  return { ok: true }
})

app.put<{ Body: { name: string; email: string } }>('/api/me', async (req) => {
  auth.updateProfile(req.user, req.body)
  return { ok: true }
})
app.put<{ Body: { current: string; password: string } }>('/api/me/password', async (req) => {
  auth.changePassword(req.user, req.headers.cookie, req.body.current, req.body.password)
  return { ok: true }
})

app.get('/api/admin/users', async () => auth.listUsers())
app.delete<{ Params: { id: string } }>('/api/admin/users/:id', async (req) => {
  auth.removeUser(req.user, req.params.id)
  return auth.listUsers()
})
app.get('/api/admin/invites', async () => auth.listInvites())
app.post('/api/admin/invites', async (req) => auth.createInvite(req.user))
app.delete<{ Params: { id: string } }>('/api/admin/invites/:id', async (req) => {
  auth.revokeInvite(req.params.id)
  return auth.listInvites()
})

app.get('/api/me/connections', async (req) => conn.connections(req.user))
app.get('/api/me/2fa', async (req) => auth.doisFatores(req.user))
app.get('/api/push/chave', async () => push.chavePublica())
app.get<{ Querystring: { endpoint: string } }>('/api/push/inscrito', async (req) => push.inscrito(req.user, req.query.endpoint))
app.post<{ Body: { inscricao: { endpoint: string; keys: { p256dh: string; auth: string } }; aparelho?: string } }>('/api/push/inscrever', async (req) => {
  push.inscrever(req.user, req.body?.inscricao, req.body?.aparelho ?? '')
  return { ok: true }
})
app.post<{ Body: { endpoint: string } }>('/api/push/sair', async (req) => {
  push.sair(req.user, req.body?.endpoint)
  return { ok: true }
})
app.post('/api/me/2fa/iniciar', async (req) => auth.iniciarDoisFatores(req.user))
app.post<{ Body: { codigo: string } }>('/api/me/2fa/confirmar', async (req) => {
  auth.confirmarDoisFatores(req.user, req.body?.codigo)
  return { ok: true }
})
app.post<{ Body: { senha: string; codigo: string } }>('/api/me/2fa/desligar', async (req) => {
  auth.desligarDoisFatores(req.user, req.body?.senha, req.body?.codigo)
  return { ok: true }
})
app.get('/api/me/apple-ia', async () => appleIaStatus())
app.post<{ Body: { texto?: string } }>('/api/apple-ia/revisar', async (req) => ({ texto: await revisar(req.body?.texto ?? '') }))
app.get('/api/me/usage', async (req) => usage.usage(req.user))
app.get<{ Querystring: { dias?: string } }>('/api/uso', async (req) => uso.resumo(req.user, Number(req.query.dias) || 0))
app.post<{ Body: { tipo: string; nome: string } }>('/api/uso', async (req) => {
  uso.contarDaTela(req.user, req.body?.tipo, req.body?.nome)
  return { ok: true }
})
app.post<{ Params: { agent: AgentKind } }>('/api/me/agents/:agent/login', async (req) => {
  await conn.startLogin(req.user, agent(req.params.agent))
  return conn.agentStatus(req.user, req.params.agent)
})
app.get<{ Params: { agent: AgentKind } }>('/api/me/agents/:agent/models', async (req) => conn.agentModels(req.user, agent(req.params.agent)))
app.post<{ Body: { code: string } }>('/api/me/agents/claude/code', async (req) => {
  await conn.submitClaudeCode(req.user, req.body.code)
  return conn.agentStatus(req.user, 'claude')
})
app.post<{ Params: { agent: AgentKind } }>('/api/me/agents/:agent/login/cancel', async (req) => {
  conn.cancelLogin(req.user, agent(req.params.agent))
  return { ok: true }
})
app.post<{ Params: { agent: AgentKind }; Body: { key: string } }>('/api/me/agents/:agent/api-key', async (req) => {
  await conn.saveApiKey(req.user, agent(req.params.agent), req.body.key)
  return conn.agentStatus(req.user, req.params.agent)
})
app.post<{ Params: { agent: AgentKind } }>('/api/me/agents/:agent/logout', async (req) => {
  await conn.logout(req.user, agent(req.params.agent))
  return conn.agentStatus(req.user, req.params.agent)
})
app.put<{ Body: { token: string } }>('/api/me/github', async (req) => {
  await conn.saveGithubToken(req.user, req.body.token)
  return conn.githubStatus(req.user)
})
app.delete('/api/me/github', async (req) => {
  conn.removeGithubToken(req.user)
  return conn.githubStatus(req.user)
})
app.get('/api/me/claude-code', async (req) => claudeCode.claudeCodeStatus(req.user))
app.post('/api/me/claude-code', async (req) => claudeCode.connect(req.user))
app.delete('/api/me/claude-code', async (req) => claudeCode.disconnect(req.user))
app.get('/api/me/openproject', async (req) => openproject.openprojectStatus(req.user))
app.put<{ Body: { url: string; token: string } }>('/api/me/openproject', async (req) => {
  await openproject.saveOpenProject(req.user, req.body ?? {})
  return openproject.openprojectStatus(req.user)
})
app.delete('/api/me/openproject', async (req) => {
  openproject.removeOpenProject(req.user)
  return openproject.openprojectStatus(req.user)
})

app.get('/api/me/github/kanbans', async (req) => githubKanbans.listKanbans(req.user))
app.put<{ Body: { ids: string[] } }>('/api/me/github/kanbans', async (req) => githubKanbans.saveKanbans(req.user, req.body?.ids ?? []))

app.get<{ Querystring: { origem?: DemandaOrigem } }>('/api/demandas/meta', async (req) => demandas.demandasMeta(req.user, req.query.origem))
app.get<{ Querystring: DemandaQuery }>('/api/demandas', async (req) => demandas.listDemandas(req.user, req.query))
// Criar só existe nos kanbans do GitHub.
app.get('/api/demandas/nova/opcoes', async (req) => githubKanbans.createOptions(req.user))
app.post<{ Body: { kanban: string; repo: string | null; idea: string } }>('/api/demandas/nova/rascunho', async (req) => draftDemanda(req.user, req.body))
app.post<{ Body: NewDemanda }>('/api/demandas', async (req) => githubKanbans.createDemanda(req.user, req.body))
app.get<{ Params: { id: string } }>('/api/demandas/:id', async (req) => demandas.getDemanda(req.user, req.params.id))
app.get('/api/demandas/ativas', async () => Object.fromEntries(sessions.openTerminalDemandas().map((d) => [d, ['terminal aberto']])))
app.get('/api/terminal/aparencia', async () => terminals.itermLook())
app.get('/api/terminais', async (req) => sessions.listTerminals(req.user))
app.get('/api/terminais/pastas', async (req) => sessions.recentFolders(req.user))
app.post<{ Body: NewTerminal }>('/api/terminais', async (req) => sessions.createTerminal(req.user, req.body))
app.patch<{ Params: { id: string }; Body: TerminalPatch }>('/api/terminais/:id', async (req) => {
  await sessions.updateTerminal(req.user, req.params.id, req.body ?? {})
  return { ok: true }
})
app.post<{ Params: { id: string } }>('/api/terminais/:id/encerrar', async (req) => {
  sessions.stopTerminal(req.user, req.params.id)
  return { ok: true }
})
app.get<{ Params: { id: string } }>('/api/terminais/:id/remoto', async (req) => terminals.remoteState(sessions.terminalKey(req.user, req.params.id)))
app.post<{ Params: { id: string }; Body: { on: boolean } }>('/api/terminais/:id/remoto', async (req) => terminals.setRemote(sessions.terminalKey(req.user, req.params.id), !!req.body?.on))
app.post<{ Body: { folder: string } }>('/api/terminais/pastas', async (req) => sessions.addFolder(req.user, req.body.folder ?? ''))

type ComId = { Params: { id: string } }
type DaPasta = { Querystring: { folder: string; q?: string; id?: string } }
app.post<{ Body: ChatMensagem & NewTerminal }>('/api/chat', async (req) => {
  const { id } = await sessions.createTerminal(req.user, req.body)
  await chat.enviar(req.user, id, req.body)
  return { id }
})
app.get<DaPasta>('/api/chat/capacidades', async (req) => chat.capacidades(req.user, req.query.folder))
app.get<DaPasta>('/api/chat/ferramentas', async (req) => chat.ferramentas(req.user, req.query.folder, req.query.id))
app.post<{ Body: { folder: string; id?: string; name: string } }>('/api/chat/ferramentas/conectar', async (req) => {
  await chat.conectarFerramenta(req.user, req.body.folder, req.body.name, req.body.id)
  return { ok: true }
})
app.get<DaPasta>('/api/chat/regras', async (req) => chat.regras(req.user, req.query.folder))
app.post<{ Body: ChatRegra & { folder: string } }>('/api/chat/regras/tirar', async (req) => chat.tirarRegra(req.user, req.body.folder, req.body))
app.get<DaPasta>('/api/chat/arquivos', async (req) => chat.arquivos(req.user, req.query.folder, req.query.q ?? ''))
app.post<{ Body: { name: string; data: string } }>('/api/chat/anexos', { bodyLimit: 40 * 1024 * 1024 }, async (req) => chat.anexar(req.body?.name, req.body?.data))
app.post('/api/voz/preparar', async () => voz.preparar())
app.get<{ Querystring: { folder?: string } }>('/api/voz/vocabulario', async (req) => ({ texto: voz.vocabulario(chat.nomes(req.user, req.query.folder ?? '')) }))
app.post<{ Body: { data: string; folder: string } }>('/api/voz/transcrever', { bodyLimit: 40 * 1024 * 1024 }, async (req) => voz.transcrever(req.body?.data, chat.nomes(req.user, req.body?.folder)))
app.get<DaPasta>('/api/chat/busca', async (req) => chat.buscar(req.user, req.query.folder, req.query.q ?? ''))
app.get<DaPasta>('/api/chat/minhas', async (req) => chat.minhasMensagens(req.user, req.query.folder, req.query.id))
app.get<DaPasta>('/api/chat/caminho', async (req) => chat.caminho(req.user, req.query.folder, req.query.q ?? ''))
app.get<ComId>('/api/chat/:id/historico', async (req) => chat.historico(req.user, req.params.id))
app.post<ComId & { Body: ChatMensagem }>('/api/chat/:id/mensagens', async (req) => {
  await chat.enviar(req.user, req.params.id, req.body)
  return { ok: true }
})
app.post<ComId & { Body: ChatResposta & { pergunta: string } }>('/api/chat/:id/responder', async (req) => {
  sessions.terminalKey(req.user, req.params.id)
  chat.responder(req.params.id, req.body.pergunta, req.body)
  return { ok: true }
})
app.post<ComId>('/api/chat/:id/parar', async (req) => {
  sessions.terminalKey(req.user, req.params.id)
  await chat.parar(req.params.id)
  return { ok: true }
})
app.post<ComId>('/api/chat/:id/fila/enviar', async (req) => {
  sessions.terminalKey(req.user, req.params.id)
  await chat.enviarJa(req.params.id)
  return { ok: true }
})
app.delete<{ Params: { id: string; item: string } }>('/api/chat/:id/fila/:item', async (req) => {
  sessions.terminalKey(req.user, req.params.id)
  return chat.tirarDaFila(req.user, req.params.id, req.params.item)
})
app.post<ComId>('/api/chat/:id/segundo-plano', async (req) => {
  sessions.terminalKey(req.user, req.params.id)
  return { ok: await chat.segundoPlano(req.params.id) }
})
app.get<{ Params: { id: string; item: string } }>('/api/chat/:id/tarefas/:item', async (req) => {
  sessions.terminalKey(req.user, req.params.id)
  return chat.saidaDaTarefa(req.params.id, req.params.item)
})
app.delete<{ Params: { id: string; item: string } }>('/api/chat/:id/tarefas/:item', async (req) => {
  sessions.terminalKey(req.user, req.params.id)
  await chat.pararTarefa(req.params.id, req.params.item)
  return { ok: true }
})
app.post<ComId & { Body: { pergunta: string; antes: ChatAparte[] } }>('/api/chat/:id/aparte', async (req) => chat.aparte(req.user, req.params.id, req.body.pergunta, req.body.antes ?? []))
app.put<ComId & { Body: ChatPrefs }>('/api/chat/:id/prefs', async (req) => {
  sessions.terminalKey(req.user, req.params.id)
  await chat.ajustar(req.user, req.params.id, req.body)
  return { ok: true }
})
app.post<ComId>('/api/chat/:id/guardar', async (req) => {
  sessions.terminalKey(req.user, req.params.id)
  chat.guardar(req.params.id)
  return { ok: true }
})
app.post<ComId & { Body: { mensagem: string; arquivos: boolean } }>('/api/chat/:id/voltar', async (req) => chat.voltar(req.user, req.params.id, req.body.mensagem, !!req.body.arquivos))
app.post<ComId>('/api/chat/:id/outro', async (req) => chat.outroTema(req.user, req.params.id))
// Sai do terminal para continuar a mesma conversa no chat.
app.post<ComId>('/api/chat/:id/assumir', async (req) => {
  await sessions.sairDoTerminal(req.user, req.params.id)
  return { ok: true }
})
app.get<ComId & { Querystring: { todas?: string } }>('/api/chat/:id/alteracoes', async (req) => chat.alteracoes(req.user, req.params.id, !!req.query.todas))
app.post<ComId & { Body: ChatCommit }>('/api/chat/:id/commit', async (req) => chat.commit(req.user, req.params.id, req.body))
app.get<ComId>('/ws/chat/:id', { websocket: true }, (socket, req) => {
  try {
    socket.on('close', chat.assinar(req.user, req.params.id, (m) => socket.send(JSON.stringify(m satisfies ChatWs))))
    // A tela manda 1 ou 0 conforme aparece ou se esconde.
    if (req.headers['user-agent']?.includes('Electron')) return
    socket.on('message', (d: Buffer) => chat.olhar(req.params.id, socket, String(d) === '1'))
    socket.on('close', () => chat.olhar(req.params.id, socket, false))
  } catch {
    socket.close(4404, 'Tema não encontrado')
  }
})
type OficinaReq = { Params: { id: string }; Querystring: { path?: string; q?: string } }
app.get<OficinaReq>('/api/terminais/:id/arquivos', async (req) => oficina.listDir(req.user, req.params.id, req.query.path))
app.post<{ Params: { id: string }; Body: { path: string; dir?: boolean } }>('/api/terminais/:id/arquivos', async (req) => {
  oficina.create(req.user, req.params.id, req.body.path ?? '', !!req.body.dir)
  return { ok: true }
})
app.post<{ Params: { id: string }; Body: { path: string; name: string } }>('/api/terminais/:id/arquivos/renomear', async (req) => {
  oficina.rename(req.user, req.params.id, req.body.path ?? '', req.body.name ?? '')
  return { ok: true }
})
app.delete<OficinaReq>('/api/terminais/:id/arquivos', async (req) => {
  oficina.remove(req.user, req.params.id, req.query.path ?? '')
  return { ok: true }
})
app.get<OficinaReq>('/api/terminais/:id/arquivos/busca', async (req) => oficina.search(req.user, req.params.id, req.query.q ?? ''))
app.get<OficinaReq>('/api/terminais/:id/arquivo', async (req) => oficina.readFile(req.user, req.params.id, req.query.path ?? ''))
app.get<OficinaReq>('/api/terminais/:id/arquivo/versao', async (req) => oficina.fileVersion(req.user, req.params.id, req.query.path ?? ''))
app.put<{ Params: { id: string }; Body: { path: string; content: string; mtime?: number } }>('/api/terminais/:id/arquivo', async (req) =>
  oficina.writeFile(req.user, req.params.id, req.body.path ?? '', req.body.content ?? '', req.body.mtime),
)
app.get<OficinaReq>('/api/terminais/:id/alteracoes', async (req) => oficina.changes(req.user, req.params.id))
app.post<{ Params: { id: string }; Body: { repo?: string; arquivos?: string[] } }>('/api/terminais/:id/alteracoes/commit', async (req) =>
  oficina.commitSugerido(req.user, req.params.id, req.body?.repo ?? '', req.body?.arquivos),
)
app.get<OficinaReq>('/api/terminais/:id/alteracoes/resumo', async (req) => oficina.changesSummary(req.user, req.params.id))
app.get<OficinaReq>('/api/terminais/:id/contexto', async (req) => oficina.context(req.user, req.params.id))
app.get<OficinaReq>('/api/terminais/:id/contexto/detalhes', async (req) => oficina.contextDetail(req.user, req.params.id))
app.get<OficinaReq>('/api/terminais/:id/instrucoes', async (req) => oficina.instructions(req.user, req.params.id))
app.get<OficinaReq>('/api/terminais/:id/memorias', async (req) => oficina.memories(req.user, req.params.id))
app.delete<OficinaReq>('/api/terminais/:id/memorias', async (req) => {
  oficina.deleteMemory(req.user, req.params.id, req.query.path ?? '')
  return { ok: true }
})
app.get<{ Params: { id: string } }>('/api/demandas/:id/opcoes', async (req) => demandas.demandaEditOptions(req.user, req.params.id))
app.patch<{ Params: { id: string }; Body: DemandaPatch }>('/api/demandas/:id', async (req) => demandas.updateDemanda(req.user, req.params.id, req.body))
app.post<{ Params: { id: string }; Body: { hint?: string } }>('/api/demandas/:id/rascunho', async (req) => ({ text: await draftComment(req.user, req.params.id, req.body?.hint ?? '') }))
app.get<{ Params: { id: string } }>('/api/demandas/:id/pessoas', async (req) => demandas.demandaPeople(req.user, req.params.id))
app.post<{ Params: { id: string }; Body: { text: string; mentions?: DemandaPerson[] } }>('/api/demandas/:id/comentarios', async (req) =>
  demandas.commentDemanda(req.user, req.params.id, req.body.text ?? '', req.body.mentions ?? []),
)
app.patch<{ Params: { id: string; activityId: string }; Body: { text: string; mentions?: DemandaPerson[] } }>('/api/demandas/:id/comentarios/:activityId', async (req) =>
  demandas.editDemandaComment(req.user, req.params.id, req.params.activityId, req.body?.text ?? '', req.body?.mentions ?? []),
)
app.post<{ Params: { id: string }; Body: { fileName: string; contentType: string; data: string } }>('/api/demandas/:id/anexos', { bodyLimit: 40 * 1024 * 1024 }, async (req) =>
  demandas.attachToDemanda(req.user, req.params.id, req.body),
)
app.post<{ Params: { id: string }; Body: { watch: boolean } }>('/api/demandas/:id/observar', async (req) => demandas.watchDemanda(req.user, req.params.id, !!req.body.watch))
app.get<{ Params: { id: string }; Querystring: { baixar?: string } }>('/api/demandas/anexos/:id', async (req, reply) => {
  const res = await openproject.downloadAttachment(req.user, req.params.id)
  for (const h of ['content-type', 'content-length']) {
    const v = res.headers.get(h)
    if (v) reply.header(h, v)
  }
  // O OpenProject manda "attachment", que dentro do visualizador vira download em vez de abrir.
  const disposition = res.headers.get('content-disposition') ?? ''
  reply.header('content-disposition', req.query.baixar ? disposition || 'attachment' : disposition.replace(/^attachment/i, 'inline') || 'inline')
  // Anexo de terceiros aberto na origem do studio: HTML e afins rodam isolados, sem script.
  const type = res.headers.get('content-type') ?? ''
  if (!/^(image\/|application\/pdf)/.test(type)) reply.header('content-security-policy', "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'")
  return reply.header('cache-control', 'private, max-age=3600').send(Readable.fromWeb(res.body as never))
})

type Pasta = { Querystring: { conta?: string; pasta: string } }
const conta = (req: { user: User; query: unknown }) => email.account(req.user, (req.query as { conta?: string }).conta)
app.get('/api/me/email', async (req) => email.emailStatus(req.user))
app.put<{ Body: { address: string; password: string; imap?: EmailServer; smtp?: EmailServer } }>('/api/me/email', async (req) => {
  await email.saveEmail(req.user, req.body ?? {})
  return email.emailStatus(req.user)
})
app.delete<{ Params: { id: string } }>('/api/me/email/:id', async (req) => {
  email.removeEmail(req.user, req.params.id)
  return email.emailStatus(req.user)
})
app.post('/api/me/email/microsoft', async (req) => email.startMicrosoft(req.user))
app.delete('/api/me/email/microsoft', async (req) => {
  email.cancelMicrosoft(req.user)
  return email.emailStatus(req.user)
})
app.get('/api/email/nao-lidos', async (req) => ({ unread: email.inboxUnread(req.user.id) }))
app.get<{ Querystring: { conta?: string } }>('/api/email/pastas', async (req) => email.listFolders(conta(req)))
app.get<{ Querystring: { conta?: string; pasta: string; pagina?: string; q?: string } }>('/api/email/mensagens', async (req) => email.listMessages(conta(req), req.query))
app.get<Pasta & { Params: { uid: string } }>('/api/email/mensagens/:uid', async (req) => email.getMessage(conta(req), req.query.pasta, req.params.uid))
app.patch<Pasta & { Params: { uid: string }; Body: { seen?: boolean; flagged?: boolean } }>('/api/email/mensagens/:uid', async (req) => {
  await email.updateMessage(conta(req), req.query.pasta, req.params.uid, req.body ?? {})
  return { ok: true }
})
app.delete<Pasta & { Params: { uid: string } }>('/api/email/mensagens/:uid', async (req) => {
  await email.deleteMessage(conta(req), req.query.pasta, req.params.uid)
  return { ok: true }
})
app.get<{ Params: { uid: string; index: string }; Querystring: { conta?: string; pasta: string; baixar?: string; previa?: string } }>('/api/email/mensagens/:uid/anexos/:index', async (req, reply) => {
  const a = await email.getAttachment(conta(req), req.query.pasta, req.params.uid, Number(req.params.index))
  // Word, Excel, PowerPoint e afins: o Quick Look converte para a tela poder mostrar.
  const shown = req.query.previa && !nativelyViewable(a.contentType) ? await quickLook(a.content, a.fileName) : a
  reply.header('content-type', shown.contentType)
  reply.header('content-disposition', `${req.query.baixar ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(a.fileName)}`)
  // Anexo de terceiros aberto na origem do studio: roda isolado, sem acesso à sessão nem à rede.
  if (!/^(image\/|application\/pdf|audio\/|video\/)/.test(shown.contentType))
    reply.header('content-security-policy', "sandbox allow-scripts; default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'")
  return reply.header('cache-control', 'private, max-age=3600').send(shown.content)
})
app.post<{ Body: EmailOutgoing }>('/api/email/enviar', { bodyLimit: 40 * 1024 * 1024 }, async (req) => {
  await email.sendMessage(req.user, email.account(req.user, req.body?.conta), req.body)
  return { ok: true }
})
app.post<{ Body: { conta?: string; pasta: string; uid: number; history?: email.EmailChatTurn[]; question?: string } }>('/api/email/ia', async (req) =>
  email.askEmail(req.user, email.account(req.user, req.body?.conta), req.body),
)
app.post<{ Body: { conta?: string; hint?: string; subject?: string; reply?: EmailRef; forward?: EmailRef } }>('/api/email/rascunho', async (req) =>
  email.draftEmail(req.user, email.account(req.user, req.body?.conta), req.body ?? {}),
)

app.get('/api/david', async (req) => david.listConversas(req.user))
app.get('/api/david/dia', async (req) => david.dia(req.user))
app.post<{ Body: DavidDia }>('/api/david/dia/resumo', async (req) => david.resumoDoDia(req.user, req.body))
app.post<{ Body: NovaDavidConversa }>('/api/david', async (req) => david.createConversa(req.user, req.body ?? { text: '', model: '' }))
app.post<{ Params: { id: string }; Body: { text: string; images?: string[] } }>('/api/david/:id/mensagens', async (req) => {
  david.sendMessage(req.user, req.params.id, req.body?.text, req.body?.images)
  return { ok: true }
})
app.post<{ Params: { id: string } }>('/api/david/:id/parar', async (req) => {
  await david.stopConversa(req.user, req.params.id)
  return { ok: true }
})
app.delete<{ Params: { id: string } }>('/api/david/:id', async (req) => {
  david.deleteConversa(req.user, req.params.id)
  return { ok: true }
})
// Manda o histórico gravado e depois os eventos novos, no mesmo tick: nada cai entre a leitura e a inscrição.
app.get<{ Params: { id: string } }>('/ws/david/:id', { websocket: true }, (socket, req) => {
  const send = (m: DavidWs) => socket.send(JSON.stringify(m))
  let conversa
  try {
    conversa = david.getConversa(req.user, req.params.id)
  } catch {
    return socket.close(4404, 'Conversa não encontrada')
  }
  send({ kind: 'conversa', conversa })
  for (const evento of david.listEventos(conversa.id)) send({ kind: 'evento', evento })
  const off = david.subscribe(conversa.id, send)
  socket.on('close', off)
})

app.get('/api/memorias', async (req) => memoria.listMemorias(req.user.id))
app.post<{ Body: NovaMemoria }>('/api/memorias', async (req) => memoria.createMemoria(req.user.id, req.body ?? {}, 'você'))
app.patch<{ Params: { id: string }; Body: Partial<NovaMemoria> }>('/api/memorias/:id', async (req) => memoria.updateMemoria(req.user.id, req.params.id, req.body ?? {}))
app.delete<{ Params: { id: string } }>('/api/memorias/:id', async (req) => {
  memoria.deleteMemoria(req.user.id, req.params.id)
  return { ok: true }
})

app.get('/api/lousas', async (req) => lousas.listLousas(req.user.id))
app.get('/api/lousas/pendentes', async (req) => lousas.pendingLousas(req.user.id))
app.post<{ Body: { name?: string } }>('/api/lousas', async (req) => lousas.createLousa(req.user.id, req.body?.name ?? ''))
app.get<{ Params: { id: string } }>('/api/lousas/:id', async (req) => lousas.getLousa(req.user.id, req.params.id))
app.put<{ Params: { id: string }; Body: LousaSave }>('/api/lousas/:id', async (req) => lousas.saveLousa(req.user.id, req.params.id, req.body))
app.patch<{ Params: { id: string }; Body: { name: string } }>('/api/lousas/:id', async (req) => lousas.renameLousa(req.user.id, req.params.id, req.body?.name ?? ''))
app.delete<{ Params: { id: string } }>('/api/lousas/:id', async (req) => {
  lousas.deleteLousa(req.user.id, req.params.id)
  return { ok: true }
})
app.post<{ Params: { id: string }; Body: LousaSave }>('/api/lousas/:id/aplicar', async (req) => lousas.applyOps(req.user.id, req.params.id, req.body))
app.post<{ Params: { id: string }; Body: { text: string } }>('/api/lousas/:id/ia', async (req) => lousas.draw(req.user, req.params.id, req.body?.text ?? ''))

app.get('/api/tutoriais', async () => tutorials.listTutorials())
app.post<{ Body: NewTutorial }>('/api/tutoriais', async (req) => tutorials.createTutorial(req.body ?? {}, req.user))
app.get<{ Params: { id: string } }>('/api/tutoriais/:id', async (req) => tutorials.getTutorial(req.params.id))
app.delete<{ Params: { id: string } }>('/api/tutoriais/:id', async (req) => {
  tutorials.deleteTutorial(req.params.id, req.user)
  return { ok: true }
})
app.put<{ Params: { id: string; n: string }; Body: { image: string | null } }>('/api/tutoriais/:id/prints/:n', async (req) =>
  tutorials.setShot(req.params.id, Number(req.params.n), req.body?.image ?? null, req.user),
)
app.post<{ Params: { id: string } }>('/api/tutoriais/:id/gerar', async (req) => tutorials.generate(req.params.id, req.user))
app.post<{ Params: { id: string }; Body: { text: string } }>('/api/tutoriais/:id/ajuste', async (req) => tutorials.adjust(req.params.id, req.body?.text ?? '', req.user))
app.post<{ Params: { id: string } }>('/api/tutoriais/:id/anexar', async (req) => tutorials.attachToDemanda(req.params.id, req.user))
app.get<{ Params: { id: string }; Querystring: { baixar?: string } }>('/api/tutoriais/:id/documento', async (req, reply) => {
  const { html, fileName } = tutorials.tutorialDocument(req.params.id)
  if (req.query.baixar) reply.header('content-disposition', `attachment; filename="${fileName}"`)
  // Aberto direto no studio, roda isolado da origem dele, sem script.
  reply.header('content-security-policy', "sandbox allow-modals allow-popups allow-popups-to-escape-sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'")
  return reply.type('text/html; charset=utf-8').header('cache-control', 'no-store').send(html)
})

app.get<{ Params: { id: string } }>('/api/tutoriais/:id/pdf', async (req, reply) => {
  const { pdf, fileName } = await tutorials.tutorialPdf(req.params.id)
  return reply.type('application/pdf').header('content-disposition', `attachment; filename="${fileName}"`).header('cache-control', 'no-store').send(pdf)
})

app.get('/api/notifications', async (req) => notifications.listNotifications(req.user.id))
app.post<{ Body: { ids?: string[] } }>('/api/notifications/read', async (req) => {
  const external = notifications.markRead(req.user.id, req.body?.ids)
  for (const source of new Set(external.map((n) => n.source))) {
    const ids = external.filter((n) => n.source === source).map((n) => n.externalId)
    ;(source === 'email' ? email.markSeen(req.user, ids) : demandas.markNotificationsRead(req.user, source, ids)).catch((e) => req.log.warn(`Não marcou como lida em ${source}: ${e.message}`))
  }
  return notifications.listNotifications(req.user.id)
})
// Navegador da VPS ao vivo na tela; dentro do app do Mac quem mostra é o próprio app.
app.get('/ws/navegador', { websocket: true }, (socket) => {
  if (doApp) return socket.close(4409, 'O navegador é o do app do Mac')
  const t = navServidor.conectarTela((m) => socket.readyState === socket.OPEN && socket.send(JSON.stringify(m)))
  socket.on('message', (raw: Buffer) => {
    try {
      t.receber(JSON.parse(String(raw)))
    } catch {}
  })
  socket.on('close', t.sair)
})
app.get('/ws/notifications', { websocket: true }, (socket, req) => {
  const off = notifications.subscribe(req.user.id, (m) => socket.send(JSON.stringify(m)))
  socket.on('close', off)
})

// A imagem vai em base64 no JSON; 5 MB viram cerca de 6,7 MB.
app.post<{ Body: { mediaType: string; data: string } }>('/api/images', { bodyLimit: 8 * 1024 * 1024 }, async (req): Promise<UploadedImage> => ({
  id: images.saveImage(req.body?.mediaType, req.body?.data),
}))
// O id não muda de conteúdo, então o navegador pode guardar.
app.get<{ Params: { id: string } }>('/api/images/:id', async (req, reply) => {
  const file = images.imagePath(req.params.id)
  return reply.type(images.mediaTypeOf(req.params.id)).header('cache-control', 'private, max-age=31536000, immutable').send(fs.createReadStream(file))
})

// ?id= é um terminal da Oficina.
// O listener de mensagens entra antes do await: o que chegar enquanto o terminal abre não se perde.
app.get<{ Querystring: { id?: string; cols?: string; rows?: string } }>('/ws/terminal', { websocket: true }, async (socket, req) => {
  const send = (m: TerminalOut) => socket.readyState === socket.OPEN && socket.send(JSON.stringify(m))
  const size = { cols: Number(req.query.cols) || 120, rows: Number(req.query.rows) || 32 }
  let key: string | null = null
  const early: TerminalIn[] = []
  const handle = (m: TerminalIn) => {
    if (m.type === 'input') {
      terminals.write(key!, m.data)
      if (req.query.id) sessions.responder(req.query.id)
    }
    else if (m.type === 'resize') terminals.resize(key!, m)
    else if (m.type === 'kill') terminals.kill(key!)
  }
  socket.on('message', (raw: Buffer) => {
    let m: TerminalIn
    try {
      m = JSON.parse(String(raw))
    } catch {
      return
    }
    if (key) handle(m)
    else early.push(m)
  })
  let off = () => {}
  socket.on('close', () => off())
  try {
    const { id } = req.query
    if (id) {
      key = await sessions.startTerminal(req.user, id, size)
      uso.contar(req.user, 'acao', 'Oficina: abrir no terminal')
    }
    else throw new HttpError(400, 'Diga o terminal')
  } catch (err) {
    send({ type: 'error', message: err instanceof Error ? err.message : 'Falha ao abrir o terminal' })
    return socket.close()
  }
  if (socket.readyState !== socket.OPEN) return
  off = terminals.attach(key, send, size)
  for (const m of early) handle(m)
})

// No app do Mac não há Caddy: o próprio daemon entrega a tela já compilada.
const UI_DIR = process.env.STUDIO_UI_DIR
if (UI_DIR) {
  const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.json': 'application/json', '.webmanifest': 'application/manifest+json' }
  app.get('/*', async (req, reply) => {
    if (req.url.startsWith('/api/') || req.url.startsWith('/ws/')) throw new HttpError(404, 'Não encontrado')
    const rel = path.normalize(decodeURIComponent(req.url.split('?')[0])).replace(/^(\.\.[/\\])+/, '')
    let file = path.join(UI_DIR, rel)
    // Rotas da tela (ex.: /demandas/891) caem no index.html.
    if (!file.startsWith(UI_DIR) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(UI_DIR, 'index.html')
    // Só o que o Vite gera em /assets tem hash no nome; o resto (manifesto, ícones) pode mudar sem trocar de nome.
    const fixo = rel.startsWith('/assets/')
    reply.header('content-type', TYPES[path.extname(file)] ?? 'application/octet-stream').header('cache-control', fixo ? 'public, max-age=31536000, immutable' : 'no-cache')
    return reply.send(fs.createReadStream(file))
  })
}

// Só localhost: o daemon roda comandos na máquina; expor fica para a instalação em servidor.
if (CONTAINERS) {
  console.log(`Preparando a imagem do agente (${IMAGE})…`)
  await ensureImage()
}
await claudeCode.serve()
await app.listen({ port: PORT, host: HOST })
startBackups()
demandas.startNotificationPolling()
email.startWatching()
