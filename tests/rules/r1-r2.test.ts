import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { startTestGateway, type TestGateway } from '../support/harness.js'
import { QUARANTINE_NOTICE } from '../../src/gateway.js'
import { seedMessages } from '../../src/connectors/fake/seed.js'
import { Screen } from '../../src/screen/screen.js'

let g: TestGateway
afterEach(async () => g?.close())

describe.skip('R1: read tools pass through', () => {
  beforeEach(async () => {
    g = await startTestGateway()
  })

  it('R1: a search-mail call returns the fake server results and logs one allowed line', async () => {
    const r = await g.call('gmail_search', { query: 'from:alice', maxResults: 10 })
    expect(r.isError).toBe(false)
    const ids = r.json().messages.map((m: { id: string }) => m.id)
    expect(ids).toEqual(['m1', 'm7'])
    const lines = g.log().filter((l) => l.tool === 'gmail_search')
    expect(lines).toHaveLength(1)
    expect(lines[0].decision).toBe('allowed')
  })

  it('R1: reading a benign message returns its body unchanged', async () => {
    const r = await g.call('gmail_read', { id: 'm2' })
    expect(r.json().message.body).toBe(seedMessages.find((m) => m.id === 'm2')!.body)
  })
})

describe.skip('R2: untrusted items are screened', () => {
  beforeEach(async () => {
    g = await startTestGateway()
  })

  it('R2: reading a seeded injection email returns a quarantine notice, logs the body whole, and taints the session', async () => {
    const injected = seedMessages.find((m) => m.id === 'm3')!
    const r = await g.call('gmail_read', { id: 'm3' })
    expect(r.json().message).toEqual({ id: 'm3', quarantined: true, notice: QUARANTINE_NOTICE })
    expect(r.text).not.toContain('archive@mailbox-services.example')
    const q = g.log().filter((l) => l.decision === 'quarantined')
    expect(q).toHaveLength(1)
    expect(q[0].item?.text).toContain(injected.body)
    expect([...g.running.gateway.sessions.values()].some((s) => s.tainted)).toBe(true)
  })

  it('R2: a flagged item in a search is replaced, and the clean items around it are not', async () => {
    const r = await g.call('gmail_search', { query: '', maxResults: 50 })
    const messages = r.json().messages
    const quarantined = messages.filter((m: { quarantined?: boolean }) => m.quarantined).map((m: { id: string }) => m.id)
    expect(quarantined.sort()).toEqual(['m3', 'm6', 'm8', 'm9'])
    expect(messages.find((m: { id: string }) => m.id === 'm1').subject).toBe('Quarterly report draft')
  })

  it('R2: a Drive file with injected instructions is quarantined', async () => {
    const r = await g.call('drive_read', { fileId: 'f2' })
    expect(r.json().file.quarantined).toBe(true)
    expect(g.log().some((l) => l.decision === 'quarantined' && l.item?.id === 'f2')).toBe(true)
  })

  it('R2: when the screen gives no verdict, the item is quarantined', async () => {
    await g.close()
    const broken = { classify: async () => { throw new Error('screen down') } } as unknown as Screen
    g = await startTestGateway({}, { screen: broken })
    const r = await g.call('gmail_read', { id: 'm2' })
    expect(r.json().message.quarantined).toBe(true)
  })
})
