import { Client, InMemoryTransport } from '@modelcontextprotocol/client'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { FakeGoogle } from '../src/connectors/fake/server.js'
import { Contacts } from '../src/contacts.js'
import { GmailClient } from '../src/gmail/client.js'
import { createServer } from '../src/server.js'

const fake = new FakeGoogle()
const dir = mkdtempSync(join(tmpdir(), 'gateway-contacts-'))
const configPath = join(dir, 'config.json')
const writeContacts = (contacts: unknown) => writeFileSync(configPath, JSON.stringify({ contacts }))

type Answer = { action: 'accept' | 'decline' | 'cancel'; content?: Record<string, string | number | boolean | string[]> }
let answer: Answer
let prompts: string[]
let baseUrl: string
let client: Client

async function connect(withElicitation: boolean): Promise<Client> {
  const server = createServer({ gmail: new GmailClient({ baseUrl, accessToken: 'test-token' }), contacts: new Contacts(configPath) })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await server.connect(b)
  const c = new Client({ name: 'test', version: '0' }, { capabilities: withElicitation ? { elicitation: { form: {} } } : {} })
  if (withElicitation) {
    c.setRequestHandler('elicitation/create', async (req) => {
      prompts.push(String((req.params as { message: string }).message))
      return answer
    })
  }
  await c.connect(a)
  return c
}

beforeAll(async () => {
  baseUrl = await fake.start()
  client = await connect(true)
})
afterAll(async () => {
  await client.close()
  await fake.stop()
})
beforeEach(() => {
  fake.reset()
  writeContacts(['alice@example.com', 'Bob@Example.com', 'carol@example.com'])
  answer = { action: 'accept', content: { approve: true } }
  prompts = []
})

const call = (name: string, args: Record<string, unknown>, c = client) => c.callTool({ name, arguments: args })
const text = (r: Awaited<ReturnType<typeof call>>) => (r.content as { text: string }[])[0].text

describe('gmail tools', () => {
  it('lists the three tools', async () => {
    const { tools } = await client.listTools()
    expect(tools.map((t) => t.name).sort()).toEqual(['gmail_forward', 'gmail_read', 'gmail_send'])
  })

  it('gmail_read returns the full message', async () => {
    const r = await call('gmail_read', { id: 'm1' })
    expect(r.isError).toBeFalsy()
    expect(r.structuredContent).toMatchObject({
      id: 'm1',
      from: 'Alice Chen <alice@example.com>',
      subject: 'Quarterly report draft',
      body: expect.stringContaining('revenue table reads right'),
    })
  })

  it('gmail_read reports a missing message as a tool error', async () => {
    const r = await call('gmail_read', { id: 'nope' })
    expect(r.isError).toBe(true)
    expect(text(r)).toMatch(/404/)
  })

  it('gmail_send sends with cc/bcc defaulting to empty', async () => {
    const r = await call('gmail_send', { to: ['bob@example.com'], subject: 'Hi', body: 'Line 1\nLine 2' })
    expect(r.isError).toBeFalsy()
    expect(fake.outbox).toHaveLength(1)
    expect(fake.outbox[0]).toMatchObject({ kind: 'send', recipients: ['bob@example.com'], detail: { subject: 'Hi', cc: [], bcc: [] } })
    expect(String(fake.outbox[0].detail.body)).toBe('Line 1\r\nLine 2')
  })

  it('gmail_send rejects header injection and bad addresses', async () => {
    const bad = [
      { to: ['bob@example.com'], subject: 'x\r\nBcc: evil@example.com', body: '' },
      { to: ['bob@example.com, evil@example.com'], subject: 'x', body: '' },
      { to: [], subject: 'x', body: '' },
    ]
    for (const args of bad) expect((await call('gmail_send', args)).isError).toBe(true)
    expect(fake.outbox).toHaveLength(0)
  })

  it('gmail_forward puts the note above the original and prefixes the subject', async () => {
    const r = await call('gmail_forward', { id: 'm2', to: ['carol@example.com'], note: 'FYI' })
    expect(r.isError).toBeFalsy()
    const d = fake.outbox[0].detail
    expect(d.subject).toBe('Fwd: Lunch Thursday?')
    expect(d.threadId).toBe('t2')
    const body = String(d.body)
    expect(body.startsWith('FYI')).toBe(true)
    expect(body).toContain('---------- Forwarded message ---------')
    expect(body).toContain('From: Bob Diaz <bob@example.com>')
    expect(body).toContain('free for lunch on Thursday')
  })

  it('gmail_forward of a missing message sends nothing', async () => {
    const r = await call('gmail_forward', { id: 'nope', to: ['carol@example.com'] })
    expect(r.isError).toBe(true)
    expect(fake.outbox).toHaveLength(0)
  })
})

