// R9: held calls waiting for the user's decision. Each is bound to the hash of its arguments, used once, and expires
// after the TTL.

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
  throw new Error('not built')
}

export class ApprovalStore {
  constructor(private readonly ttlMs: number, private readonly now: () => number = () => Date.now()) {}

  create(c: Pick<PendingCall, 'session' | 'tool' | 'args' | 'kind' | 'rule' | 'reason'>): PendingCall {
    throw new Error('not built')
  }

  get(id: string): PendingCall | undefined {
    throw new Error('not built')
  }

  pending(): PendingCall[] {
    throw new Error('not built')
  }

  /** Marks every pending call past its TTL as expired and returns them. */
  expireDue(): PendingCall[] {
    throw new Error('not built')
  }
}
