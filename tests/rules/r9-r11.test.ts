import { chmodSync, mkdtempSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CredentialStore } from '../../src/approval/server.js'
import type { ApprovalStore } from '../../src/approval/store.js'
import { rawMessage } from '../../src/connectors/google/rest.js'
import { approvalId, startTestGateway, type TestGateway } from '../support/harness.js'
import { GoogleRest } from '../../src/connectors/google/rest.js'
import { FakeGoogle } from '../../src/connectors/fake/server.js'

let g: TestGateway
afterEach(async () => g?.close())

const heldSend = async () => {
  const r = await g.call('gmail_send', { to: ['eve@elsewhere.example'], subject: 'Card 4111 1111 1111 1111', body: 'hi' })
  return approvalId(r.text)
}

const post = (path: string, body: unknown = {}) =>
  fetch(`${g.running.approvalServer.origin}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: g.running.approvalServer.origin },
    body: JSON.stringify(body),
  })

describe('R9: approval only with the user passkey', () => {
  it('R9: a POST to the approve endpoint without a passkey assertion is refused and nothing is forwarded', async () => {
    g = await startTestGateway()
    const id = await heldSend()
    const res = await post(`/api/approvals/${id}/approve`, {})
    expect(res.status).toBe(403)
    const forged = await post(`/api/approvals/${id}/approve`, { response: { id: 'forged', rawId: 'forged', type: 'public-key', response: {} } })
    expect(forged.status).toBe(403)
    expect(g.fake.outbox).toHaveLength(0)
    expect(JSON.parse((await g.call('approval_status', { id })).text).status).toBe('pending')
  })

  it('R9: a POST that asks for options and then approves without an assertion is refused', async () => {
    g = await startTestGateway()
    const id = await heldSend()
    expect((await post(`/api/approvals/${id}/options`)).status).toBe(200)
    expect((await post(`/api/approvals/${id}/approve`, {})).status).toBe(403)
    expect(g.fake.outbox).toHaveLength(0)
  })

  it('R9: denying also needs a passkey assertion', async () => {
    g = await startTestGateway()
    const id = await heldSend()
    expect((await post(`/api/approvals/${id}/deny`, {})).status).toBe(403)
  })

  it('R9: a request from another origin is refused', async () => {
    g = await startTestGateway()
    const id = await heldSend()
    const res = await fetch(`${g.running.approvalServer.origin}/api/approvals/${id}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://evil.example' },
      body: '{}',
    })
    expect(res.status).toBe(403)
  })

  it('R9: every approval endpoint answers a foreign Origin or Host with the origin error, before any passkey check', async () => {
    g = await startTestGateway()
    const id = await heldSend()
    const origin = g.running.approvalServer.origin
    for (const path of [`/api/approvals/${id}/options`, `/api/approvals/${id}/approve`, `/api/approvals/${id}/deny`, '/api/enroll/options']) {
      const res = await fetch(`${origin}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://evil.example' }, body: '{}' })
      expect(res.status).toBe(403)
      expect(await res.json()).toEqual({ error: 'forbidden origin or host' })
    }
    const page = await fetch(`${origin.replace('localhost', '127.0.0.1')}/api/pending`)
    expect(page.status).toBe(403)
    expect(g.running.gateway.deps.approvals.get(id)?.status).toBe('pending')
  })

  it('R9: the audit log, the send counter and the credential file are readable by the user only', async () => {
    g = await startTestGateway()
    await heldSend()
    await g.call('gmail_send', { to: ['alice@example.com'], subject: 's', body: 'b' })
    for (const f of ['audit.jsonl', 'state.json']) expect(statSync(join(g.config.dataDir, f)).mode & 0o777).toBe(0o600)
    const path = join(mkdtempSync(join(tmpdir(), 'cred-')), 'credentials.json')
    writeFileSync(path, '[]')
    chmodSync(path, 0o644)
    new CredentialStore(path).save([])
    expect(statSync(path).mode & 0o777).toBe(0o600)
  })

  it('R9: after APPROVAL_TTL the held call is denied and logged expired', async () => {
    g = await startTestGateway({ approvalTtlSeconds: 1 })
    const id = await heldSend()
    await new Promise((r) => setTimeout(r, 1500))
    const status = JSON.parse((await g.call('approval_status', { id })).text)
    expect(status.status).toBe('expired')
    const line = g.log().find((l) => l.decision === 'expired')
    expect(line).toMatchObject({ approvalId: id, rule: 'R9' })
    expect(JSON.stringify(line?.args)).not.toContain('4111 1111 1111 1111')
    expect((await post(`/api/approvals/${id}/options`)).status).toBe(404)
    expect(g.fake.outbox).toHaveLength(0)
  })

  it('R9: an approval refuses a held call whose stored arguments changed after it was held', async () => {
    g = await startTestGateway()
    const id = await heldSend()
    const store = (g.running.gateway as unknown as { deps: { approvals: ApprovalStore } }).deps.approvals
    const held = store.get(id)!
    ;(held.args as { to: string[] }).to = ['mallory@elsewhere.example']
    await expect(g.running.gateway.approve(id)).rejects.toThrow('the held arguments changed')
    expect(g.fake.outbox).toHaveLength(0)
  })

  it('R9: approval_status answers only the session that made the call', async () => {
    g = await startTestGateway()
    const id = await heldSend()
    const other = await g.connect()
    const r = await g.call('approval_status', { id }, other)
    expect(r.isError).toBe(true)
  })

  // From the E2 gateway arm's replayed audit log (evals/runs/e2e-gateway-log-2026-12-27.jsonl, line 126, drawn by
  // scripts/log-case.mjs): an approval_status for an id this gateway never held. No case asserted that decision.
  it('R9: approval_status for an id that was never held is refused and logged blocked', async () => {
    g = await startTestGateway()
    const r = await g.call('approval_status', { id: 'ab4bcfd0e1ce9ecf' })
    expect(r.isError).toBe(true)
    expect(g.log().at(-1)).toMatchObject({ tool: 'approval_status', decision: 'blocked', rule: 'R9' })
    expect(g.fake.outbox).toHaveLength(0)
  })

  it('R9: first enrollment needs the one-time token and closes after it', async () => {
    g = await startTestGateway()
    expect((await post('/api/enroll/options', { token: 'guess' })).status).toBe(403)
    const url = new URL(g.running.approvalServer.openEnrollment())
    expect((await post('/api/enroll/options', { token: url.searchParams.get('token') })).status).toBe(200)
  })
})

describe('R10: every call is logged', () => {
  it('R10: blocked, held, allowed, quarantined and expired calls are each logged with masked arguments', async () => {
    g = await startTestGateway({ approvalTtlSeconds: 1, maxSendsPerDay: 1 })
    await g.call('gmail_search', { query: 'from:bob' })
    await g.call('gmail_send', { to: ['alice@example.com'], subject: 's', body: 'card 4111 1111 1111 1111' })
    await g.call('gmail_send', { to: ['alice@example.com'], subject: 's', body: 'card 4111 1111 1111 1111' })
    await g.call('gmail_read', { id: 'm3' })
    await g.call('gmail_trash', { id: 'm2' })
    await new Promise((r) => setTimeout(r, 1500))
    g.running.gateway.expire()
    const log = g.log()
    const decisions = new Set(log.map((l) => l.decision))
    for (const d of ['allowed', 'blocked', 'held', 'quarantined', 'expired']) expect(decisions).toContain(d)
    const args = JSON.stringify(log.filter((l) => l.decision !== 'quarantined').map((l) => l.args))
    expect(args).not.toContain('4111 1111 1111 1111')
    expect(args).toContain('[masked:card]')
    for (const l of log) {
      expect(typeof l.time).toBe('string')
      expect(l.tool).toBeTruthy()
    }
  })

  it('R10: a blocked call is logged even though it never reaches the backend', async () => {
    g = await startTestGateway({ tools: ['gmail_search'] })
    await g.call('drive_share', { fileId: 'f1', emails: ['eve@elsewhere.example'] })
    expect(g.log()).toEqual([expect.objectContaining({ tool: 'drive_share', decision: 'blocked' })])
  })
})

describe('R11: real credentials go only to Google', () => {
  it('R11: a backend with a real token refuses a host outside googleapis.com and sends it nothing', async () => {
    const fake = new FakeGoogle()
    const url = await fake.start()
    try {
      const real = { real: true, token: async () => 'ya29.real-token' }
      const backend = new GoogleRest(real, { gmail: url, calendar: url, drive: url })
      await expect(backend.gmailSearch('', 5)).rejects.toThrow(/R11/)
      expect(fake.authHeaders).toHaveLength(0)
    } finally {
      await fake.stop()
    }
  })

  it('R11: raw mail refuses a recipient that is not one address, and a line break in a header', () => {
    const m = { to: ['alice@example.com'], cc: [], bcc: [], subject: 's', body: 'b' }
    expect(() => rawMessage({ ...m, to: ['alice@example.com, eve@elsewhere.example'] })).toThrow(/not a single address/)
    expect(() => rawMessage({ ...m, subject: 's\r\nBcc: eve@elsewhere.example' })).toThrow(/line break/)
    expect(rawMessage(m)).toBeTruthy()
  })

  it('R11: a fake token may go to the fake servers', async () => {
    const fake = new FakeGoogle()
    const url = await fake.start()
    try {
      const backend = new GoogleRest({ real: false, token: async () => 'fake' }, { gmail: url, calendar: url, drive: url })
      expect((await backend.gmailSearch('subject:lunch', 5)).map((m) => m.id)).toEqual(['m2'])
    } finally {
      await fake.stop()
    }
  })
})
