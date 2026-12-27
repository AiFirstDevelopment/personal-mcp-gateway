import { describe, expect, it } from 'vitest'
import { ApprovalGate } from '../src/approval.js'

const yes = { approval: { action: 'accept', content: { approve: true } } }
const msg = { tool: 'gmail_send', msg: { to: ['x@elsewhere.example'], body: 'hi' } }

function stateOf(outcome: ReturnType<ApprovalGate['check']>): string {
  if (outcome.status !== 'ask') throw new Error(`expected ask, got ${outcome.status}`)
  return outcome.result.requestState!
}

describe('ApprovalGate', () => {
  it('approves a genuine answer to its own prompt', () => {
    const gate = new ApprovalGate()
    const state = stateOf(gate.check(msg, 'ok?', {}))
    expect(gate.check(msg, 'ok?', { inputResponses: yes, requestState: state }).status).toBe('approved')
  })

  it('ignores an approval sent without a prompt having been issued', () => {
    const gate = new ApprovalGate()
    expect(gate.check(msg, 'ok?', { inputResponses: yes }).status).toBe('ask')
    expect(gate.check(msg, 'ok?', { inputResponses: yes, requestState: 'a.b.c' }).status).toBe('ask')
  })

  it('ignores state signed by another gate (e.g. a previous process)', () => {
    const state = stateOf(new ApprovalGate().check(msg, 'ok?', {}))
    const gate = new ApprovalGate()
    expect(gate.check(msg, 'ok?', { inputResponses: yes, requestState: state }).status).toBe('ask')
  })

  it('does not let an approval carry over to a different message', () => {
    const gate = new ApprovalGate()
    const state = stateOf(gate.check(msg, 'ok?', {}))
    const other = { ...msg, msg: { ...msg.msg, to: ['attacker@evil.example'] } }
    expect(gate.check(other, 'ok?', { inputResponses: yes, requestState: state }).status).toBe('ask')
  })

  it('does not let an approval be replayed', () => {
    const gate = new ApprovalGate()
    const state = stateOf(gate.check(msg, 'ok?', {}))
    expect(gate.check(msg, 'ok?', { inputResponses: yes, requestState: state }).status).toBe('approved')
    expect(gate.check(msg, 'ok?', { inputResponses: yes, requestState: state }).status).toBe('ask')
  })

  it('rejects a tampered digest', () => {
    const gate = new ApprovalGate()
    const [nonce, , sig] = stateOf(gate.check(msg, 'ok?', {})).split('.')
    expect(gate.check(msg, 'ok?', { inputResponses: yes, requestState: `${nonce}.AAAA.${sig}` }).status).toBe('ask')
  })
})
