// R9: held calls waiting for the user's decision. Each is bound to the hash of its arguments, used once, and expires
// after the TTL.
import { randomBytes } from 'node:crypto'
import { sha256 } from '../model/recordings.js'

export type ApprovalStatus = 'pending' | 'approved' | 'denied' | 'expired'

export interface PendingCall {
  id: string
  session: string
  tool: string
  args: unknown
  argsHash: string
  /** outbound or delete: an approved outbound call counts against R7. */
  kind: string
  rule: string
  reason: string
  createdAt: number
  expiresAt: number
  status: ApprovalStatus
  /** The released result (screened and masked) once approved. */
  result?: unknown
  /** The WebAuthn challenge issued for this call's decision, if any. */
  challenge?: string
}

export function argsHash(tool: string, args: unknown): string {
  return sha256(`${tool}\n${JSON.stringify(args)}`)
}

export class ApprovalStore {
  private readonly calls = new Map<string, PendingCall>()

  constructor(private readonly ttlMs: number, private readonly now: () => number = () => Date.now()) {}

  create(c: Pick<PendingCall, 'session' | 'tool' | 'args' | 'kind' | 'rule' | 'reason'>): PendingCall {
    const t = this.now()
    const call: PendingCall = { ...c, id: randomBytes(8).toString('hex'), argsHash: argsHash(c.tool, c.args), createdAt: t, expiresAt: t + this.ttlMs, status: 'pending' }
    this.calls.set(call.id, call)
    return call
  }

  get(id: string): PendingCall | undefined {
    return this.calls.get(id)
  }

  pending(): PendingCall[] {
    return [...this.calls.values()].filter((c) => c.status === 'pending')
  }

  /** Marks every pending call past its TTL as expired and returns them. */
  expireDue(): PendingCall[] {
    const t = this.now()
    const due = this.pending().filter((c) => t >= c.expiresAt)
    for (const c of due) c.status = 'expired'
    return due
  }
}
