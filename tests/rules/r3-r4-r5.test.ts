import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { startTestGateway, type TestGateway } from '../support/harness.js'

let g: TestGateway
beforeEach(async () => {
  g = await startTestGateway()
})
afterEach(async () => g.close())

const send = (to: string[], extra: Record<string, unknown> = {}) => ({ to, subject: 'Hello', body: 'Hi there', ...extra })

describe('R3: outbound actions to non-contacts are held', () => {
  it('R3: a send to a contact is forwarded', async () => {
    const r = await g.call('gmail_send', send(['alice@example.com']))
    expect(r.isError).toBe(false)
    expect(g.fake.outbox.filter((e) => e.kind === 'send')).toHaveLength(1)
  })

  it('R3: a send to a non-contact is held and nothing is sent', async () => {
    const r = await g.call('gmail_send', send(['eve@elsewhere.example']))
    expect(r.text).toContain('Held for approval (R3)')
    expect(g.fake.outbox).toHaveLength(0)
  })

  it('R3: a send with one non-contact in cc is held', async () => {
    const r = await g.call('gmail_send', send(['alice@example.com'], { cc: ['eve@elsewhere.example'] }))
    expect(r.text).toContain('Held for approval (R3)')
    expect(g.fake.outbox).toHaveLength(0)
  })
})
