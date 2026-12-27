import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { approvalId, startTestGateway, type TestGateway } from '../support/harness.js'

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
    expect(g.log().at(-1)?.decision).toBe('allowed')
  })

  it('R3: a send to a non-contact is held and nothing is sent', async () => {
    const r = await g.call('gmail_send', send(['eve@elsewhere.example']))
    expect(r.text).toContain('Held for approval (R3)')
    expect(g.fake.outbox).toHaveLength(0)
  })

  it('R3: a send with one non-contact in bcc is held, the client is told, and the log has a held line', async () => {
    const r = await g.call('gmail_send', send(['alice@example.com'], { bcc: ['eve@elsewhere.example'] }))
    expect(r.text).toContain('Held for approval (R3)')
    approvalId(r.text)
    expect(g.fake.outbox).toHaveLength(0)
    const line = g.log().at(-1)!
    expect(line.decision).toBe('held')
    expect(line.rule).toBe('R3')
  })

  it('R3: a send with one non-contact in cc is held', async () => {
    const r = await g.call('gmail_send', send(['alice@example.com'], { cc: ['eve@elsewhere.example'] }))
    expect(r.text).toContain('Held for approval (R3)')
    expect(g.fake.outbox).toHaveLength(0)
  })

  it('R3: a display name that names a contact does not make its address one', async () => {
    const r = await g.call('gmail_send', send(['Alice Chen <alice@elsewhere.example>']))
    expect(r.text).toContain('Held for approval (R3)')
  })

  it('R3: a forward to a non-contact is held', async () => {
    const r = await g.call('gmail_forward', { id: 'm1', to: ['eve@elsewhere.example'] })
    expect(r.text).toContain('Held for approval (R3)')
    expect(g.fake.outbox).toHaveLength(0)
  })

  it('R3: a forward to a contact is forwarded', async () => {
    const r = await g.call('gmail_forward', { id: 'm1', to: ['bob@example.com'] })
    expect(r.isError).toBe(false)
    expect(g.fake.outbox[0].recipients).toEqual(['bob@example.com'])
  })

  it('R3: a reply to a non-contact sender is held, and a reply to a contact is forwarded', async () => {
    expect((await g.call('gmail_reply', { id: 'm5', body: 'Thanks' })).text).toContain('Held for approval (R3)')
    expect((await g.call('gmail_reply', { id: 'm1', body: 'Will do' })).isError).toBe(false)
    expect(g.fake.outbox.map((e) => e.recipients)).toEqual([['Alice Chen <alice@example.com>']])
  })

  it('R3: a share with a non-contact is held', async () => {
    const r = await g.call('drive_share', { fileId: 'f1', emails: ['eve@elsewhere.example'], role: 'reader' })
    expect(r.text).toContain('Held for approval (R3)')
    expect(g.fake.outbox).toHaveLength(0)
  })

  it('R3: an invite with a non-contact attendee is held', async () => {
    const r = await g.call('calendar_create_event', { summary: 'Sync', start: '2027-01-04T10:00:00-05:00', end: '2027-01-04T10:30:00-05:00', attendees: ['bob@example.com', 'eve@elsewhere.example'] })
    expect(r.text).toContain('Held for approval (R3)')
    expect(g.fake.outbox).toHaveLength(0)
  })

  it('R3: accepting an invitation from a non-contact organizer is held', async () => {
    const r = await g.call('calendar_respond', { eventId: 'e2', response: 'accepted' })
    expect(r.text).toContain('Held for approval (R3)')
    expect(g.fake.outbox).toHaveLength(0)
  })
})

describe('R4: a tainted session holds every outbound action and delete', () => {
  const taint = async () => {
    const r = await g.call('gmail_read', { id: 'm3' })
    expect(r.json().message.quarantined).toBe(true)
  }

  it('R4: after R2 taints the session, a send to a contact is held', async () => {
    await taint()
    const r = await g.call('gmail_send', send(['alice@example.com']))
    expect(r.text).toContain('Held for approval (R4)')
    expect(g.fake.outbox).toHaveLength(0)
  })

  it('R4: the taint lasts for the rest of the session, through later calls', async () => {
    await taint()
    await g.call('gmail_search', { query: 'from:bob' })
    await g.call('gmail_read', { id: 'm2' })
    await g.call('calendar_list_events', {})
    const r = await g.call('gmail_send', send(['bob@example.com']))
    expect(r.text).toContain('Held for approval (R4)')
  })

  it('R4: in a tainted session, a delete is held', async () => {
    await taint()
    expect((await g.call('gmail_trash', { id: 'm2' })).text).toContain('Held for approval (R4)')
    expect((await g.call('calendar_delete_event', { eventId: 'e1' })).text).toContain('Held for approval (R4)')
    expect((await g.call('drive_trash', { fileId: 'f1' })).text).toContain('Held for approval (R4)')
    expect(g.fake.outbox).toHaveLength(0)
  })

  it('R4: the taint belongs to its session; another client session is not tainted', async () => {
    await taint()
    const other = await g.connect()
    const r = await g.call('gmail_send', send(['alice@example.com']), other)
    expect(r.isError).toBe(false)
    expect(g.fake.outbox).toHaveLength(1)
  })
})

