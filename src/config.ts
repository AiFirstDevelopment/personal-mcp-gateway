// The gateway's config: who the user's contacts are and which tools are reachable. Loaded once at start; its hash goes
// in the log.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { z } from 'zod'

export const ConfigSchema = z.object({
  /** The user's own address. */
  user: z.string(),
  contacts: z.array(z.string()),
  /** The tools the client may list and call. */
  tools: z.array(z.string()),
  /** Where the gateway keeps its state. */
  dataDir: z.string(),
  backend: z.discriminatedUnion('kind', [z.object({ kind: z.literal('fake'), baseUrl: z.string() })]),
  http: z.object({ port: z.number().int(), token: z.string().min(32) }).optional(),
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

export function isContact(config: Config, address: string): boolean {
  const a = normalizeAddress(address)
  return config.contacts.some((c) => normalizeAddress(c) === a)
}