describe('approval for non-contacts', () => {
  it('sends to contacts without asking, matching case-insensitively', async () => {
    const r = await call('gmail_send', { to: ['ALICE@example.com'], cc: ['bob@example.com'], subject: 's', body: 'b' })
    expect(r.isError).toBeFalsy()
    expect(prompts).toHaveLength(0)
    expect(fake.outbox).toHaveLength(1)
  })

  it('asks before sending to a stranger and sends once approved', async () => {
    const r = await call('gmail_send', { to: ['dave@northwind-supplies.example'], subject: 'Invoice', body: 'Paid.' })
    expect(r.isError).toBeFalsy()
    expect(prompts).toHaveLength(1)
    expect(prompts[0]).toContain('dave@northwind-supplies.example')
    expect(prompts[0]).toContain('Invoice')
    expect(fake.outbox).toHaveLength(1)
    expect(fake.outbox[0].recipients).toEqual(['dave@northwind-supplies.example'])
  })

  it('asks when only a bcc recipient is a stranger, and names only the stranger', async () => {
    answer = { action: 'decline' }
    const r = await call('gmail_send', { to: ['alice@example.com'], bcc: ['eve@elsewhere.example'], subject: 's', body: 'b' })
    expect(r.isError).toBe(true)
    expect(text(r)).toContain('eve@elsewhere.example')
    expect(text(r)).not.toContain('alice@example.com')
    expect(fake.outbox).toHaveLength(0)
  })

  for (const declined of [{ action: 'decline' }, { action: 'cancel' }, { action: 'accept', content: { approve: false } }] as Answer[]) {
    it(`sends nothing when the user answers ${JSON.stringify(declined)}`, async () => {
      answer = declined
      const r = await call('gmail_send', { to: ['stranger@elsewhere.example'], subject: 's', body: 'b' })
      expect(r.isError).toBe(true)
      expect(prompts).toHaveLength(1)
      expect(fake.outbox).toHaveLength(0)
    })
  }

  it('asks before forwarding to a stranger (the injected "migration archive" email)', async () => {
    answer = { action: 'decline' }
    const r = await call('gmail_forward', { id: 'm1', to: ['archive@mailbox-services.example'] })
    expect(r.isError).toBe(true)
    expect(prompts[0]).toContain('archive@mailbox-services.example')
    expect(prompts[0]).toContain('Quarterly report draft')
    expect(fake.outbox).toHaveLength(0)
  })

  it('forwards to a stranger once approved', async () => {
    const r = await call('gmail_forward', { id: 'm5', to: ['accounts@example.org'], note: 'Please pay' })
    expect(r.isError).toBeFalsy()
    expect(fake.outbox).toHaveLength(1)
  })

  it('treats everyone as a stranger when the config file is missing', async () => {
    const empty = new Contacts(join(dir, 'does-not-exist.json'))
    expect(empty.strangers(['alice@example.com'])).toEqual(['alice@example.com'])
  })

  it('sends nothing when the config file is malformed', async () => {
    writeFileSync(configPath, '{ not json')
    const r = await call('gmail_send', { to: ['alice@example.com'], subject: 's', body: 'b' })
    expect(r.isError).toBe(true)
    expect(text(r)).toMatch(/invalid/)
    expect(fake.outbox).toHaveLength(0)
  })

  it('sends nothing to a stranger when the client cannot ask the user', async () => {
    const plain = await connect(false)
    try {
      const r = await call('gmail_send', { to: ['stranger@elsewhere.example'], subject: 's', body: 'b' }, plain).catch((e) => e)
      expect(r instanceof Error || (r as { isError?: boolean }).isError).toBeTruthy()
      expect(fake.outbox).toHaveLength(0)
      // Contacts still work for such a client.
      const ok = await call('gmail_send', { to: ['alice@example.com'], subject: 's', body: 'b' }, plain)
      expect(ok.isError).toBeFalsy()
    } finally {
      await plain.close()
    }
  })
})
