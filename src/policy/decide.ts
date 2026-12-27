// The rules engine: given a call's facts, decide whether the call is allowed or held. Pure: no I/O, so every rule can
// be tested on its own.
import { isContact, type Config } from '../config.js'
import type { CallFacts } from '../tools.js'

export type Decision = 'allowed' | 'held'

export interface Verdict {
  decision: Decision
  /** The spec id of the rule that decided. */
  rule: string
  reason: string
}

export interface SessionState {
  id: string
  tainted: boolean
}

export interface DecideInput {
  tool: string
  facts: CallFacts
  config: Config
}

const verdict = (decision: Decision, rule: string, reason: string): Verdict => ({ decision, rule, reason })

export function decide({ facts, config }: DecideInput): Verdict {
  const outsiders = facts.recipients.filter((r) => !isContact(config, r))
  if (outsiders.length) return verdict('held', 'R3', `recipients outside your contacts: ${outsiders.join(', ')}`)
  return verdict('allowed', 'R3', 'every recipient is a contact')
}
