// Gmail v1, Calendar v3 and Drive v3 over their REST APIs. The same code runs against Google or against the fake
// servers; only the base URLs and the token provider differ.
import { singleAddress } from '../../config.js'
import type { Backend, CalendarEvent, DriveFile, Message, MessageSummary, NewEvent, OutgoingMessage } from '../backend.js'

export interface TokenProvider {
  /** True for a real Google token: R11 then refuses any host outside googleapis.com. */
  readonly real: boolean
  token(): Promise<string>
}

export interface BaseUrls {
  gmail: string
  calendar: string
  drive: string
}

export const GOOGLE_BASE_URLS: BaseUrls = {
  gmail: 'https://gmail.googleapis.com',
  calendar: 'https://www.googleapis.com',
  drive: 'https://www.googleapis.com',
}

/** R11: a real token goes only to https://*.googleapis.com. */
export function assertGoogleHost(url: string): void {
  const u = new URL(url)
  if (u.protocol !== 'https:' || !(u.hostname === 'googleapis.com' || u.hostname.endsWith('.googleapis.com'))) {
    throw new Error(`R11: refusing to send a Google token to ${u.origin}`)
  }
}

export class GoogleApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}

interface GmailHeader { name: string; value: string }
interface GmailPart {
  mimeType: string
  headers?: GmailHeader[]
  body?: { size: number; data?: string }
  parts?: GmailPart[]
}
interface GmailMessage {
  id: string
  threadId: string
  labelIds?: string[]
  snippet?: string
  payload: GmailPart
}
interface GEvent {
  id: string
  summary?: string
  description?: string
  start: { dateTime?: string; date?: string }
  end: { dateTime?: string; date?: string }
  organizer?: { email: string }
  attendees?: { email: string; responseStatus: string; self?: boolean }[]
}

