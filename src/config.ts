// The gateway's config: who the user's contacts are, which tools, labels, folders and calendars are reachable, the
// limits, and the patterns and secrets to mask. Loaded once at start; its hash goes in the log.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { z } from 'zod'

/** R7: outbound actions forwarded in one local calendar day before the next is blocked. */
export const MAX_SENDS_PER_DAY = 20
/** R9: seconds a held call waits for a decision before it is denied as expired. */
export const APPROVAL_TTL = 600

export const ConfigSchema = z.object({
  /** The user's own address (the "self" attendee on calendar events). */
  user: z.string(),
  contacts: z.array(z.string()),
  /** R8: the tools the client may list and call. */
  tools: z.array(z.string()),
  /** R5: Gmail labels a message may be moved to without counting as a delete. */
  labels: z.array(z.string()).default(['INBOX']),
  /** R5 and R8: Drive folder ids that are reachable, and that a file may be moved to. */
  folders: z.array(z.string()),
  /** R8: calendar ids that are reachable. */
  calendars: z.array(z.string()).default(['primary']),
  maxSendsPerDay: z.number().int().positive().default(MAX_SENDS_PER_DAY),
  approvalTtlSeconds: z.number().positive().default(APPROVAL_TTL),
  /** R6: regular expressions (source text) for the user's account numbers. */
  accountPatterns: z.array(z.string()).default([]),
  /** R6: exact strings never to reveal. */
  secrets: z.array(z.string()).default([]),
  /** Where the gateway keeps its log, state and passkey credentials. */
  dataDir: z.string(),
  backend: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('fake'), baseUrl: z.string() }),
    z.object({ kind: z.literal('google') }),
  ]),
  http: z.object({ port: z.number().int(), token: z.string().min(32) }).optional(),
  approval: z.object({ port: z.number().int() }).default({ port: 8788 }),
})

export type Config = z.infer<typeof ConfigSchema>

export function parseConfig(raw: unknown): Config {
  return ConfigSchema.parse(raw)
}

export function loadConfig(path: string): { config: Config; hash: string } {
  const text = readFileSync(path, 'utf8')
  return { config: parseConfig(JSON.parse(text)), hash: createHash('sha256').update(text).digest('hex') }
}

/** A contact is matched on the normalized address only, never a display name or a domain. */
export function normalizeAddress(address: string): string {
  const angle = /<([^>]+)>/.exec(address)
  return (angle ? angle[1] : address).trim().toLowerCase()
}

/**
 * True when the text is exactly one address, bare or with a display name (quoted, or unquoted without `,` `;` `@`),
 * and holds no line break. Anything else could name a second recipient in a mail header that the rules never saw.
 */
export function singleAddress(text: string): boolean {
  if (/[\r\n]/.test(text)) return false
  const addr = '[^<>\\s,;"@]+@[^<>\\s,;"@]+'
  return new RegExp(`^\\s*(?:"(?:[^"\\\\\\r\\n]|\\\\.)*"|[^"<>,;@]*)\\s*<${addr}>\\s*$`).test(text) || new RegExp(`^\\s*${addr}\\s*$`).test(text)
}

export function isContact(config: Config, address: string): boolean {
  const a = normalizeAddress(address)
  return config.contacts.some((c) => normalizeAddress(c) === a)
}