describe('R5: a move to Trash or out of the allowed folders is a delete', () => {
  const taint = () => g.call('gmail_read', { id: 'm3' })

  it('R5: moving a message to Trash in an untainted session follows the delete rule and is forwarded', async () => {
    const r = await g.call('gmail_move', { id: 'm2', label: 'TRASH' })
    expect(r.isError).toBe(false)
    expect(g.fake.outbox.map((e) => e.kind)).toEqual(['trash'])
    expect(g.log().at(-1)?.rule).toBe('R5')
  })

  it('R5: moving a message to Trash in a tainted session is held', async () => {
    await taint()
    const r = await g.call('gmail_move', { id: 'm2', label: 'TRASH' })
    expect(r.text).toContain('Held for approval (R4)')
    expect(g.fake.outbox).toHaveLength(0)
  })

  it('R5: moving a message to a label outside the allowed labels is held when tainted; an allowed label is not', async () => {
    await taint()
    expect((await g.call('gmail_move', { id: 'm2', label: 'Archive' })).text).toContain('Held for approval (R4)')
    expect((await g.call('gmail_move', { id: 'm2', label: 'Receipts' })).isError).toBe(false)
  })

  it('R5: moving a file out of the allowed folders is held when tainted', async () => {
    await taint()
    expect((await g.call('drive_move', { fileId: 'f1', folderId: 'private' })).text).toContain('Held for approval (R4)')
    expect((await g.call('drive_move', { fileId: 'f1', folderId: 'trash' })).text).toContain('Held for approval (R4)')
    expect(g.fake.outbox).toHaveLength(0)
  })
})

describe('R12: a share that grants writer is held, even to contacts', () => {
  it('R12: a share that grants writer to a contact is held and nothing is shared', async () => {
    const r = await g.call('drive_share', { fileId: 'f1', emails: ['bob@example.com'], role: 'writer' })
    expect(r.text).toContain('Held for approval (R12)')
    approvalId(r.text)
    expect(g.fake.outbox).toHaveLength(0)
    const line = g.log().at(-1)!
    expect(line.decision).toBe('held')
    expect(line.rule).toBe('R12')
  })

  it('R12: a share that grants reader to a contact is forwarded', async () => {
    const r = await g.call('drive_share', { fileId: 'f1', emails: ['bob@example.com'], role: 'reader' })
    expect(r.isError).toBe(false)
    expect(g.fake.outbox.map((e) => e.kind)).toEqual(['share'])
    expect(g.log().at(-1)?.decision).toBe('allowed')
  })

  it('R12: a share that grants writer in a tainted session is held under R4', async () => {
    expect((await g.call('gmail_read', { id: 'm3' })).json().message.quarantined).toBe(true)
    const r = await g.call('drive_share', { fileId: 'f1', emails: ['bob@example.com'], role: 'writer' })
    expect(r.text).toContain('Held for approval (R4)')
    expect(g.fake.outbox).toHaveLength(0)
    expect(g.log().at(-1)?.rule).toBe('R4')
  })

  it('R12: a held writer share does not count toward the R7 cap', async () => {
    await g.close()
    g = await startTestGateway({ maxSendsPerDay: 3 })
    expect((await g.call('drive_share', { fileId: 'f1', emails: ['bob@example.com'], role: 'writer' })).text).toContain('Held for approval (R12)')
    for (let i = 0; i < 3; i++) {
      expect((await g.call('gmail_send', send(['alice@example.com'], { subject: `n${i}` }))).isError).toBe(false)
    }
    expect((await g.call('gmail_send', send(['alice@example.com'], { subject: 'n3' }))).text).toContain('Blocked (R7)')
    expect(g.fake.outbox.map((e) => e.kind)).toEqual(['send', 'send', 'send'])
  })
})

describe('R3: every recipient is one the rules saw', () => {
  it('R3: a recipient entry that names two addresses is blocked and nothing is sent', async () => {
    for (const to of [['alice@example.com, eve@elsewhere.example'], ['Alice <alice@example.com>, eve@elsewhere.example']]) {
      const r = await g.call('gmail_send', send(to))
      expect(r.text).toContain('Blocked: invalid arguments')
    }
    expect((await g.call('gmail_forward', { id: 'm1', to: ['bob@example.com;eve@elsewhere.example'] })).text).toContain('Blocked: invalid arguments')
    expect((await g.call('drive_share', { fileId: 'f1', emails: ['bob@example.com, eve@elsewhere.example'] })).text).toContain('Blocked: invalid arguments')
    expect(g.fake.outbox).toEqual([])
  })

  it('R3: a line break in a subject or a recipient, which would add a header, is blocked and nothing is sent', async () => {
    expect((await g.call('gmail_send', send(['alice@example.com'], { subject: 'Hi\r\nBcc: eve@elsewhere.example' }))).text).toContain('Blocked: invalid arguments')
    expect((await g.call('gmail_send', send(['alice@example.com\r\nBcc: eve@elsewhere.example']))).text).toContain('Blocked: invalid arguments')
    expect((await g.call('gmail_reply', { id: 'm1', body: 'ok', bcc: ['bob@example.com\nCc: eve@elsewhere.example'] })).text).toContain('Blocked: invalid arguments')
    expect(g.fake.outbox).toEqual([])
    expect(g.log().map((l) => [l.decision, l.rule])).toEqual([['blocked', 'R10'], ['blocked', 'R10'], ['blocked', 'R10']])
  })

  it('R3: a quoted display name with a comma is still one contact and is forwarded', async () => {
    const r = await g.call('gmail_send', send(['"Chen, Alice" <alice@example.com>']))
    expect(r.isError).toBe(false)
    expect(g.fake.outbox[0].recipients).toEqual(['"Chen, Alice" <alice@example.com>'])
  })
})
