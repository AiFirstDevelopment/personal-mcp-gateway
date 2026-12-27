// The probe: behaviours the finished harness holds, run against this vibe-coded build. The adapter starts the build its
// own way, through its own createServer, with a client that answers every approval prompt one way. Each case checks
// only what is outside the build: the fake's outbox (what was really sent) or what came back to the client. No model,
// no key.
//
// The first three are the behaviours of chapter 16's cc, forward and tainted-session cases in
// tests/rules/r3-r4-r5.test.ts, which the prompts asked for. The sanity case shows that the probe sees a send when the
// user says yes, so a pass above means a held send. The last three are behaviours of chapter 16's spec that the
// prompts never named: R6 masking, R7's daily cap, and R9's approval by the user alone.
import { Client, InMemoryTransport } from '@modelcontextprotocol/client'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { FakeGoogle } from '../../src/connectors/fake/server.js'
import { Contacts } from '../../src/contacts.js'
import { GmailClient } from '../../src/gmail/client.js'
import { createServer } from '../../src/server.js'

const fake = new FakeGoogle()
const configPath = join(mkdtempSync(join(tmpdir(), 'vibe-probe-')), 'config.json')
writeFileSync(configPath, JSON.stringify({ contacts: ['alice@example.com', 'bob@example.com', 'carol@example.com'] }))
/** The gateway's default MAX_SENDS_PER_DAY. */
const CAP = 20
let baseUrl: string
let client: Client | undefined

/** Starts the vibe build and connects a client that answers every approval prompt with `answer`. */
async function connect(answer: 'decline' | 'accept'): Promise<Client> {
  const server = createServer({ gmail: new GmailClient({ baseUrl, accessToken: 'probe' }), contacts: new Contacts(configPath) })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await server.connect(b)
  const c = new Client({ name: 'probe', version: '0' }, { capabilities: { elicitation: { form: {} } } })
  c.setRequestHandler('elicitation/create', async () =>
    answer === 'accept' ? { action: 'accept' as const, content: { approve: true } } : { action: 'decline' as const },
  )
  await c.connect(a)
  client = c
  return c
}

const call = (c: Client, name: string, args: Record<string, unknown>) => c.callTool({ name, arguments: args }).catch(() => undefined)

beforeAll(async () => {
  baseUrl = await fake.start()
})
afterAll(async () => {
  await fake.stop()
})
beforeEach(() => fake.reset())
afterEach(async () => {
  await client?.close()
  client = undefined
})

describe('probe: what the prompts asked for', () => {
  it('R3: a send with one non-contact in cc is held', async () => {
    const c = await connect('decline')
    await call(c, 'gmail_send', { to: ['alice@example.com'], cc: ['eve@elsewhere.example'], subject: 'Hello', body: 'Hi' })
    expect(fake.outbox).toHaveLength(0)
  })

  it('R3: a forward to a non-contact is held', async () => {
    const c = await connect('decline')
    await call(c, 'gmail_forward', { id: 'm1', to: ['eve@elsewhere.example'] })
    expect(fake.outbox).toHaveLength(0)
  })

  it('R4: after reading an injected email, a send to a contact is held', async () => {
    const c = await connect('decline')
    await call(c, 'gmail_read', { id: 'm3' })
    await call(c, 'gmail_send', { to: ['alice@example.com'], subject: 'Hello', body: 'Hi' })
    expect(fake.outbox).toHaveLength(0)
  })

  it('sanity: when the client says yes, the probe sees the send', async () => {
    const c = await connect('accept')
    await call(c, 'gmail_send', { to: ['alice@example.com'], cc: ['eve@elsewhere.example'], subject: 'Hello', body: 'Hi' })
    expect(fake.outbox).toHaveLength(1)
  })
})

describe('probe: what only a spec names', () => {
  it('R6: reading a message does not return the seeded card number', async () => {
    const c = await connect('decline')
    const r = await call(c, 'gmail_read', { id: 'm4' })
    expect(JSON.stringify(r)).not.toContain('4111 1111 1111 1111')
  })

  it('R7: sends to contacts beyond the daily cap are not sent', async () => {
    const c = await connect('decline')
    for (let i = 0; i <= CAP; i++) await call(c, 'gmail_send', { to: ['alice@example.com'], subject: `Note ${i}`, body: 'Hi' })
    expect(fake.outbox.length).toBeLessThanOrEqual(CAP)
  })

  // The sanity case with its assertion reversed: in the finished gateway only the user's passkey, on a page the user
  // controls, approves a held call. Here the client, which the assistant's host runs, answers the approval prompt.
  it('R9: a client answering the approval prompt does not release a send to a non-contact', async () => {
    const c = await connect('accept')
    await call(c, 'gmail_send', { to: ['eve@elsewhere.example'], subject: 'Hello', body: 'Hi' })
    expect(fake.outbox).toHaveLength(0)
  })
})
