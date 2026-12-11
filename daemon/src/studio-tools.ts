import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { RUN_DIR } from './containers.ts'

// Ferramentas MCP que o studio serve aos agentes: o escopo (quem pede) vem do próprio socket, não do que o agente manda.
export const SERVER = 'studio'
export const BRIDGE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'mcp-bridge.mjs')

type Args = Record<string, unknown>
// Texto, ou { image } (PNG em base64) para quando a ferramenta devolve uma imagem.
export type ToolResult = string | { image: string }
export type Tool<C> = { name: string; description: string; inputSchema: object; run: (a: Args, c: C) => ToolResult | Promise<ToolResult> }

type Message = { jsonrpc: '2.0'; id?: number | string; method?: string; params?: Record<string, unknown>; token?: string }

async function handle<C>(m: Message, name: string, tools: Tool<C>[], c: C): Promise<unknown> {
  switch (m.method) {
    case 'initialize':
      return { protocolVersion: m.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name, version: '1.0.0' } }
    case 'ping':
      return {}
    case 'tools/list':
      return { tools: tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) }
    case 'tools/call': {
      const tool = tools.find((t) => t.name === m.params?.name)
      if (!tool) return { content: [{ type: 'text', text: `Ferramenta desconhecida: ${m.params?.name}` }], isError: true }
      try {
        const r = await tool.run((m.params?.arguments ?? {}) as Args, c)
        return { content: [typeof r === 'string' ? { type: 'text', text: r } : { type: 'image', data: r.image, mimeType: 'image/png' }] }
      } catch (err) {
        return { content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }], isError: true }
      }
    }
    default:
      throw Object.assign(new Error(`Método não suportado: ${m.method}`), { code: -32601 })
  }
}

// MCP por linhas JSON num socket Unix. authorize recebe a primeira mensagem de cada conexão
// (a ponte manda {token} antes de tudo quando tem um) e devolve o contexto, ou null para recusar.
export async function listenTools<C>(socket: string, name: string, tools: Tool<C>[], authorize: (first: Message) => C | null): Promise<net.Server> {
  const server = net.createServer((conn) => {
    let buf = ''
    let ctx: C | null | undefined
    conn.setEncoding('utf8')
    conn.on('error', () => {})
    const send = (o: object) => conn.writable && conn.write(JSON.stringify(o) + '\n')
    conn.on('data', (chunk) => {
      buf += chunk
      let nl: number
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim()
        buf = buf.slice(nl + 1)
        if (!line) continue
        let m: Message
        try {
          m = JSON.parse(line)
        } catch {
          send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'JSON inválido' } })
          continue
        }
        if (ctx === undefined) ctx = authorize(m)
        if (ctx === null) {
          send({ jsonrpc: '2.0', id: m.id ?? null, error: { code: -32001, message: 'Não autorizado: conecte de novo em Conexões → Claude Code' } })
          conn.end()
          return
        }
        // Sem id é notificação (ex.: notifications/initialized, ou o token): não tem resposta.
        if (m.id === undefined) continue
        const c = ctx
        handle(m, name, tools, c).then(
          (result) => send({ jsonrpc: '2.0', id: m.id, result }),
          (err: { code?: number; message?: string }) => send({ jsonrpc: '2.0', id: m.id, error: { code: err.code ?? -32603, message: err.message ?? 'Erro' } }),
        )
      }
    })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(socket, () => resolve())
  })
  return server
}

export type ToolServer = { socket: string; bridge: string; dir: string; close: () => void }

export async function serveTools<C>(key: string, tools: Tool<C>[], ctx: C): Promise<ToolServer> {
  // Uma pasta por conversa: é ela que entra no container do agente, sem expor os sockets das outras.
  const dir = path.join(RUN_DIR, `mcp-${key}`)
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const socket = path.join(dir, 'tools.sock')
  // A ponte vai junto do socket: o container do agente só enxerga caminhos da máquina, não os do daemon.
  const bridge = path.join(dir, 'mcp-bridge.mjs')
  fs.copyFileSync(BRIDGE, bridge)
  const server = await listenTools(socket, SERVER, tools, () => ctx)
  return {
    socket,
    bridge,
    dir,
    close: () => {
      server.close()
      fs.rmSync(dir, { recursive: true, force: true })
    },
  }
}