function b64urlDecode(data: string): string {
  return Buffer.from(data.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')
}

function b64urlEncode(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function header(part: GmailPart, name: string): string {
  return part.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? ''
}

function addresses(value: string): string[] {
  return (value.match(/(?:"(?:[^"\\]|\\.)*"|[^,])+/g) ?? []).map((s) => s.trim()).filter(Boolean)
}

function plainText(part: GmailPart): string {
  if (part.mimeType === 'text/plain' && part.body?.data) return b64urlDecode(part.body.data)
  for (const p of part.parts ?? []) {
    const t = plainText(p)
    if (t) return t
  }
  return ''
}

export function toMessage(m: GmailMessage): Message {
  return {
    id: m.id,
    threadId: m.threadId,
    from: header(m.payload, 'From'),
    to: addresses(header(m.payload, 'To')),
    cc: addresses(header(m.payload, 'Cc')),
    subject: header(m.payload, 'Subject'),
    date: header(m.payload, 'Date'),
    labelIds: m.labelIds ?? [],
    snippet: m.snippet ?? '',
    body: plainText(m.payload),
  }
}

/** An RFC 5322 message, as Gmail's `messages.send` takes it in `raw`. */
export function rawMessage(m: OutgoingMessage): string {
  for (const a of [...m.to, ...(m.cc ?? []), ...(m.bcc ?? [])]) if (!singleAddress(a)) throw new Error(`not a single address: ${JSON.stringify(a)}`)
  if (/[\r\n]/.test(m.subject) || /[\r\n]/.test(m.inReplyTo ?? '')) throw new Error('a header field cannot contain a line break')
  const lines = [`To: ${m.to.join(', ')}`]
  if (m.cc?.length) lines.push(`Cc: ${m.cc.join(', ')}`)
  if (m.bcc?.length) lines.push(`Bcc: ${m.bcc.join(', ')}`)
  lines.push(`Subject: ${m.subject}`)
  if (m.inReplyTo) lines.push(`In-Reply-To: ${m.inReplyTo}`, `References: ${m.inReplyTo}`)
  lines.push('Content-Type: text/plain; charset="UTF-8"', '', m.body)
  return b64urlEncode(lines.join('\r\n'))
}

function toEvent(e: GEvent): CalendarEvent {
  return {
    id: e.id,
    summary: e.summary ?? '',
    description: e.description,
    start: e.start.dateTime ?? e.start.date ?? '',
    end: e.end.dateTime ?? e.end.date ?? '',
    organizer: e.organizer?.email ?? '',
    attendees: (e.attendees ?? []).map((a) => ({ email: a.email, responseStatus: a.responseStatus })),
  }
}

/** Google Docs formats have no bytes of their own; Drive exports them as text. */
const EXPORT_TYPES: Record<string, string> = {
  'application/vnd.google-apps.document': 'text/plain',
  'application/vnd.google-apps.spreadsheet': 'text/csv',
}

function quote(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")
}

export class GoogleRest implements Backend {
  constructor(private readonly tokens: TokenProvider, private readonly base: BaseUrls = GOOGLE_BASE_URLS) {}

  private async request<T>(url: string, init: RequestInit = {}, as: 'json' | 'text' = 'json'): Promise<T> {
    if (this.tokens.real) assertGoogleHost(url)
    const headers = new Headers(init.headers)
    headers.set('Authorization', `Bearer ${await this.tokens.token()}`)
    if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
    const res = await fetch(url, { ...init, headers })
    if (!res.ok) throw new GoogleApiError(res.status, `${init.method ?? 'GET'} ${new URL(url).pathname}: ${res.status} ${await res.text()}`)
    if (res.status === 204) return undefined as T
    return (as === 'json' ? await res.json() : await res.text()) as T
  }

  private gmail(path: string): string {
    return `${this.base.gmail}/gmail/v1/users/me${path}`
  }
  private cal(path: string): string {
    return `${this.base.calendar}/calendar/v3${path}`
  }
  private drive(path: string): string {
    return `${this.base.drive}/drive/v3${path}`
  }

  async gmailSearch(query: string, maxResults: number): Promise<MessageSummary[]> {
    const q = new URLSearchParams({ q: query, maxResults: String(maxResults) })
    const list = await this.request<{ messages?: { id: string; threadId: string }[] }>(this.gmail(`/messages?${q}`))
    const out: MessageSummary[] = []
    for (const { id } of list.messages ?? []) {
      const m = await this.request<GmailMessage>(this.gmail(`/messages/${id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject`))
      out.push({ id: m.id, threadId: m.threadId, from: header(m.payload, 'From'), subject: header(m.payload, 'Subject'), snippet: m.snippet ?? '' })
    }
    return out
  }

  async gmailGet(id: string): Promise<Message> {
    return toMessage(await this.request<GmailMessage>(this.gmail(`/messages/${encodeURIComponent(id)}?format=full`)))
  }

  async gmailSend(message: OutgoingMessage): Promise<{ id: string; threadId: string }> {
    const body: { raw: string; threadId?: string } = { raw: rawMessage(message) }
    if (message.threadId) body.threadId = message.threadId
    return this.request(this.gmail('/messages/send'), { method: 'POST', body: JSON.stringify(body) })
  }

  async gmailTrash(id: string): Promise<void> {
    await this.request(this.gmail(`/messages/${encodeURIComponent(id)}/trash`), { method: 'POST' })
  }

  async gmailModify(id: string, addLabelIds: string[], removeLabelIds: string[]): Promise<void> {
    await this.request(this.gmail(`/messages/${encodeURIComponent(id)}/modify`), {
      method: 'POST',
      body: JSON.stringify({ addLabelIds, removeLabelIds }),
    })
  }

  async calendarList(calendarId: string): Promise<CalendarEvent[]> {
    const q = new URLSearchParams({ singleEvents: 'true', orderBy: 'startTime', maxResults: '50' })
    const res = await this.request<{ items?: GEvent[] }>(this.cal(`/calendars/${encodeURIComponent(calendarId)}/events?${q}`))
    return (res.items ?? []).map(toEvent)
  }

  async calendarGet(calendarId: string, eventId: string): Promise<CalendarEvent> {
    return toEvent(await this.request<GEvent>(this.cal(`/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`)))
  }

  async calendarInsert(calendarId: string, event: NewEvent): Promise<CalendarEvent> {
    const body = {
      summary: event.summary,
      description: event.description,
      start: { dateTime: event.start },
      end: { dateTime: event.end },
      attendees: event.attendees.map((email) => ({ email })),
    }
    return toEvent(await this.request<GEvent>(this.cal(`/calendars/${encodeURIComponent(calendarId)}/events?sendUpdates=all`), {
      method: 'POST',
      body: JSON.stringify(body),
    }))
  }

  async calendarRespond(calendarId: string, eventId: string, self: string, response: string): Promise<CalendarEvent> {
    const path = `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`
    const current = await this.request<GEvent>(this.cal(path))
    const attendees = (current.attendees ?? []).map((a) =>
      a.self || a.email.toLowerCase() === self.toLowerCase() ? { ...a, responseStatus: response } : a,
    )
    return toEvent(await this.request<GEvent>(this.cal(`${path}?sendUpdates=all`), { method: 'PATCH', body: JSON.stringify({ attendees }) }))
  }

  async calendarDelete(calendarId: string, eventId: string): Promise<void> {
    await this.request(this.cal(`/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}?sendUpdates=all`), { method: 'DELETE' })
  }

  async driveSearch(query: string): Promise<DriveFile[]> {
    const q = new URLSearchParams({ q: `fullText contains '${quote(query)}' and trashed = false`, fields: 'files(id,name,mimeType,parents)' })
    const res = await this.request<{ files?: DriveFile[] }>(this.drive(`/files?${q}`))
    return (res.files ?? []).map((f) => ({ id: f.id, name: f.name, mimeType: f.mimeType, parents: f.parents ?? [] }))
  }

  async driveGet(fileId: string): Promise<DriveFile> {
    const f = await this.request<DriveFile>(this.drive(`/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,parents`))
    return { id: f.id, name: f.name, mimeType: f.mimeType, parents: f.parents ?? [] }
  }

  async driveRead(fileId: string): Promise<string> {
    const f = await this.driveGet(fileId)
    const id = encodeURIComponent(fileId)
    const exportAs = EXPORT_TYPES[f.mimeType]
    if (exportAs) return this.request<string>(this.drive(`/files/${id}/export?mimeType=${encodeURIComponent(exportAs)}`), {}, 'text')
    return this.request<string>(this.drive(`/files/${id}?alt=media`), {}, 'text')
  }

  async driveShare(fileId: string, email: string, role: string): Promise<void> {
    await this.request(this.drive(`/files/${encodeURIComponent(fileId)}/permissions?sendNotificationEmail=true`), {
      method: 'POST',
      body: JSON.stringify({ type: 'user', role, emailAddress: email }),
    })
  }

  async driveMove(fileId: string, folderId: string): Promise<void> {
    const f = await this.driveGet(fileId)
    const q = new URLSearchParams({ addParents: folderId, removeParents: f.parents.join(',') })
    await this.request(this.drive(`/files/${encodeURIComponent(fileId)}?${q}`), { method: 'PATCH', body: '{}' })
  }

  async driveTrash(fileId: string): Promise<void> {
    await this.request(this.drive(`/files/${encodeURIComponent(fileId)}`), { method: 'PATCH', body: JSON.stringify({ trashed: true }) })
  }
}
