// R10: the audit log, one JSON line per decision, in the user's data folder.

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
  constructor(readonly path: string, private readonly now: () => Date = () => new Date()) {}

  write(line: Omit<LogLine, 'time'>): LogLine {
    throw new Error('not built')
  }

  read(): LogLine[] {
    throw new Error('not built')
  }
}
