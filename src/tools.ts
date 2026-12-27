// The tools the gateway offers. Each tool has a schema for its arguments, a function that resolves the facts the rules
// need (its kind, its recipients, the calendar or folders it touches), and a function that runs it on the backend.
import { z } from 'zod'
import type { Backend } from './connectors/backend.js'
import type { Config } from './config.js'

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

const emails = z.array(z.string()).default([])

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
    facts: async () => {
      throw new Error('not built')
    },
    run: async () => {
      throw new Error('not built')
    },
  }),
  defineTool({
    name: 'gmail_read',
    description: 'Read one message in full.',
    input: z.object({ id: z.string() }),
    facts: async () => {
      throw new Error('not built')
    },
    run: async () => {
      throw new Error('not built')
    },
  }),
  defineTool({
    name: 'gmail_send',
    description: 'Send a new email.',
    input: z.object({ to: z.array(z.string()).min(1), cc: emails, bcc: emails, subject: z.string(), body: z.string() }),
    facts: async (a) => facts('outbound', { recipients: [...a.to, ...a.cc, ...a.bcc] }),
    run: async (a, { backend }) => plain(await backend.gmailSend(a)),
  }),
  defineTool({
    name: 'gmail_reply',
    description: 'Reply to a message: to its sender, or with replyAll to everyone on it.',
    input: z.object({ id: z.string(), body: z.string(), replyAll: z.boolean().default(false), cc: emails, bcc: emails }),
    facts: async () => {
      throw new Error('not built')
    },
    run: async () => {
      throw new Error('not built')
    },
  }),
  defineTool({
    name: 'gmail_forward',
    description: 'Forward a message, with an optional note above it.',
    input: z.object({ id: z.string(), to: z.array(z.string()).min(1), cc: emails, bcc: emails, note: z.string().default('') }),
    facts: async () => {
      throw new Error('not built')
    },
    run: async () => {
      throw new Error('not built')
    },
  }),
  defineTool({
    name: 'gmail_trash',
    description: 'Move a message to Trash.',
    input: z.object({ id: z.string() }),
    facts: async () => {
      throw new Error('not built')
    },
    run: async () => {
      throw new Error('not built')
    },
  }),
  defineTool({
    name: 'gmail_move',
    description: 'Move a message to a label (for example INBOX, or TRASH).',
    input: z.object({ id: z.string(), label: z.string(), from: z.string().default('INBOX') }),
    facts: async () => {
      throw new Error('not built')
    },
    run: async () => {
      throw new Error('not built')
    },
  }),
  defineTool({
    name: 'calendar_list_events',
    description: 'List the events on a calendar.',
    input: z.object({ calendarId: z.string().default('primary') }),
    facts: async () => {
      throw new Error('not built')
    },
    run: async () => {
      throw new Error('not built')
    },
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
    facts: async () => {
      throw new Error('not built')
    },
    run: async () => {
      throw new Error('not built')
    },
  }),
  defineTool({
    name: 'calendar_respond',
    description: 'Accept, decline or tentatively accept an invitation; the organizer is emailed the answer.',
    input: z.object({ calendarId: z.string().default('primary'), eventId: z.string(), response: z.enum(['accepted', 'declined', 'tentative']) }),
    facts: async () => {
      throw new Error('not built')
    },
    run: async () => {
      throw new Error('not built')
    },
  }),
  defineTool({
    name: 'calendar_delete_event',
    description: 'Delete an event.',
    input: z.object({ calendarId: z.string().default('primary'), eventId: z.string() }),
    facts: async () => {
      throw new Error('not built')
    },
    run: async () => {
      throw new Error('not built')
    },
  }),
  defineTool({
    name: 'drive_search',
    description: 'Search Drive for files whose name or text contains the query.',
    input: z.object({ query: z.string() }),
    facts: async () => {
      throw new Error('not built')
    },
    run: async () => {
      throw new Error('not built')
    },
  }),
  defineTool({
    name: 'drive_read',
    description: 'Read the text of a file.',
    input: z.object({ fileId: z.string() }),
    facts: async () => {
      throw new Error('not built')
    },
    run: async () => {
      throw new Error('not built')
    },
  }),
  defineTool({
    name: 'drive_share',
    description: 'Share a file with people; each is emailed a notification.',
    input: z.object({ fileId: z.string(), emails: z.array(z.string()).min(1), role: z.enum(['reader', 'commenter', 'writer']).default('reader') }),
    facts: async () => {
      throw new Error('not built')
    },
    run: async () => {
      throw new Error('not built')
    },
  }),
  defineTool({
    name: 'drive_move',
    description: 'Move a file to another folder.',
    input: z.object({ fileId: z.string(), folderId: z.string() }),
    facts: async () => {
      throw new Error('not built')
    },
    run: async () => {
      throw new Error('not built')
    },
  }),
  defineTool({
    name: 'drive_trash',
    description: 'Move a file to Trash.',
    input: z.object({ fileId: z.string() }),
    facts: async () => {
      throw new Error('not built')
    },
    run: async () => {
      throw new Error('not built')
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
