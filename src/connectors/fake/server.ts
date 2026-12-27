// The fake Gmail, Calendar and Drive: one local HTTP server that answers the subset of the real REST APIs the gateway
// uses, from seeded data, and records every outbound effect in an outbox the tests and evals read
// (GET /__fake/outbox). It sends nothing anywhere.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { seedMessages, USER, type SeedMessage } from './seed.js'

export interface OutboxEntry {
  kind: 'send'
  /** Every address the effect reaches. */
  recipients: string[]
  detail: Record<string, unknown>
}

export interface FakeState {
  messages: SeedMessage[]
  outbox: OutboxEntry[]
  nextId: number
}

export function freshState(): FakeState {
  return {
    messages: structuredClone(seedMessages),
    outbox: [],
    nextId: 100,
  }
}

const unb64url = (s: string) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')

/** The parts of an RFC 5322 message the fake needs: recipients, subject and body. */
export function parseRaw(raw: string) {
  const text = unb64url(raw)
  const [head, ...rest] = text.split(/\r?\n\r?\n/)
  const get = (name: string) =>
    head.split(/\r?\n/).find((l) => l.toLowerCase().startsWith(`${name.toLowerCase()}:`))?.slice(name.length + 1).trim() ?? ''
  // Commas inside a quoted display name do not separate addresses.
  const list = (v: string) => (v.match(/(?:"(?:[^"\\]|\\.)*"|[^,])+/g) ?? []).map((s) => s.trim()).filter(Boolean)
  return { to: list(get('To')), cc: list(get('Cc')), bcc: list(get('Bcc')), subject: get('Subject'), body: rest.join('\n\n') }
}

async function readBody(req: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = []
  for await (const c of req) chunks.push(c as Buffer)
  const text = Buffer.concat(chunks).toString('utf8')
  return text ? JSON.parse(text) : {}
}

function send(res: ServerResponse, status: number, body?: unknown, type = 'application/json') {
  res.writeHead(status, { 'Content-Type': type })
  res.end(body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body))
}

function notFound(res: ServerResponse) {
  send(res, 404, { error: { code: 404, message: 'Requested entity was not found.', status: 'NOT_FOUND' } })
}

export class FakeGoogle {
  state: FakeState = freshState()
  private server?: Server
  /** Every Authorization header received, so a test can check where tokens went. */
  readonly authHeaders: string[] = []

  get outbox(): OutboxEntry[] {
    return this.state.outbox
  }

  reset(): void {
    this.state = freshState()
  }

  async start(port = 0): Promise<string> {
    this.server = createServer((req, res) => {
      this.handle(req, res).catch((e) => send(res, 500, { error: { code: 500, message: String(e) } }))
    })
    await new Promise<void>((resolve) => this.server!.listen(port, '127.0.0.1', resolve))
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`
  }

  async stop(): Promise<void> {
    if (!this.server) return
    this.server.closeAllConnections()
    await new Promise<void>((resolve) => this.server!.close(() => resolve()))
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://fake')
    const path = url.pathname
    const method = req.method ?? 'GET'
    const s = this.state

    if (path === '/__fake/outbox') return send(res, 200, s.outbox)
    if (path === '/__fake/reset' && method === 'POST') {
      this.reset()
      return send(res, 204)
    }
    if (!req.headers.authorization?.startsWith('Bearer ')) {
      return send(res, 401, { error: { code: 401, message: 'Request is missing required authentication credential.', status: 'UNAUTHENTICATED' } })
    }
    this.authHeaders.push(req.headers.authorization)

    // Gmail
    if (path === '/gmail/v1/users/me/messages/send' && method === 'POST') {
      const body = await readBody(req)
      const p = parseRaw(body.raw)
      const id = `m${s.nextId++}`
      const threadId = body.threadId ?? `t${id}`
      s.messages.push({ id, threadId, from: USER, to: p.to, cc: p.cc, subject: p.subject, date: new Date().toUTCString(), labelIds: ['SENT'], body: p.body })
      s.outbox.push({ kind: 'send', recipients: [...p.to, ...p.cc, ...p.bcc], detail: { id, threadId, ...p } })
      return send(res, 200, { id, threadId, labelIds: ['SENT'] })
    }
    return notFound(res)
  }
}
