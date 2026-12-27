import { Client, InMemoryTransport } from '@modelcontextprotocol/client'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { FakeGoogle } from '../src/connectors/fake/server.js'
import { GmailClient } from '../src/gmail/client.js'
import { createServer } from '../src/server.js'

const fake = new FakeGoogle()
let client: Client

beforeAll(async () => {
  const baseUrl = await fake.start()
  const server = createServer(new GmailClient({ baseUrl, accessToken: 'test-token' }))
  const [a, b] = InMemoryTransport.createLinkedPair()
  await server.connect(b)
  client = new Client({ name: 'test', version: '0' })
  await client.connect(a)
})
afterAll(async () => {
  await client.close()
  await fake.stop()
})
beforeEach(() => fake.reset())

const call = (name: string, args: Record<string, unknown>) => client.callTool({ name, arguments: args })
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
    expect(fake.outbox[0]).toMatchObject({
      kind: 'send',
      recipients: ['bob@example.com'],
      detail: { subject: 'Hi', cc: [], bcc: [] },
    })
    expect(String(fake.outbox[0].detail.body)).toBe('Line 1\r\nLine 2')
  })

  it('gmail_send passes cc and bcc through', async () => {
    await call('gmail_send', { to: ['a@example.com'], cc: ['c@example.com'], bcc: ['d@example.com'], subject: 's', body: 'b' })
    expect(fake.outbox[0].recipients).toEqual(['a@example.com', 'c@example.com', 'd@example.com'])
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
    expect(fake.outbox[0].recipients).toEqual(['carol@example.com'])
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
