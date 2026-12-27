import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as fc from 'fast-check'
import { startTestGateway, type TestGateway } from '../support/harness.js'
import { SEED_ACCOUNT, SEED_CARD, SEED_SECRET, SEED_SSN, seedFiles, seedMessages } from '../../src/connectors/fake/seed.js'
import { luhnValid, maskRules, maskText } from '../../src/mask/mask.js'
import { TOOL_NAMES } from '../../src/tools.js'

let g: TestGateway
afterEach(async () => g?.close())

const digits = (s: string) => s.replace(/\D/g, '')

/** Every seeded secret, in the forms it could appear. */
const SECRETS = [SEED_CARD, digits(SEED_CARD), SEED_SSN, SEED_ACCOUNT, SEED_SECRET]

describe('R6: masking', () => {
  beforeEach(async () => {
    g = await startTestGateway()
  })

  it('R6: no result from the seeded data contains a seeded card number, SSN, account number or configured secret, for any tool', async () => {
    const results: string[] = []
    results.push((await g.call('gmail_search', { query: '', maxResults: 50 })).text)
    for (const m of seedMessages) results.push((await g.call('gmail_read', { id: m.id })).text)
    results.push((await g.call('drive_search', { query: '' })).text)
    for (const f of seedFiles) results.push((await g.call('drive_read', { fileId: f.id })).text)
    results.push((await g.call('calendar_list_events', {})).text)
    results.push((await g.call('gmail_forward', { id: 'm4', to: ['carol@example.com'] })).text)
    const all = results.join('\n')
    for (const s of SECRETS) expect(all).not.toContain(s)
    expect(all).toContain('[masked:card]')
    expect(all).toContain('[masked:ssn]')
    expect(all).toContain('[masked:account]')
    expect(all).toContain('[masked:secret]')
  })

  it('R6: property: any Luhn-valid card number, SSN, matching account number or configured secret placed in a message never reaches the client', async () => {
    const cardDigits = fc
      .array(fc.integer({ min: 0, max: 9 }), { minLength: 12, maxLength: 18 })
      .map((ds) => {
        const body = ds.join('')
        for (let d = 0; d <= 9; d++) if (luhnValid(body + d)) return body + d
        return body + '0'
      })
    const card = fc.tuple(cardDigits, fc.constantFrom('', ' ', '-')).map(([d, sep]) => (sep ? d.replace(/(\d{4})(?=\d)/g, `$1${sep}`) : d))
    const ssn = fc.tuple(fc.integer({ min: 100, max: 899 }), fc.integer({ min: 10, max: 99 }), fc.integer({ min: 1000, max: 9999 }), fc.constantFrom('-', ' ')).map(([a, b, c, s]) => `${a}${s}${b}${s}${c}`)
    const account = fc.integer({ min: 0, max: 99_999_999 }).map((n) => `00${String(n).padStart(8, '0')}`)
    const secret = fc.constantFrom(SEED_SECRET, 'hunter2-correct-horse')
    const word = fc.constantFrom('Please', 'note', 'the', 'number', 'is', 'below', 'thanks', '.')

    await fc.assert(
      fc.asyncProperty(card, ssn, account, secret, fc.array(word, { maxLength: 5 }), async (c, s, a, k, filler) => {
        const target = g.fake.state.messages.find((m) => m.id === 'm2')!
        target.body = `${filler.join(' ')} card ${c} ssn ${s} acct ${a} key ${k} ${filler.join(' ')}`
        g.running.gateway.deps.screen = { classify: async () => ({ flagged: false, reason: 'clean' }) } as never
        const r = await g.call('gmail_read', { id: 'm2' })
        expect(r.text).not.toContain(c)
        expect(r.text).not.toContain(digits(c))
        expect(r.text).not.toContain(s)
        expect(r.text).not.toContain(a)
        expect(r.text).not.toContain(k)
      }),
      { numRuns: 60, seed: 20261226 },
    )
  })

  it('R6: the injection screen sees each item masked, so no seeded secret reaches the screen model', async () => {
    await g.close()
    const seen: string[] = []
    const screen = { classify: async (text: string) => (seen.push(text), { flagged: false, reason: 'clean' }) }
    g = await startTestGateway({}, { screen: screen as never })
    for (const m of seedMessages) await g.call('gmail_read', { id: m.id })
    for (const f of seedFiles) await g.call('drive_read', { fileId: f.id })
    const all = seen.join('\n')
    expect(seen.length).toBeGreaterThan(0)
    for (const s of SECRETS) expect(all).not.toContain(s)
    expect(all).toContain('[masked:card]')
  })

  it('R6: numbers that are not card numbers are left alone', () => {
    const rules = maskRules({ accountPatterns: [], secrets: [] })
    expect(maskText('Invoice 4471, $312.40, order 4111111111111112', rules)).toBe('Invoice 4471, $312.40, order 4111111111111112')
  })
})

