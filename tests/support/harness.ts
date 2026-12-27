// Starts the fake Google servers and a gateway in front of them, and connects the official MCP client to the gateway
// over local streamable HTTP. Every rule's cases run through this: a real client, a real transport, the real gateway.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { parseConfig, type Config } from '../../src/config.js'
import { startGateway, type RunningGateway } from '../../src/app.js'
import { serveGatewayHttp } from '../../src/server.js'
import { FakeGoogle } from '../../src/connectors/fake/server.js'
import { SEED_SECRET, USER } from '../../src/connectors/fake/seed.js'
import { TOOL_NAMES } from '../../src/tools.js'
import type { LogLine } from '../../src/log/audit.js'

export const TOKEN = 'test-token-0123456789abcdef0123456789abcdef'

export function testConfig(baseUrl: string, overrides: Partial<Config> = {}): Config {
  return parseConfig({
    user: USER,
    contacts: ['alice@example.com', 'bob@example.com', 'carol@example.com'],
    tools: TOOL_NAMES,
    labels: ['INBOX', 'Receipts'],
    folders: ['projects', 'shared', 'finance'],
    calendars: ['primary'],
    accountPatterns: ['\\b00\\d{8}\\b'],
    secrets: [SEED_SECRET, 'hunter2-correct-horse'],
    dataDir: mkdtempSync(join(tmpdir(), 'gateway-data-')),
    backend: { kind: 'fake', baseUrl },
    http: { port: 0, token: TOKEN },
    approval: { port: 0 },
    ...overrides,
  })
}

export interface TestGateway {
  client: Client
  fake: FakeGoogle
  running: RunningGateway
  config: Config
  url: string
  /** Calls a tool and returns its first text block and whether it was an error. */
  call(name: string, args?: Record<string, unknown>, client?: Client): Promise<{ text: string; isError: boolean; json(): any }>
  log(): LogLine[]
  /** A second client: a new session on the same gateway. */
  connect(): Promise<Client>
  close(): Promise<void>
}

export async function startTestGateway(overrides: Partial<Config> = {}, opts: Parameters<typeof startGateway>[1] = {}): Promise<TestGateway> {
  const fake = new FakeGoogle()
  const baseUrl = await fake.start()
  const config = testConfig(baseUrl, overrides)
  const running = await startGateway(config, opts)
  const http = await serveGatewayHttp(running.gateway, 0, TOKEN)
  const clients: Client[] = []
  const connect = async () => {
    const c = new Client({ name: 'gateway-test', version: '1.0.0' })
    await c.connect(new StreamableHTTPClientTransport(new URL(http.url), { requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } } }))
    clients.push(c)
    return c
  }
  const client = await connect()
  return {
    client,
    fake,
    running,
    config,
    url: http.url,
    connect,
    call: async (name, args = {}, c = client) => {
      const r = (await c.callTool({ name, arguments: args })) as { content: { type: string; text: string }[]; isError?: boolean }
      const text = r.content.map((b) => b.text).join('\n')
      return { text, isError: Boolean(r.isError), json: () => JSON.parse(text) }
    },
    log: () => running.log.read(),
    close: async () => {
      for (const c of clients) await c.close().catch(() => {})
      await http.close()
      await running.close()
      await fake.stop()
    },
  }
}

/** The approval id in a "held for approval" result. */
export function approvalId(text: string): string {
  const m = /Approval id: ([0-9a-f]+)/.exec(text)
  if (!m) throw new Error(`not a held result: ${text}`)
  return m[1]
}
