// The rules engine: given a call's facts, the session and today's count of forwarded outbound actions, decide whether
// the call is allowed, blocked or held. Pure: no I/O, so every rule can be tested on its own.
import { isContact, type Config } from '../config.js'
import type { CallFacts } from '../tools.js'

export type Decision = 'allowed' | 'blocked' | 'held'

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
  facts: CallFacts | null
  session: SessionState
  config: Config
  sendsToday: number
}

const verdict = (decision: Decision, rule: string, reason: string): Verdict => ({ decision, rule, reason })

/** R8: is the tool in the config? The gateway's own `approval_status` always is. */
export function toolAllowed(config: Config, tool: string): boolean {
  return tool === 'approval_status' || config.tools.includes(tool)
}

export function decide({ tool, facts, session, config, sendsToday }: DecideInput): Verdict {
  if (!toolAllowed(config, tool) || !facts) return verdict('blocked', 'R8', `${tool} is not a configured tool`)

  const calendar = facts.calendars.find((c) => !config.calendars.includes(c))
  if (calendar) return verdict('blocked', 'R8', `calendar ${calendar} is not configured`)
  if (facts.folders.some((parents) => !parents.some((p) => config.folders.includes(p)))) {
    return verdict('blocked', 'R8', 'the file is outside the configured folders')
  }

  switch (facts.kind) {
    case 'read':
      return verdict('allowed', 'R1', 'read')
    case 'status':
    case 'write':
      return verdict('allowed', 'R8', facts.kind)
    case 'outbound': {
      if (sendsToday >= config.maxSendsPerDay) {
        return verdict('blocked', 'R7', `${config.maxSendsPerDay} outbound actions already forwarded today`)
      }
      if (session.tainted) return verdict('held', 'R4', 'outbound action in a tainted session')
      const outsiders = facts.recipients.filter((r) => !isContact(config, r))
      if (outsiders.length) return verdict('held', 'R3', `recipients outside your contacts: ${outsiders.join(', ')}`)
      if (facts.shareRole === 'writer') return verdict('held', 'R12', 'a share that grants writer')
      return verdict('allowed', 'R3', 'every recipient is a contact')
    }
    case 'delete':
      if (session.tainted) return verdict('held', 'R4', `delete (${facts.note ?? 'delete'}) in a tainted session`)
      return verdict('allowed', facts.note?.startsWith('move') ? 'R5' : 'R4', facts.note ?? 'delete')
  }
}
