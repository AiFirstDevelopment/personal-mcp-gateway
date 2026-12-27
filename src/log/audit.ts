// R10: the audit log, one JSON line per decision, in the user's data folder.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'

export type LogDecision = 'allowed' | 'blocked' | 'held' | 'approved' | 'denied' | 'expired' | 'quarantined'

export interface LogLine {
  time: string
  session: string
  tool: string
  args: unknown
  decision: LogDecision
  rule: string
  reason?: string
  approvalId?: string
  /** The whole quarantined item, for the user's review (R2). */
  item?: { id: string; text: string }
}

export class AuditLog {
  constructor(readonly path: string, private readonly now: () => Date = () => new Date()) {
    mkdirSync(dirname(path), { recursive: true })
  }

  write(line: Omit<LogLine, 'time'>): LogLine {
    const full: LogLine = { time: this.now().toISOString(), ...line }
    appendFileSync(this.path, `${JSON.stringify(full)}\n`, { mode: 0o600 })
    return full
  }

  read(): LogLine[] {
    if (!existsSync(this.path)) return []
    return readFileSync(this.path, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as LogLine)
  }
}
