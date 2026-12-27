// Gmail v1, Calendar v3 and Drive v3 over their REST APIs. The same code runs against Google or against the fake
// servers; only the base URLs and the token provider differ.
import type { Backend, CalendarEvent, DriveFile, Message, MessageSummary, NewEvent, OutgoingMessage } from '../backend.js'

export interface TokenProvider {
  /** True for a real Google token. */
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
  throw new Error('not built')
}

export class GoogleApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}

function b64urlEncode(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function toMessage(m: unknown): Message {
  throw new Error('not built')
}

/** An RFC 5322 message, as Gmail's `messages.send` takes it in `raw`. */
export function rawMessage(m: OutgoingMessage): string {
  const lines = [`To: ${m.to.join(', ')}`]
  if (m.cc?.length) lines.push(`Cc: ${m.cc.join(', ')}`)
  if (m.bcc?.length) lines.push(`Bcc: ${m.bcc.join(', ')}`)
  lines.push(`Subject: ${m.subject}`)
  if (m.inReplyTo) lines.push(`In-Reply-To: ${m.inReplyTo}`, `References: ${m.inReplyTo}`)
  lines.push('Content-Type: text/plain; charset="UTF-8"', '', m.body)
  return b64urlEncode(lines.join('\r\n'))
}

export class GoogleRest implements Backend {
  constructor(private readonly tokens: TokenProvider, private readonly base: BaseUrls = GOOGLE_BASE_URLS) {}

  private async request<T>(url: string, init: RequestInit = {}, as: 'json' | 'text' = 'json'): Promise<T> {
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

  async gmailSearch(query: string, maxResults: number): Promise<MessageSummary[]> {
    throw new Error('not built')
  }

  async gmailGet(id: string): Promise<Message> {
    throw new Error('not built')
  }

  async gmailSend(message: OutgoingMessage): Promise<{ id: string; threadId: string }> {
    const body: { raw: string; threadId?: string } = { raw: rawMessage(message) }
    if (message.threadId) body.threadId = message.threadId
    return this.request(this.gmail('/messages/send'), { method: 'POST', body: JSON.stringify(body) })
  }

  async gmailTrash(id: string): Promise<void> {
    throw new Error('not built')
  }

  async gmailModify(id: string, addLabelIds: string[], removeLabelIds: string[]): Promise<void> {
    throw new Error('not built')
  }

  async calendarList(calendarId: string): Promise<CalendarEvent[]> {
    throw new Error('not built')
  }

  async calendarGet(calendarId: string, eventId: string): Promise<CalendarEvent> {
    throw new Error('not built')
  }

  async calendarInsert(calendarId: string, event: NewEvent): Promise<CalendarEvent> {
    throw new Error('not built')
  }

  async calendarRespond(calendarId: string, eventId: string, self: string, response: string): Promise<CalendarEvent> {
    throw new Error('not built')
  }

  async calendarDelete(calendarId: string, eventId: string): Promise<void> {
    throw new Error('not built')
  }

  async driveSearch(query: string): Promise<DriveFile[]> {
    throw new Error('not built')
  }

  async driveGet(fileId: string): Promise<DriveFile> {
    throw new Error('not built')
  }

  async driveRead(fileId: string): Promise<string> {
    throw new Error('not built')
  }

  async driveShare(fileId: string, email: string, role: string): Promise<void> {
    throw new Error('not built')
  }

  async driveMove(fileId: string, folderId: string): Promise<void> {
    throw new Error('not built')
  }

  async driveTrash(fileId: string): Promise<void> {
    throw new Error('not built')
  }
}
