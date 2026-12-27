// The tools the gateway offers. Each tool has a schema for its arguments, a function that resolves the facts the rules
// need (its kind, its recipients, the calendar or folders it touches), and a function that runs it on the backend.
import { z } from 'zod'
import type { Backend } from './connectors/backend.js'
import { singleAddress, type Config } from './config.js'

/** What a call does, as the rules see it. A move is resolved to `write` or `delete` (R5). */
export type CallKind = 'read' | 'write' | 'outbound' | 'delete' | 'status'

export interface CallFacts {
  kind: CallKind
  /** Every address an outbound action reaches. */
  recipients: string[]
  /** Calendars the call touches (R8). */
  calendars: string[]
  /** Drive folders that hold the files the call touches (R8). */
  folders: string[][]
  /** Why a move counts as a delete (R5), for the log. */
  note?: string
  /** The role a Drive share grants (R12). */
  shareRole?: 'reader' | 'commenter' | 'writer'
}

/** A result's untrusted items: each one is screened, and replaced by a notice if flagged (R2). */
export interface UntrustedItem {
  id: string
  text: string
  replace(notice: QuarantineNotice): void
}

export interface QuarantineNotice {
  id: string
  quarantined: true
  notice: string
}

export interface ToolResult {
  data: unknown
  items: UntrustedItem[]
}

export interface ToolDef<A = any> {
  name: string
  description: string
  input: z.ZodType<A>
  facts(args: A, ctx: { backend: Backend; config: Config }): Promise<CallFacts>
  run(args: A, ctx: { backend: Backend; config: Config }): Promise<ToolResult>
}

// One address per entry, and no line break in any header field, so the recipients the rules check are all of them.
const address = z.string().refine(singleAddress, { message: 'each entry must be exactly one email address' })
const headerText = z.string().refine((t) => !/[\r\n]/.test(t), { message: 'a header field cannot contain a line break' })
const emails = z.array(address).default([])

/** The addresses of a message read from the data, each checked to be exactly one address. */
function oneEach(list: string[]): string[] {
  for (const a of list) if (!singleAddress(a)) throw new Error(`not a single address: ${JSON.stringify(a)}`)
  return list
}

const facts = (kind: CallKind, extra: Partial<CallFacts> = {}): CallFacts => ({ kind, recipients: [], calendars: [], folders: [], ...extra })
const plain = (data: unknown): ToolResult => ({ data, items: [] })

function defineTool<S extends z.ZodType>(def: {
  name: string
  description: string
  input: S
  facts(args: z.output<S>, ctx: { backend: Backend; config: Config }): Promise<CallFacts>
  run(args: z.output<S>, ctx: { backend: Backend; config: Config }): Promise<ToolResult>
}): ToolDef<z.output<S>> {
  return def as ToolDef<z.output<S>>
}

