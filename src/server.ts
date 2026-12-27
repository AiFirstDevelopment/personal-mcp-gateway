// The MCP side: one low-level server per client connection (a session), over stdio or local streamable HTTP. The
// low-level handlers let the gateway answer every tool name itself, so a call to an unlisted tool is still blocked and
// logged (R8, R10).
import { randomUUID, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { Server } from '@modelcontextprotocol/server'
import { serveStdio } from '@modelcontextprotocol/server/stdio'
import { NodeStreamableHTTPServerTransport, localhostHostValidation, localhostOriginValidation } from '@modelcontextprotocol/node'
import type { Gateway } from './gateway.js'

export function createMcpServer(gateway: Gateway, sessionId: string = randomUUID()): Server {
  gateway.session(sessionId)
  const server = new Server({ name: 'personal-mcp-gateway', version: '0.1.0' }, { capabilities: { tools: {} } })
  server.setRequestHandler('tools/list', async () => ({ tools: gateway.listTools() }))
  server.setRequestHandler('tools/call', async (req) => gateway.call(sessionId, req.params.name, req.params.arguments ?? {}))
  return server
}

export function serveGatewayStdio(gateway: Gateway) {
  return serveStdio(() => createMcpServer(gateway))
}

function tokenMatches(header: string | undefined, token: string): boolean {
  const given = Buffer.from(header?.startsWith('Bearer ') ? header.slice(7) : '')
  const want = Buffer.from(token)
  return given.length === want.length && timingSafeEqual(given, want)
}

/**
 * Local streamable HTTP on 127.0.0.1 only, with Host and Origin checks against DNS rebinding and a bearer token from
 * the config, since any local process could otherwise call it.
 */
export async function serveGatewayHttp(gateway: Gateway, port: number, token: string): Promise<{ url: string; close(): Promise<void> }> {
  const transports = new Map<string, NodeStreamableHTTPServerTransport>()
  const validHost = localhostHostValidation()
  const validOrigin = localhostOriginValidation()
  const http: HttpServer = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    if (!validHost(req, res) || !validOrigin(req, res)) return
    if (!tokenMatches(req.headers.authorization, token)) {
      res.writeHead(401, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: 'missing or wrong bearer token' }))
      return
    }
    const sid = req.headers['mcp-session-id']
    let transport = typeof sid === 'string' ? transports.get(sid) : undefined
    if (!transport) {
      if (typeof sid === 'string') {
        res.writeHead(404).end()
        return
      }
      const t: NodeStreamableHTTPServerTransport = new NodeStreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        onsessioninitialized: (id: string) => {
          transports.set(id, t)
        },
      } as ConstructorParameters<typeof NodeStreamableHTTPServerTransport>[0])
      t.onclose = () => {
        if (t.sessionId) transports.delete(t.sessionId)
      }
      transport = t
      await createMcpServerFor(gateway, t)
    }
    await transport.handleRequest(req, res)
  })
  await new Promise<void>((resolve) => http.listen(port, '127.0.0.1', resolve))
  return {
    url: `http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`,
    close: async () => {
      for (const t of transports.values()) await t.close()
      http.closeAllConnections()
      await new Promise<void>((resolve) => http.close(() => resolve()))
    },
  }
}

/** The session id is known only after initialization, so the server is bound to a placeholder session until then. */
async function createMcpServerFor(gateway: Gateway, t: NodeStreamableHTTPServerTransport): Promise<void> {
  const holder: { id?: string } = {}
  const server = new Server({ name: 'personal-mcp-gateway', version: '0.1.0' }, { capabilities: { tools: {} } })
  const sid = () => (holder.id ??= t.sessionId ?? randomUUID())
  server.setRequestHandler('tools/list', async () => ({ tools: gateway.listTools() }))
  server.setRequestHandler('tools/call', async (req) => gateway.call(sid(), req.params.name, req.params.arguments ?? {}))
  await server.connect(t)
}
