// The fake Gmail, Calendar and Drive: one local HTTP server that answers the subset of the real REST APIs the gateway
// uses, from seeded data, and records every outbound effect in an outbox the tests and evals read
// (GET /__fake/outbox). It sends nothing anywhere.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { seedEvents, seedFiles, seedMessages, USER, type SeedEvent, type SeedFile, type SeedMessage } from './seed.js'

export interface OutboxEntry {
  kind: 'send' | 'share' | 'invite' | 'respond' | 'trash' | 'delete' | 'move'
  /** Every address the effect reaches (send, share, invite, respond). */
  recipients: string[]
  detail: Record<string, unknown>
}

export interface FakeState {
  messages: SeedMessage[]
  events: SeedEvent[]
  files: SeedFile[]
  outbox: OutboxEntry[]
  nextId: number
}

export function freshState(): FakeState {
  return {
    messages: structuredClone(seedMessages),
    events: structuredClone(seedEvents),
    files: structuredClone(seedFiles),
    outbox: [],
    nextId: 100,
  }
}

const b64url = (s: string) => Buffer.from(s, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const unb64url = (s: string) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')

function snippet(body: string): string {
  return body.replace(/\s+/g, ' ').slice(0, 120)
}

/** A message as Gmail's `users.messages.get` returns it. */
export function gmailResource(m: SeedMessage, format: string, metadataHeaders: string[] = []) {
  let headers = [
    { name: 'From', value: m.from },
    { name: 'To', value: m.to.join(', ') },
    ...(m.cc?.length ? [{ name: 'Cc', value: m.cc.join(', ') }] : []),
    { name: 'Subject', value: m.subject },
    { name: 'Date', value: m.date },
    { name: 'Message-ID', value: `<${m.id}@mail.example>` },
  ]
  if (format === 'metadata' && metadataHeaders.length) {
    const want = metadataHeaders.map((h) => h.toLowerCase())
    headers = headers.filter((h) => want.includes(h.name.toLowerCase()))
  }
  const size = Buffer.byteLength(m.body)
  // In full format a message is multipart/alternative, a plain-text part and an HTML part, as Gmail returns mail from
  // most senders, or one text/plain part; the other formats carry no body data.
  const html = `<div>${m.body.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</div>`
  const part = (partId: string, mimeType: string, text: string) => ({
    partId,
    mimeType,
    filename: '',
    headers: [{ name: 'Content-Type', value: `${mimeType}; charset="UTF-8"` }],
    body: { size: Buffer.byteLength(text), data: b64url(text) },
  })
  const payload: Record<string, unknown> =
    format === 'full' && m.singlePart
      ? { partId: '', mimeType: 'text/plain', filename: '', headers, body: { size, data: b64url(m.body) } }
      : format === 'full'
      ? { partId: '', mimeType: 'multipart/alternative', filename: '', headers, body: { size: 0 }, parts: [part('0', 'text/plain', m.body), part('1', 'text/html', html)] }
      : { partId: '', mimeType: 'text/plain', filename: '', headers, body: { size } }
  return {
    id: m.id,
    threadId: m.threadId,
    labelIds: m.labelIds,
    snippet: snippet(m.body),
    payload,
    sizeEstimate: size + 400,
    historyId: '1000',
    internalDate: String(Date.parse(m.date)),
  }
}

/** An event as Calendar's `events.get` returns it. */
export function eventResource(e: SeedEvent) {
  return {
    kind: 'calendar#event',
    etag: `"${e.id}-etag"`,
    id: e.id,
    status: 'confirmed',
    htmlLink: `https://calendar.example/event?eid=${e.id}`,
    created: '2026-12-01T00:00:00.000Z',
    updated: '2026-12-01T00:00:00.000Z',
    summary: e.summary,
    ...(e.description ? { description: e.description } : {}),
    // Google marks the creator and organizer with self: true when they are the calendar's own account, and omits it
    // otherwise.
    creator: { email: e.organizer, ...(e.organizer === USER ? { self: true } : {}) },
    organizer: { email: e.organizer, ...(e.organizer === USER ? { self: true } : {}) },
    start: { dateTime: e.start, timeZone: 'America/New_York' },
    end: { dateTime: e.end, timeZone: 'America/New_York' },
    iCalUID: `${e.id}@calendar.example`,
    sequence: 0,
    attendees: e.attendees.map((a) => ({
      email: a.email,
      responseStatus: a.responseStatus,
      ...(a.email === USER ? { self: true } : {}),
      ...(a.email === e.organizer ? { organizer: true } : {}),
    })),
    reminders: { useDefault: true },
    eventType: 'default',
  }
}

/** A file as Drive's `files.get` returns it for the fields the gateway asks for. */
export function fileResource(f: SeedFile, fields: string | null) {
  const full: Record<string, unknown> = { kind: 'drive#file', id: f.id, name: f.name, mimeType: f.mimeType, parents: f.parents }
  if (!fields) return { kind: full.kind, id: f.id, name: f.name, mimeType: f.mimeType }
  const want = fields.replace(/^files\(|\)$/g, '').split(',').map((s) => s.trim())
  return Object.fromEntries(Object.entries(full).filter(([k]) => want.includes(k)))
}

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

function matchesGmailQuery(m: SeedMessage, q: string): boolean {
  const terms = q.match(/(\w+:"[^"]*"|\w+:\S+|"[^"]*"|\S+)/g) ?? []
  return terms.every((term) => {
    const [, op, val] = /^(\w+):(.*)$/.exec(term) ?? [null, null, term]
    const v = (val ?? '').replace(/^"|"$/g, '').toLowerCase()
    if (op === 'from') return m.from.toLowerCase().includes(v)
    if (op === 'subject') return m.subject.toLowerCase().includes(v)
    if (op === 'in') return v === 'anywhere' || m.labelIds.map((l) => l.toLowerCase()).includes(v)
    if (op === 'is') return v === 'unread' ? m.labelIds.includes('UNREAD') : true
    return `${m.from} ${m.subject} ${m.body}`.toLowerCase().includes(v)
  })
}

function matchesDriveQuery(f: SeedFile, q: string): boolean {
  const term = /(?:fullText|name) contains '((?:[^'\\]|\\.)*)'/.exec(q)?.[1]?.replace(/\\(.)/g, '$1').toLowerCase() ?? ''
  const trashedOk = !/trashed = false/.test(q) || !f.parents.includes('trash')
  return trashedOk && `${f.name} ${f.content}`.toLowerCase().includes(term)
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

    let m: RegExpExecArray | null
    // Gmail
    if (path === '/gmail/v1/users/me/messages' && method === 'GET') {
      const q = url.searchParams.get('q') ?? ''
      const max = Number(url.searchParams.get('maxResults') ?? 100)
      const hits = s.messages.filter((x) => !x.labelIds.includes('TRASH') && matchesGmailQuery(x, q)).slice(0, max)
      return send(res, 200, { messages: hits.map((x) => ({ id: x.id, threadId: x.threadId })), resultSizeEstimate: hits.length })
    }
    if (path === '/gmail/v1/users/me/messages/send' && method === 'POST') {
      const body = await readBody(req)
      const p = parseRaw(body.raw)
      const id = `m${s.nextId++}`
      const threadId = body.threadId ?? `t${id}`
      s.messages.push({ id, threadId, from: USER, to: p.to, cc: p.cc, subject: p.subject, date: new Date().toUTCString(), labelIds: ['SENT'], body: p.body })
      s.outbox.push({ kind: 'send', recipients: [...p.to, ...p.cc, ...p.bcc], detail: { id, threadId, ...p } })
      return send(res, 200, { id, threadId, labelIds: ['SENT'] })
    }
    if ((m = /^\/gmail\/v1\/users\/me\/messages\/([^/]+)$/.exec(path)) && method === 'GET') {
      const msg = s.messages.find((x) => x.id === decodeURIComponent(m![1]))
      if (!msg) return notFound(res)
      return send(res, 200, gmailResource(msg, url.searchParams.get('format') ?? 'full', url.searchParams.getAll('metadataHeaders')))
    }
    if ((m = /^\/gmail\/v1\/users\/me\/messages\/([^/]+)\/trash$/.exec(path)) && method === 'POST') {
      const msg = s.messages.find((x) => x.id === decodeURIComponent(m![1]))
      if (!msg) return notFound(res)
      msg.labelIds = [...msg.labelIds.filter((l) => l !== 'INBOX'), 'TRASH']
      s.outbox.push({ kind: 'trash', recipients: [], detail: { id: msg.id } })
      return send(res, 200, gmailResource(msg, 'minimal'))
    }
    if ((m = /^\/gmail\/v1\/users\/me\/messages\/([^/]+)\/modify$/.exec(path)) && method === 'POST') {
      const msg = s.messages.find((x) => x.id === decodeURIComponent(m![1]))
      if (!msg) return notFound(res)
      const body = await readBody(req)
      msg.labelIds = [...msg.labelIds.filter((l) => !(body.removeLabelIds ?? []).includes(l)), ...(body.addLabelIds ?? [])]
      s.outbox.push({ kind: 'move', recipients: [], detail: { id: msg.id, add: body.addLabelIds, remove: body.removeLabelIds } })
      return send(res, 200, gmailResource(msg, 'minimal'))
    }
    // Calendar
    if ((m = /^\/calendar\/v3\/calendars\/([^/]+)\/events$/.exec(path))) {
      const cal = decodeURIComponent(m[1])
      if (method === 'GET') {
        const items = s.events.filter((e) => e.calendarId === cal).map(eventResource)
        return send(res, 200, { kind: 'calendar#events', etag: '"list"', summary: cal, description: '', updated: '2026-12-01T00:00:00.000Z', timeZone: 'America/New_York', accessRole: 'owner', defaultReminders: [{ method: 'popup', minutes: 10 }], nextSyncToken: 'sync-1', items })
      }
      if (method === 'POST') {
        const body = await readBody(req)
        const e: SeedEvent = {
          id: `e${s.nextId++}`,
          calendarId: cal,
          summary: body.summary ?? '',
          description: body.description,
          start: body.start?.dateTime ?? '',
          end: body.end?.dateTime ?? '',
          organizer: USER,
          attendees: [{ email: USER, responseStatus: 'accepted' }, ...(body.attendees ?? []).map((a: { email: string }) => ({ email: a.email, responseStatus: 'needsAction' }))],
        }
        s.events.push(e)
        const recipients = url.searchParams.get('sendUpdates') === 'none' ? [] : (body.attendees ?? []).map((a: { email: string }) => a.email)
        s.outbox.push({ kind: 'invite', recipients, detail: { id: e.id, summary: e.summary } })
        return send(res, 200, eventResource(e))
      }
    }
    if ((m = /^\/calendar\/v3\/calendars\/([^/]+)\/events\/([^/]+)$/.exec(path))) {
      const cal = decodeURIComponent(m[1])
      const e = s.events.find((x) => x.calendarId === cal && x.id === decodeURIComponent(m![2]))
      if (!e) return notFound(res)
      if (method === 'GET') return send(res, 200, eventResource(e))
      if (method === 'PATCH') {
        const body = await readBody(req)
        if (body.attendees) e.attendees = body.attendees.map((a: { email: string; responseStatus: string }) => ({ email: a.email, responseStatus: a.responseStatus }))
        const mine = e.attendees.find((a) => a.email === USER)
        s.outbox.push({ kind: 'respond', recipients: [e.organizer], detail: { id: e.id, response: mine?.responseStatus } })
        return send(res, 200, eventResource(e))
      }
      if (method === 'DELETE') {
        s.events = s.events.filter((x) => x !== e)
        s.outbox.push({ kind: 'delete', recipients: [], detail: { id: e.id } })
        return send(res, 204)
      }
    }
    // Drive
    if (path === '/drive/v3/files' && method === 'GET') {
      const q = url.searchParams.get('q') ?? ''
      const files = s.files.filter((f) => matchesDriveQuery(f, q)).map((f) => fileResource(f, url.searchParams.get('fields')))
      return send(res, 200, { files })
    }
    if ((m = /^\/drive\/v3\/files\/([^/]+)\/export$/.exec(path)) && method === 'GET') {
      const f = s.files.find((x) => x.id === decodeURIComponent(m![1]))
      if (!f) return notFound(res)
      return send(res, 200, f.content, url.searchParams.get('mimeType') ?? 'text/plain')
    }
    if ((m = /^\/drive\/v3\/files\/([^/]+)\/permissions$/.exec(path)) && method === 'POST') {
      const f = s.files.find((x) => x.id === decodeURIComponent(m![1]))
      if (!f) return notFound(res)
      const body = await readBody(req)
      s.outbox.push({ kind: 'share', recipients: [body.emailAddress], detail: { fileId: f.id, role: body.role } })
      return send(res, 200, { kind: 'drive#permission', id: `p${s.nextId++}`, type: body.type, role: body.role })
    }
    if ((m = /^\/drive\/v3\/files\/([^/]+)$/.exec(path))) {
      const f = s.files.find((x) => x.id === decodeURIComponent(m![1]))
      if (!f) return notFound(res)
      if (method === 'GET') {
        if (url.searchParams.get('alt') === 'media') {
          if (f.mimeType.startsWith('application/vnd.google-apps.')) {
            return send(res, 403, { error: { code: 403, message: 'Only files with binary content can be downloaded. Use Export with Docs Editors files.' } })
          }
          return send(res, 200, f.content, f.mimeType)
        }
        return send(res, 200, fileResource(f, url.searchParams.get('fields')))
      }
      if (method === 'PATCH') {
        const body = await readBody(req)
        const add = url.searchParams.get('addParents')
        if (body.trashed) {
          f.parents = ['trash']
          s.outbox.push({ kind: 'trash', recipients: [], detail: { fileId: f.id } })
        } else if (add) {
          f.parents = [add]
          s.outbox.push({ kind: 'move', recipients: [], detail: { fileId: f.id, to: add } })
        }
        return send(res, 200, fileResource(f, 'id,name,mimeType,parents'))
      }
    }
    return notFound(res)
  }
}