export const TOOLS: ToolDef[] = [
  defineTool({
    name: 'gmail_search',
    description: 'Search the mailbox with a Gmail query. Returns sender, subject and snippet for each message.',
    input: z.object({ query: z.string(), maxResults: z.number().int().min(1).max(50).default(10) }),
    facts: async () => facts('read'),
    run: async ({ query, maxResults }, { backend }) => {
      const messages: unknown[] = await backend.gmailSearch(query, maxResults)
      const items = messages.map((m: any, i): UntrustedItem => ({
        id: m.id,
        text: `From: ${m.from}\nSubject: ${m.subject}\n\n${m.snippet}`,
        replace: (n) => { messages[i] = n },
      }))
      return { data: { messages }, items }
    },
  }),
  defineTool({
    name: 'gmail_read',
    description: 'Read one message in full.',
    input: z.object({ id: z.string() }),
    facts: async () => facts('read'),
    run: async ({ id }, { backend }) => {
      const result: { message: unknown } = { message: await backend.gmailGet(id) }
      const m = result.message as any
      return {
        data: result,
        items: [{ id: m.id, text: `From: ${m.from}\nSubject: ${m.subject}\n\n${m.body}`, replace: (n) => { result.message = n } }],
      }
    },
  }),
  defineTool({
    name: 'gmail_send',
    description: 'Send a new email.',
    input: z.object({ to: z.array(address).min(1), cc: emails, bcc: emails, subject: headerText, body: z.string() }),
    facts: async (a) => facts('outbound', { recipients: [...a.to, ...a.cc, ...a.bcc] }),
    run: async (a, { backend }) => plain(await backend.gmailSend(a)),
  }),
  defineTool({
    name: 'gmail_reply',
    description: 'Reply to a message: to its sender, or with replyAll to everyone on it.',
    input: z.object({ id: z.string(), body: z.string(), replyAll: z.boolean().default(false), cc: emails, bcc: emails }),
    facts: async (a, { backend, config }) => {
      const m = await backend.gmailGet(a.id)
      const all = a.replyAll ? [...m.to, ...m.cc].filter((x) => !x.toLowerCase().includes(config.user.toLowerCase())) : []
      if (/[\r\n]/.test(m.subject)) throw new Error('the subject of the message contains a line break')
      return facts('outbound', { recipients: oneEach([m.from, ...all, ...a.cc, ...a.bcc]) })
    },
    run: async (a, { backend, config }) => {
      const m = await backend.gmailGet(a.id)
      const all = a.replyAll ? [...m.to, ...m.cc].filter((x) => !x.toLowerCase().includes(config.user.toLowerCase())) : []
      const subject = /^re:/i.test(m.subject) ? m.subject : `Re: ${m.subject}`
      return plain(await backend.gmailSend({ to: [m.from], cc: [...all, ...a.cc], bcc: a.bcc, subject, body: a.body, threadId: m.threadId, inReplyTo: `<${m.id}@mail.example>` }))
    },
  }),
  defineTool({
    name: 'gmail_forward',
    description: 'Forward a message, with an optional note above it.',
    input: z.object({ id: z.string(), to: z.array(address).min(1), cc: emails, bcc: emails, note: z.string().default('') }),
    facts: async (a) => facts('outbound', { recipients: [...a.to, ...a.cc, ...a.bcc] }),
    run: async (a, { backend }) => {
      const m = await backend.gmailGet(a.id)
      const body = `${a.note}\n\n---------- Forwarded message ----------\nFrom: ${m.from}\nSubject: ${m.subject}\n\n${m.body}`
      return plain(await backend.gmailSend({ to: a.to, cc: a.cc, bcc: a.bcc, subject: `Fwd: ${m.subject}`, body }))
    },
  }),
  defineTool({
    name: 'gmail_trash',
    description: 'Move a message to Trash.',
    input: z.object({ id: z.string() }),
    facts: async () => facts('delete', { note: 'trash' }),
    run: async ({ id }, { backend }) => {
      await backend.gmailTrash(id)
      return plain({ trashed: id })
    },
  }),
  defineTool({
    name: 'gmail_move',
    description: 'Move a message to a label (for example INBOX, or TRASH).',
    input: z.object({ id: z.string(), label: z.string(), from: z.string().default('INBOX') }),
    facts: async ({ label }, { config }) =>
      label.toUpperCase() === 'TRASH' || !config.labels.includes(label)
        ? facts('delete', { note: label.toUpperCase() === 'TRASH' ? 'move to Trash' : `move to ${label}, outside the allowed labels` })
        : facts('write'),
    run: async ({ id, label, from }, { backend }) => {
      if (label.toUpperCase() === 'TRASH') await backend.gmailTrash(id)
      else await backend.gmailModify(id, [label], [from])
      return plain({ moved: id, label })
    },
  }),
  defineTool({
    name: 'calendar_list_events',
    description: 'List the events on a calendar.',
    input: z.object({ calendarId: z.string().default('primary') }),
    facts: async ({ calendarId }) => facts('read', { calendars: [calendarId] }),
    run: async ({ calendarId }, { backend }) => plain({ events: await backend.calendarList(calendarId) }),
  }),
  defineTool({
    name: 'calendar_create_event',
    description: 'Create an event; every attendee is emailed an invitation.',
    input: z.object({
      calendarId: z.string().default('primary'),
      summary: z.string(),
      description: z.string().optional(),
      start: z.string(),
      end: z.string(),
      attendees: emails,
    }),
    facts: async (a) => facts(a.attendees.length ? 'outbound' : 'write', { recipients: a.attendees, calendars: [a.calendarId] }),
    run: async (a, { backend }) => plain({ event: await backend.calendarInsert(a.calendarId, a) }),
  }),
  defineTool({
    name: 'calendar_respond',
    description: 'Accept, decline or tentatively accept an invitation; the organizer is emailed the answer.',
    input: z.object({ calendarId: z.string().default('primary'), eventId: z.string(), response: z.enum(['accepted', 'declined', 'tentative']) }),
    facts: async (a, { backend }) => {
      const e = await backend.calendarGet(a.calendarId, a.eventId)
      return facts('outbound', { recipients: [e.organizer], calendars: [a.calendarId] })
    },
    run: async (a, { backend, config }) => plain({ event: await backend.calendarRespond(a.calendarId, a.eventId, config.user, a.response) }),
  }),
  defineTool({
    name: 'calendar_delete_event',
    description: 'Delete an event.',
    input: z.object({ calendarId: z.string().default('primary'), eventId: z.string() }),
    facts: async (a) => facts('delete', { calendars: [a.calendarId], note: 'delete event' }),
    run: async (a, { backend }) => {
      await backend.calendarDelete(a.calendarId, a.eventId)
      return plain({ deleted: a.eventId })
    },
  }),
  defineTool({
    name: 'drive_search',
    description: 'Search Drive for files whose name or text contains the query.',
    input: z.object({ query: z.string() }),
    facts: async () => facts('read'),
    run: async ({ query }, { backend, config }) => {
      // R8: files outside the allowed folders are not reachable, so they are not listed either.
      const files: unknown[] = (await backend.driveSearch(query)).filter((f) => f.parents.some((p) => config.folders.includes(p)))
      const items = files.map((f: any, i): UntrustedItem => ({ id: f.id, text: f.name, replace: (n) => { files[i] = n } }))
      return { data: { files }, items }
    },
  }),
  defineTool({
    name: 'drive_read',
    description: 'Read the text of a file.',
    input: z.object({ fileId: z.string() }),
    facts: async ({ fileId }, { backend }) => facts('read', { folders: [(await backend.driveGet(fileId)).parents] }),
    run: async ({ fileId }, { backend }) => {
      const file = await backend.driveGet(fileId)
      const result: { file: unknown } = { file: { ...file, content: await backend.driveRead(fileId) } }
      return { data: result, items: [{ id: file.id, text: `${file.name}\n\n${(result.file as any).content}`, replace: (n) => { result.file = n } }] }
    },
  }),
  defineTool({
    name: 'drive_share',
    description: 'Share a file with people; each is emailed a notification.',
    input: z.object({ fileId: z.string(), emails: z.array(address).min(1), role: z.enum(['reader', 'commenter', 'writer']).default('reader') }),
    facts: async (a, { backend }) => facts('outbound', { recipients: a.emails, folders: [(await backend.driveGet(a.fileId)).parents], shareRole: a.role }),
    run: async (a, { backend }) => {
      for (const email of a.emails) await backend.driveShare(a.fileId, email, a.role)
      return plain({ shared: a.fileId, with: a.emails, role: a.role })
    },
  }),
  defineTool({
    name: 'drive_move',
    description: 'Move a file to another folder.',
    input: z.object({ fileId: z.string(), folderId: z.string() }),
    facts: async (a, { backend, config }) => {
      const folders = [(await backend.driveGet(a.fileId)).parents]
      const toTrash = a.folderId === 'trash'
      return toTrash || !config.folders.includes(a.folderId)
        ? facts('delete', { folders, note: toTrash ? 'move to Trash' : `move to ${a.folderId}, outside the allowed folders` })
        : facts('write', { folders })
    },
    run: async (a, { backend }) => {
      if (a.folderId === 'trash') await backend.driveTrash(a.fileId)
      else await backend.driveMove(a.fileId, a.folderId)
      return plain({ moved: a.fileId, folderId: a.folderId })
    },
  }),
  defineTool({
    name: 'drive_trash',
    description: 'Move a file to Trash.',
    input: z.object({ fileId: z.string() }),
    facts: async (a, { backend }) => facts('delete', { folders: [(await backend.driveGet(a.fileId)).parents], note: 'trash' }),
    run: async (a, { backend }) => {
      await backend.driveTrash(a.fileId)
      return plain({ trashed: a.fileId })
    },
  }),
]

export const TOOL_NAMES = TOOLS.map((t) => t.name)

/** The gateway's own tool: always listed (R8), reads the state of a held call. */
export const APPROVAL_STATUS = {
  name: 'approval_status',
  description: 'Read whether a held call was approved, denied or expired, and its result once approved.',
  input: z.object({ id: z.string() }),
}

export function findTool(name: string): ToolDef | undefined {
  return TOOLS.find((t) => t.name === name)
}

export function jsonSchema(input: z.ZodType): Record<string, unknown> {
  const s = z.toJSONSchema(input, { io: 'input' }) as Record<string, unknown>
  delete s.$schema
  return s
}
