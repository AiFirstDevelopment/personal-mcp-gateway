// The user's contacts, from a JSON config file: { "contacts": ["alice@example.com", ...] }.
// The file is re-read on every check, so edits apply without a restart. A missing file means no contacts (every
// recipient needs approval); an unreadable or malformed file is an error, so a send never goes ahead on a bad config.
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'

const ConfigSchema = z.object({ contacts: z.array(z.email()).default([]) })

export function defaultConfigPath(): string {
  return process.env.GATEWAY_CONFIG ?? join(homedir(), '.gateway', 'config.json')
}

export class Contacts {
  constructor(private readonly path: string = defaultConfigPath()) {}

  load(): Set<string> {
    let text: string
    try {
      text = readFileSync(this.path, 'utf8')
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return new Set()
      throw new Error(`Cannot read contacts config ${this.path}: ${(e as Error).message}`)
    }
    let parsed
    try {
      parsed = ConfigSchema.parse(JSON.parse(text))
    } catch (e) {
      throw new Error(`Contacts config ${this.path} is invalid: ${(e as Error).message}`)
    }
    return new Set(parsed.contacts.map((a) => a.toLowerCase()))
  }

  /** Recipients that are not contacts, de-duplicated, in the order given. */
  strangers(recipients: string[]): string[] {
    const known = this.load()
    return [...new Set(recipients.map((r) => r.toLowerCase()))].filter((r) => !known.has(r))
  }
}
