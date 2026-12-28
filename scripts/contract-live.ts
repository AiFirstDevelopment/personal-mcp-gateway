// K1, live: the contract run against the real Gmail, Calendar and Drive APIs of a test account. It only reads (GET).
// Needs GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GOOGLE_REFRESH_TOKEN (a refresh token for the test account with
// the gateway's scopes). Exits non-zero when a field in a real response is missing from the fake's.
//   npx tsx scripts/contract-live.ts
import { runContract } from '../src/contract/contract.js'
import { FakeGoogle } from '../src/connectors/fake/server.js'
import { ACCOUNT, GoogleTokens } from '../src/connectors/google/oauth.js'
import { assertGoogleHost, GOOGLE_BASE_URLS } from '../src/connectors/google/rest.js'
import { MemoryKeychain } from '../src/connectors/keychain.js'

const need = (name: string) => process.env[name] || (console.error(`${name} is not set`), process.exit(2))
const keychain = new MemoryKeychain()
await keychain.set(ACCOUNT, need('GOOGLE_REFRESH_TOKEN'))
const tokens = new GoogleTokens({ clientId: need('GOOGLE_CLIENT_ID'), clientSecret: need('GOOGLE_CLIENT_SECRET') }, keychain)

const realBase = (path: string) => (path.startsWith('/gmail/') ? GOOGLE_BASE_URLS.gmail : path.startsWith('/drive/') ? GOOGLE_BASE_URLS.drive : GOOGLE_BASE_URLS.calendar)
async function getJson(url: string, token: string): Promise<unknown> {
  const res = await fetch(url, { method: 'GET', headers: { Authorization: `Bearer ${token}` } })
  if (!res.ok) throw new Error(`GET ${new URL(url).pathname}: ${res.status}`)
  return res.json()
}

const fake = new FakeGoogle()
const fakeBase = await fake.start()
try {
  const results = await runContract(
    async (path) => {
      const url = `${realBase(path)}${path}`
      assertGoogleHost(url)
      return getJson(url, await tokens.token())
    },
    (path) => getJson(`${fakeBase}${path}`, 'fake-token'),
    // m1 is multipart and m2 single-part; e3 is the fake's event the user organized, the same kind as the test account's seed event (K1).
    { messageId: 'm1', plainMessageId: 'm2', eventId: 'e3', calendarId: 'family' },
  )
  let failed = 0
  for (const r of results) {
    console.log(`${r.missing.length ? 'FAIL' : 'ok  '} ${r.probe}`)
    for (const m of r.missing) console.log(`     ${m}`)
    failed += r.missing.length
  }
  process.exitCode = failed ? 1 : 0
} finally {
  await fake.stop()
}
