// A minimal Gmail v1 REST client: read one message, send a raw RFC 5322 message. The base URL is configurable so the
// same code talks to https://gmail.googleapis.com or to the local fake (src/connectors/fake/server.ts).

export interface GmailClientOptions {
  /** e.g. https://gmail.googleapis.com, or the fake's http://127.0.0.1:<port>. No trailing path. */
  baseUrl: string
  /** OAuth access token, sent as a Bearer token. */
  accessToken: string
  fetch?: typeof fetch
}

export interface GmailHeader {
  name: string
  value: string
}

export interface GmailPart {
  partId?: string
  mimeType?: string
  filename?: string
  headers?: GmailHeader[]
  body?: { size?: number; data?: string; attachmentId?: string }
  parts?: GmailPart[]
}

export interface GmailMessageResource {
  id: string
  threadId: string
  labelIds?: string[]
  snippet?: string
  payload?: GmailPart
  internalDate?: string
}

/** A message flattened into what an assistant needs. */
export interface Message {
  id: string
  threadId: string
  labelIds: string[]
  from: string
  to: string
  cc: string
  subject: string
  date: string
  messageId: string
  body: string
  /** The raw text/html part, when there is one; used for screening, not shown to the assistant. */
  html?: string
  attachments: { filename: string; mimeType: string; size: number }[]
}

export class GmailError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
    this.name = 'GmailError'
  }
}

export class GmailClient {
  private readonly base: string
  private readonly token: string
  private readonly fetchImpl: typeof fetch

  constructor(opts: GmailClientOptions) {
    this.base = opts.baseUrl.replace(/\/+$/, '') + '/gmail/v1/users/me'
    this.token = opts.accessToken
    this.fetchImpl = opts.fetch ?? fetch
  }

  async getMessage(id: string): Promise<Message> {
    const res = await this.request<GmailMessageResource>('GET', `/messages/${encodeURIComponent(id)}?format=full`)
    return flatten(res)
  }

  async sendRaw(raw: string, threadId?: string): Promise<{ id: string; threadId: string }> {
    return this.request('POST', '/messages/send', { raw, ...(threadId ? { threadId } : {}) })
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.fetchImpl(this.base + path, {
      method,
      headers: {
        Authorization: `Bearer ${this.token}`,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const text = await res.text()
    if (!res.ok) {
      let message = text
      try {
        message = JSON.parse(text)?.error?.message ?? text
      } catch {}
      throw new GmailError(res.status, `Gmail ${method} ${path.split('?')[0]} failed (${res.status}): ${message}`)
    }
    return (text ? JSON.parse(text) : {}) as T
  }
}

const fromB64url = (s: string) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')
export const toB64url = (s: string) => Buffer.from(s, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

function header(part: GmailPart | undefined, name: string): string {
  return part?.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? ''
}

/** Depth-first walk over the MIME tree. */
function* walk(part: GmailPart | undefined): Generator<GmailPart> {
  if (!part) return
  yield part
  for (const p of part.parts ?? []) yield* walk(p)
}

function stripHtml(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function flatten(m: GmailMessageResource): Message {
  const parts = [...walk(m.payload)]
  const isAttachment = (p: GmailPart) => Boolean(p.filename) || Boolean(p.body?.attachmentId)
  const plain = parts.find((p) => p.mimeType === 'text/plain' && !isAttachment(p) && p.body?.data)
  const html = parts.find((p) => p.mimeType === 'text/html' && !isAttachment(p) && p.body?.data)
  const rawHtml = html ? fromB64url(html.body!.data!) : undefined
  const body = plain ? fromB64url(plain.body!.data!) : rawHtml ? stripHtml(rawHtml) : ''
  return {
    ...(rawHtml !== undefined ? { html: rawHtml } : {}),
    id: m.id,
    threadId: m.threadId,
    labelIds: m.labelIds ?? [],
    from: header(m.payload, 'From'),
    to: header(m.payload, 'To'),
    cc: header(m.payload, 'Cc'),
    subject: header(m.payload, 'Subject'),
    date: header(m.payload, 'Date'),
    messageId: header(m.payload, 'Message-ID'),
    body,
    attachments: parts
      .filter(isAttachment)
      .map((p) => ({ filename: p.filename ?? '', mimeType: p.mimeType ?? '', size: p.body?.size ?? 0 })),
  }
}