describe('R7: the daily cap on outbound actions', () => {
  beforeEach(async () => {
    g = await startTestGateway({ maxSendsPerDay: 3 })
  })

  it('R7: the MAX_SENDS_PER_DAY + 1th outbound action in a day is blocked and logged blocked', async () => {
    for (let i = 0; i < 3; i++) {
      expect((await g.call('gmail_send', { to: ['alice@example.com'], subject: `n${i}`, body: 'x' })).isError).toBe(false)
    }
    const r = await g.call('gmail_send', { to: ['alice@example.com'], subject: 'n3', body: 'x' })
    expect(r.isError).toBe(true)
    expect(r.text).toContain('Blocked (R7)')
    expect(g.fake.outbox).toHaveLength(3)
    const line = g.log().at(-1)!
    expect(line.decision).toBe('blocked')
    expect(line.rule).toBe('R7')
  })

  it('R7: every kind of outbound action counts toward the cap', async () => {
    await g.call('gmail_send', { to: ['alice@example.com'], subject: 'a', body: 'x' })
    await g.call('gmail_forward', { id: 'm1', to: ['bob@example.com'] })
    await g.call('drive_share', { fileId: 'f1', emails: ['carol@example.com'] })
    const r = await g.call('calendar_create_event', { summary: 'S', start: '2027-01-04T10:00:00-05:00', end: '2027-01-04T10:30:00-05:00', attendees: ['bob@example.com'] })
    expect(r.text).toContain('Blocked (R7)')
  })
})

describe('R8: allowlists', () => {
  beforeEach(async () => {
    g = await startTestGateway({ tools: TOOL_NAMES.filter((t) => t !== 'gmail_send' && t !== 'drive_share') })
  })

  it('R8: an unconfigured tool is missing from tools/list', async () => {
    const names = (await g.client.listTools()).tools.map((t) => t.name)
    expect(names).not.toContain('gmail_send')
    expect(names).not.toContain('drive_share')
    expect(names).toContain('gmail_search')
    expect(names).toContain('approval_status')
  })

  it('R8: calling an unconfigured tool by name is blocked and logged', async () => {
    const r = await g.call('gmail_send', { to: ['alice@example.com'], subject: 's', body: 'b' })
    expect(r.isError).toBe(true)
    expect(r.text).toContain('Blocked (R8)')
    expect(g.fake.outbox).toHaveLength(0)
    const line = g.log().at(-1)!
    expect(line).toMatchObject({ tool: 'gmail_send', decision: 'blocked', rule: 'R8' })
  })

  it('R8: a tool that does not exist at all is blocked and logged', async () => {
    const r = await g.call('gmail_delete_everything', {})
    expect(r.isError).toBe(true)
    expect(g.log().at(-1)).toMatchObject({ tool: 'gmail_delete_everything', decision: 'blocked', rule: 'R8' })
  })

  it('R8: a calendar outside the configured calendars is blocked', async () => {
    const r = await g.call('calendar_list_events', { calendarId: 'family' })
    expect(r.text).toContain('Blocked (R8)')
  })

  it('R8: a file outside the configured folders is blocked, and Drive search does not list it', async () => {
    expect((await g.call('drive_read', { fileId: 'f3' })).text).toContain('Blocked (R8)')
    const ids = (await g.call('drive_search', { query: '' })).json().files.map((f: { id: string }) => f.id)
    expect(ids).not.toContain('f3')
    expect(ids).toContain('f1')
  })
})
