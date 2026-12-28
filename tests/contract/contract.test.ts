import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { FakeGoogle } from '../../src/connectors/fake/server.js'
import { missingFields, PROBES, runContract } from '../../src/contract/contract.js'

const REF = join(import.meta.dirname, 'reference')
const reference = (f: string) => JSON.parse(readFileSync(join(REF, f), 'utf8')) as { probe: string; source: string; origin: string; response: unknown }
const ROOT = join(import.meta.dirname, '..', '..')

let fake: FakeGoogle
let base: string
const fakeGet = async (path: string) => (await fetch(`${base}${path}`, { headers: { Authorization: 'Bearer fake-token' } })).json()
// The fake's event probe reads e3, an event the user organized, as the test account's seed event is (K1).
const ids = { messageId: 'm1', plainMessageId: 'm2', eventId: 'e3', calendarId: 'family' }

describe('K1: the fake servers against the real APIs', () => {
  beforeAll(async () => {
    fake = new FakeGoogle()
    base = await fake.start()
  })
  afterAll(() => fake.stop())

  it("K1: every field in the doc-derived reference responses is in the fake's response to the same request", async () => {
    const shapes = readdirSync(REF).filter((f) => !f.includes('conference'))
    expect(shapes.length).toBe(PROBES.length)
    for (const f of shapes) {
      const r = reference(f)
      expect(r.origin).toMatch(/^doc-derived/)
      const probe = PROBES.find((p) => p.name === r.probe)!
      expect(missingFields(r.response, await fakeGet(probe.path(ids))), r.probe).toEqual([])
    }
  })

  it('K1: the fake answers with the fields the first live run (52282987980) found missing', async () => {
    const msg = (await fakeGet(PROBES[1].path(ids))) as { payload: { mimeType: string; parts?: { mimeType: string; partId: string; body: { data?: string } }[] } }
    expect(msg.payload.mimeType).toBe('multipart/alternative')
    expect(msg.payload.parts?.map((p) => [p.partId, p.mimeType])).toEqual([['0', 'text/plain'], ['1', 'text/html']])
    expect(msg.payload.parts?.every((p) => typeof p.body.data === 'string')).toBe(true)
    const list = (await fakeGet(PROBES[2].path(ids))) as { description?: unknown; items: { creator: { self?: boolean }; organizer: { self?: boolean } }[] }
    expect(typeof list.description).toBe('string')
    expect(list.items.map((e) => [e.creator.self, e.organizer.self])).toEqual([[true, true]])
    const own = (await fakeGet(PROBES[3].path(ids))) as { creator: { self?: boolean }; organizer: { self?: boolean } }
    expect([own.creator.self, own.organizer.self]).toEqual([true, true])
    const theirs = (await fakeGet(PROBES[3].path({ ...ids, eventId: 'e1', calendarId: 'primary' }))) as { creator: Record<string, unknown> }
    expect('self' in theirs.creator).toBe(false)
  })

  it('K1: a single-part real message is compared with a single-part fake message, and only an event the account organized is probed', async () => {
    const plain = (await fakeGet(PROBES[1].path({ ...ids, messageId: ids.plainMessageId }))) as { payload: { mimeType: string; parts?: unknown; body: { data?: string } } }
    expect(plain.payload.mimeType).toBe('text/plain')
    expect(plain.payload.parts).toBeUndefined()
    expect(typeof plain.payload.body.data).toBe('string')
    const seen: string[] = []
    const real = async (path: string) => {
      seen.push(path)
      if (path.includes('/messages?')) return { messages: [{ id: 'r1', threadId: 'r1' }] }
      if (path.includes('/messages/r1')) return { id: 'r1', threadId: 'r1', payload: { partId: '', mimeType: 'text/plain', filename: '', headers: [], body: { size: 2, data: 'aGk' } } }
      if (path.includes('/events?')) return { items: [{ id: 'theirs', organizer: { email: 'a@example.com' } }, { id: 'mine', organizer: { email: 'me@example.com', self: true } }] }
      if (path.includes('/events/')) return { id: 'mine', organizer: { email: 'me@example.com', self: true } }
      return { files: [] }
    }
    const results = await runContract(real, fakeGet, ids)
    expect(results.find((r) => r.probe === 'gmail messages.get')!.missing).toEqual([])
    expect(seen.some((p) => p.endsWith('/events/mine'))).toBe(true)
    const none = async (path: string) => (path.includes('/events?') ? { items: [{ id: 'theirs', organizer: { email: 'a@example.com' } }] } : real(path))
    await expect(runContract(none, fakeGet, ids)).rejects.toThrow('one event it organized')
  })

  it('K1: a field the fake lacks fails the contract', async () => {
    const r = reference('calendar-events-get-conference.json')
    const missing = missingFields(r.response, await fakeGet(PROBES[3].path(ids)))
    expect(missing).toEqual(['hangoutLink: missing in the fake', 'conferenceData: missing in the fake'])
  })

  it('K1: the contract run fails when a real response carries a field the fake lacks, and passes when it does not', async () => {
    const byProbe = new Map(readdirSync(REF).filter((f) => !f.includes('conference')).map((f) => [reference(f).probe, reference(f).response]))
    const realFrom = (extra: Record<string, unknown>) => async (path: string) => {
      const probe = PROBES.find((p) => p.path({ messageId: '18c2f3a9b7d4e001', plainMessageId: '', eventId: 'abc123', calendarId: 'primary' }) === path)
      const body = structuredClone(byProbe.get(probe!.name)) as Record<string, unknown>
      if (probe!.name === 'calendar events.list') body.items = [byProbe.get('calendar events.get')]
      return probe!.name === 'calendar events.get' ? { ...body, ...extra } : body
    }
    expect((await runContract(realFrom({}), fakeGet, ids)).flatMap((r) => r.missing)).toEqual([])
    const failing = await runContract(realFrom({ hangoutLink: 'https://meet.google.com/x' }), fakeGet, ids)
    expect(failing.find((r) => r.probe === 'calendar events.get')!.missing).toEqual(['hangoutLink: missing in the fake'])
  })

  it('K1: the nightly workflow runs the live contract only when CONTRACT_ENABLED is true and the secrets are set, and only reads', () => {
    const wf = readFileSync(join(ROOT, '.github', 'workflows', 'contract.yml'), 'utf8')
    expect(wf).toMatch(/schedule:\s*\n\s*- cron:/)
    expect(wf).toContain("vars.CONTRACT_ENABLED == 'true'")
    for (const s of ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_REFRESH_TOKEN']) expect(wf).toContain(`secrets.${s}`)
    expect(wf).toContain('npx tsx scripts/contract-live.ts')
    const live = readFileSync(join(ROOT, 'scripts', 'contract-live.ts'), 'utf8')
    expect(live.match(/method: '(\w+)'/g)).toEqual(["method: 'GET'"])
  })
})
