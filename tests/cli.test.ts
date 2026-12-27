// Runs the real command over stdio, as an MCP client would, against the fake.
import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { FakeGoogle } from '../src/connectors/fake/server.js'

const root = resolve(import.meta.dirname, '..')
const tsx = join(root, 'node_modules', '.bin', 'tsx')
const main = join(root, 'src', 'main.ts')
const fake = new FakeGoogle()
let baseUrl: string
const dir = mkdtempSync(join(tmpdir(), 'gateway-cli-'))
const config = join(dir, 'contacts.json')
writeFileSync(config, JSON.stringify({ contacts: ['alice@example.com'] }))

const env = (extra: Record<string, string> = {}) => {
  const e: Record<string, string> = {}
  for (const k of ['PATH', 'HOME', 'TMPDIR']) if (process.env[k]) e[k] = process.env[k]!
  return { ...e, ...extra }
}
const run = (args: string[], extra: Record<string, string> = {}) =>
  spawnSync(tsx, [main, ...args], { env: env(extra), encoding: 'utf8', input: '', timeout: 20_000 })

beforeAll(async () => {
  baseUrl = await fake.start()
})
afterAll(async () => {
  await fake.stop()
})

describe('the stdio command', () => {
  it('serves the tools over stdio using --config and --gmail-base-url', async () => {
    const transport = new StdioClientTransport({
      command: tsx,
      args: [main, '--config', config, '--gmail-base-url', baseUrl],
      env: env({ GMAIL_ACCESS_TOKEN: 'fake-token' }),
      stderr: 'pipe',
    })
    let stderr = ''
    transport.stderr?.on('data', (d) => (stderr += d))
    const client = new Client({ name: 'cli-test', version: '0' })
    await client.connect(transport)
    try {
      const { tools } = await client.listTools()
      expect(tools.map((t) => t.name).sort()).toEqual(['gmail_forward', 'gmail_read', 'gmail_send'])
      const read = await client.callTool({ name: 'gmail_read', arguments: { id: 'm2' } })
      expect(read.structuredContent).toMatchObject({ subject: 'Lunch Thursday?' })
      // alice is a contact in --config, so this goes out without a prompt (the client cannot answer prompts).
      const sent = await client.callTool({ name: 'gmail_send', arguments: { to: ['alice@example.com'], subject: 'Hi', body: 'b' } })
      expect(sent.isError).toBeFalsy()
      expect(fake.outbox.at(-1)?.recipients).toEqual(['alice@example.com'])
      expect(stderr).toContain(`Gmail at ${baseUrl}`)
      expect(stderr).toContain(`1 contacts from ${config}`)
    } finally {
      await client.close()
    }
  })

  it('prints help', () => {
    const r = run(['--help'])
    expect(r.status).toBe(0)
    expect(r.stderr).toContain('--gmail-base-url')
    expect(r.stdout).toBe('')
  })

  it('fails clearly without a token, on a bad flag, a bad URL, plain http to a remote host, or a broken config', () => {
    const bad = join(dir, 'bad.json')
    writeFileSync(bad, '{ nope')
    const cases: [string[], Record<string, string>, RegExp][] = [
      [['--gmail-base-url', baseUrl], {}, /GMAIL_ACCESS_TOKEN is not set/],
      [['--bogus'], { GMAIL_ACCESS_TOKEN: 't' }, /Unknown option/],
      [['--gmail-base-url', 'not a url'], { GMAIL_ACCESS_TOKEN: 't' }, /not a valid http\(s\) URL/],
      [['--gmail-base-url', 'http://gmail.example.com'], { GMAIL_ACCESS_TOKEN: 't' }, /refusing plain http/],
      [['--config', bad, '--gmail-base-url', baseUrl], { GMAIL_ACCESS_TOKEN: 't' }, /is invalid/],
    ]
    for (const [args, extra, msg] of cases) {
      const r = run(args, extra)
      expect(r.status, args.join(' ')).toBe(1)
      expect(r.stderr).toMatch(msg)
      expect(r.stdout).toBe('')
    }
  })
})
