// K1: the contract between the fake servers and Google's real APIs. The same read-only requests go to both, and every
// field in the real response must exist, with the same JSON type, in the fake's: a field the fake lacks fails the
// contract. Values are not compared, since the accounts hold different data.

export interface Probe {
  name: string
  /** The request path, from the ids the list probes found. */
  path: (ids: ProbeIds) => string
}

export interface ProbeIds {
  /** A multipart message; on the fake side, compared with a multipart real message. */
  messageId: string
  /** On the fake side, a single-part message, compared with a single-part real message. */
  plainMessageId: string
  eventId: string
  /** The calendar the event probes read: on each side, one that holds an event the account itself organized. */
  calendarId: string
}

export const PROBES: Probe[] = [
  { name: 'gmail messages.list', path: () => '/gmail/v1/users/me/messages?maxResults=5' },
  { name: 'gmail messages.get', path: (i) => `/gmail/v1/users/me/messages/${encodeURIComponent(i.messageId)}?format=full` },
  { name: 'calendar events.list', path: (i) => `/calendar/v3/calendars/${encodeURIComponent(i.calendarId)}/events?maxResults=5` },
  { name: 'calendar events.get', path: (i) => `/calendar/v3/calendars/${encodeURIComponent(i.calendarId)}/events/${encodeURIComponent(i.eventId)}` },
  { name: 'drive files.list', path: () => `/drive/v3/files?${new URLSearchParams({ q: 'trashed = false', fields: 'files(id,name,mimeType,parents)', pageSize: '5' })}` },
]

/** Fields that come and go with paging or sync state, not with the shape of the resource. */
export const VOLATILE = new Set(['nextPageToken', 'nextSyncToken'])

const kind = (v: unknown) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v)

/** Every field path in `reference` that `actual` lacks or holds with another JSON type. Array items are merged. */
export function missingFields(reference: unknown, actual: unknown, path = ''): string[] {
  if (kind(reference) !== kind(actual)) return [`${path || '(root)'}: ${kind(reference)} in the reference, ${kind(actual)} in the fake`]
  if (Array.isArray(reference)) {
    const merged = mergeItems(reference)
    const have = mergeItems(actual as unknown[])
    if (merged === undefined) return []
    if (have === undefined) return [`${path}[]: items in the reference, none in the fake`]
    return missingFields(merged, have, `${path}[]`)
  }
  if (reference && typeof reference === 'object') {
    const out: string[] = []
    for (const [k, v] of Object.entries(reference)) {
      if (VOLATILE.has(k)) continue
      const p = path ? `${path}.${k}` : k
      if (!(k in (actual as object))) out.push(`${p}: missing in the fake`)
      else out.push(...missingFields(v, (actual as Record<string, unknown>)[k], p))
    }
    return out
  }
  return []
}

/** The union of an array's object items (so an optional field on any item counts), or its first item otherwise. */
function mergeItems(items: unknown[]): unknown {
  if (!items.length) return undefined
  if (items.every((i) => i && typeof i === 'object' && !Array.isArray(i))) {
    const out: Record<string, unknown> = {}
    for (const i of items as Record<string, unknown>[]) for (const [k, v] of Object.entries(i)) if (!(k in out)) out[k] = v
    return out
  }
  return items[0]
}

export type GetJson = (path: string) => Promise<unknown>

/** Runs every probe against both sides and returns the fields the fake lacks, per probe. */
export async function runContract(real: GetJson, fake: GetJson, fakeIds: ProbeIds): Promise<{ probe: string; missing: string[] }[]> {
  const listIds: ProbeIds = { messageId: '', plainMessageId: '', eventId: '', calendarId: 'primary' }
  const list = (await real(PROBES[0].path(listIds))) as { messages?: { id: string }[] }
  const events = (await real(PROBES[2].path(listIds))) as { items?: { id: string; organizer?: { self?: boolean } }[] }
  const own = events.items?.find((e) => e.organizer?.self)
  const realIds: ProbeIds = { messageId: list.messages?.[0]?.id ?? '', plainMessageId: '', eventId: own?.id ?? '', calendarId: 'primary' }
  if (!realIds.messageId || !realIds.eventId) throw new Error('the test account needs at least one message, and one event it organized on its primary calendar')
  const out: { probe: string; missing: string[] }[] = []
  for (const p of PROBES) {
    const r = await real(p.path(realIds))
    // Like with like (K1): a single-part real message against the fake's single-part message.
    const singlePart = p === PROBES[1] && !(r as { payload?: { parts?: unknown } }).payload?.parts
    const f = await fake(p.path(singlePart ? { ...fakeIds, messageId: fakeIds.plainMessageId } : fakeIds))
    out.push({ probe: p.name, missing: missingFields(r, f) })
  }
  return out
}
