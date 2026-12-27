// Human approval for sends to non-contacts, over MCP elicitation (input_required on 2026-07-28 clients; the SDK turns
// it into elicitation/create for 2025-era clients).
//
// The client echoes `requestState` back on the retry, so it is attacker-controlled. It carries a single-use nonce and
// a digest of the exact message, HMAC-signed with a per-process key. An approval only counts when the retry carries a
// valid, unexpired, unused state for the same message: an approval cannot be forged, replayed, or reused for a
// different body or recipient list.
import { acceptedContent, inputRequired, inputResponse, type InputRequiredResult } from '@modelcontextprotocol/server'
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'

const APPROVAL_TTL_MS = 10 * 60_000
const approvalSchema = z.object({ approve: z.boolean().describe('Send this email') })

type Inputs = { inputResponses?: Record<string, unknown>; requestState?: string }

export type ApprovalOutcome = { status: 'approved' } | { status: 'declined' } | { status: 'ask'; result: InputRequiredResult }

export class ApprovalGate {
  private readonly key = randomBytes(32)
  private readonly pending = new Map<string, number>() // nonce -> expiry

  /** Decide whether `action` (any JSON-serialisable description of the exact send) is approved by the user. */
  check(action: unknown, prompt: string, req: Inputs): ApprovalOutcome {
    this.sweep()
    const digest = createHash('sha256').update(JSON.stringify(action)).digest('base64url')
    const nonce = this.verify(req.requestState, digest)
    if (nonce) {
      const answer = inputResponse(req.inputResponses, 'approval')
      if (answer.kind === 'elicit') {
        this.pending.delete(nonce) // single use, whatever the answer
        const content = acceptedContent(req.inputResponses, 'approval', approvalSchema)
        return content?.approve === true ? { status: 'approved' } : { status: 'declined' }
      }
    }
    return { status: 'ask', result: this.ask(digest, prompt) }
  }

  private ask(digest: string, message: string): InputRequiredResult {
    const nonce = randomBytes(16).toString('base64url')
    this.pending.set(nonce, Date.now() + APPROVAL_TTL_MS)
    const payload = `${nonce}.${digest}`
    return inputRequired({
      inputRequests: { approval: inputRequired.elicit({ message, requestedSchema: approvalSchema }) },
      requestState: `${payload}.${this.sign(payload)}`,
    })
  }

  /** Returns the nonce when the state is genuine, pending, and for this exact message. */
  private verify(state: string | undefined, digest: string): string | undefined {
    const [nonce, stateDigest, sig, ...rest] = state?.split('.') ?? []
    if (!nonce || !stateDigest || !sig || rest.length) return undefined
    const expected = Buffer.from(this.sign(`${nonce}.${stateDigest}`))
    const given = Buffer.from(sig)
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return undefined
    if (stateDigest !== digest) return undefined
    const expiry = this.pending.get(nonce)
    if (expiry === undefined || expiry < Date.now()) return undefined
    return nonce
  }

  private sign(payload: string): string {
    return createHmac('sha256', this.key).update(payload).digest('base64url')
  }

  private sweep(): void {
    const now = Date.now()
    for (const [n, exp] of this.pending) if (exp < now) this.pending.delete(n)
  }
}
