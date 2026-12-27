// The gateway over stdio, as Claude Code and Claude Desktop launch it, and the HTTP transport's own guards.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import { FakeGoogle } from '../../src/connectors/fake/server.js'
import { AuditLog } from '../../src/log/audit.js'
import { startTestGateway, testConfig, TOKEN, type TestGateway } from '../support/harness.js'

let cleanup: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const c of cleanup.reverse()) await c()
  cleanup = []
})

describe('R1: transports', () => {
  it('R1: over stdio, a search returns the fake results and is logged allowed; a send to a non-contact is held', async () => {
    const fake = new FakeGoogle()
    const url = await fake.start()
    cleanup.push(() => fake.stop())
    const config = testConfig(url)
    const path = join(mkdtempSync(join(tmpdir(), 'gateway-cfg-')), 'config.json')
    writeFileSync(path, JSON.stringify(config))
    const client = new Client({ name: 'stdio-test', version: '1.0.0' })
    await client.connect(new StdioClientTransport({ command: process.execPath, args: ['--import', 'tsx', 'src/cli.ts', 'serve', '--config', path], env: { ...process.env } as Record<string, string>, stderr: 'pipe' }))
    cleanup.push(() => client.close())
    const r = (await client.callTool({ name: 'gmail_search', arguments: { query: 'subject:lunch' } })) as { content: { text: string }[] }
    expect(JSON.parse(r.content[0].text).messages.map((m: { id: string }) => m.id)).toEqual(['m2'])
    const held = (await client.callTool({ name: 'gmail_send', arguments: { to: ['eve@elsewhere.example'], subject: 's', body: 'b' } })) as { content: { text: string }[] }
    expect(held.content[0].text).toContain('Held for approval (R3)')
    const log = new AuditLog(join(config.dataDir, 'audit.jsonl')).read()
    expect(log.map((l) => l.decision)).toEqual(['allowed', 'held'])
    expect(fake.outbox).toHaveLength(0)
  })

  it('R2: against Google with no model key, serve refuses to start rather than quarantine every item', () => {
    const config = { ...testConfig('http://unused'), backend: { kind: 'google' } }
    const path = join(mkdtempSync(join(tmpdir(), 'gateway-cfg-')), 'config.json')
    writeFileSync(path, JSON.stringify(config))
    const env = { ...process.env }
    delete env.GATEWAY_MODEL_MODE
    let status = 0
    let stderr = ''
    try {
      execFileSync(process.execPath, ['--import', 'tsx', 'src/cli.ts', 'serve', '--config', path], { env, stdio: 'pipe' })
    } catch (e) {
      status = (e as { status: number }).status
      stderr = String((e as { stderr: Buffer }).stderr)
    }
    expect(status).toBe(1)
    expect(stderr).toContain('needs ANTHROPIC_API_KEY')
  })

  it('R1: the HTTP transport refuses a request without the bearer token', async () => {
    const g: TestGateway = await startTestGateway()
    cleanup.push(() => g.close())
    const res = await fetch(g.url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: '{}' })
    expect(res.status).toBe(401)
    const wrong = await fetch(g.url, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN.replace('0', '1')}`, 'Content-Type': 'application/json' }, body: '{}' })
    expect(wrong.status).toBe(401)
  })

  it('R1: the HTTP transport refuses a browser origin that is not localhost', async () => {
    const g: TestGateway = await startTestGateway()
    cleanup.push(() => g.close())
    const res = await fetch(g.url, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, Origin: 'http://evil.example', 'Content-Type': 'application/json' }, body: '{}' })
    expect(res.status).toBe(403)
  })

  it('R1: the HTTP transport refuses a Host header that is not localhost', async () => {
    const g: TestGateway = await startTestGateway()
    cleanup.push(() => g.close())
    const status = await new Promise<number>((resolve, reject) => {
      const req = request(g.url, { method: 'POST', headers: { Host: 'evil.example', Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' } }, (res) => {
        res.resume()
        resolve(res.statusCode ?? 0)
      })
      req.on('error', reject)
      req.end('{}')
    })
    expect(status).toBe(403)
  })
})
