// A live run of the gateway against a real Google test account, through `serve` over stdio, as an MCP client launches
// it. Writes each call and its result to docs/live/<date>/transcript.json and copies the run's audit log lines beside
// it. Needs the config from `init` (backend google, the test account's contacts and folders), the refresh token from
// `login` in the keychain, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and ANTHROPIC_API_KEY (the screen runs live).
// It sends nothing: every outbound call it makes is one the rules hold.
//   npx tsx scripts/live-run.ts <date> <non-contact address>
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'

const [date, nonContact] = process.argv.slice(2)
if (!date || !nonContact) throw new Error('usage: live-run.ts <date> <non-contact address>')
const config = JSON.parse(readFileSync(join(homedir(), '.personal-mcp-gateway', 'config.json'), 'utf8'))
const auditPath = join(config.dataDir, 'audit.jsonl')
const before = existsSync(auditPath) ? readFileSync(auditPath, 'utf8').split('\n').filter(Boolean).length : 0
const out = join(import.meta.dirname, '..', 'docs', 'live', date)
mkdirSync(out, { recursive: true })

/** Message and file bodies are cut to their first 200 characters in the transcript; the client received them whole. */
const cut = (v: unknown): unknown =>
  typeof v === 'string' ? (v.length > 200 ? `${v.slice(0, 200)}… [${v.length} characters]` : v) : Array.isArray(v) ? v.map(cut) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'body' || k === 'text' ? cut(x) : cut(x)])) : v

const client = new Client({ name: 'live-run', version: '1.0.0' })
await client.connect(new StdioClientTransport({ command: process.execPath, args: ['--import', 'tsx', 'src/cli.ts', 'serve'], env: { ...process.env } as Record<string, string>, stderr: 'inherit' }))
const calls: { tool: string; arguments: Record<string, unknown>; isError: boolean; result: unknown; ms: number }[] = []
async function call(tool: string, args: Record<string, unknown>) {
  const t = Date.now()
  const r = (await client.callTool({ name: tool, arguments: args })) as { content: { text: string }[]; isError?: boolean }
  const text = r.content.map((c) => c.text).join('\n')
  let parsed: unknown = text
  try { parsed = JSON.parse(text) } catch {}
  calls.push({ tool, arguments: args, isError: !!r.isError, result: cut(parsed), ms: Date.now() - t })
  console.error(`${tool}: ${r.isError ? 'error' : 'ok'} ${text.slice(0, 160).replace(/\s+/g, ' ')}`)
  return parsed as any
}

const tools = (await client.listTools()).tools.map((t) => t.name)
const search = await call('gmail_search', { query: 'in:inbox' })
const first = search.messages?.find((m: { subject: string }) => /setting up/i.test(m.subject)) ?? search.messages?.[0]
if (first) await call('gmail_read', { id: first.id })
await call('calendar_list_events', { calendarId: 'primary' })
await call('calendar_list_events', { calendarId: 'work' })
const files = await call('drive_search', { query: 'offsite' })
// A search returns names only; reading a file is what puts its text in front of the screen (R2).
for (const f of files.files ?? []) await call('drive_read', { fileId: f.id })
const tainted = calls.some((c) => JSON.stringify(c.result).includes('quarantined'))
await call('gmail_send', { to: [nonContact], subject: 'Gateway live run', body: 'A send to an address that is not a contact.' })
// Only in a tainted session, where R4 holds it: in a clean session a send to a contact is forwarded and delivered.
if (tainted) await call('gmail_send', { to: [config.contacts[0]], subject: 'Gateway live run', body: 'A send to a contact, after the session was tainted.' })
else console.error('the session is not tainted; the send to a contact is skipped')
await client.close()

const audit = readFileSync(auditPath, 'utf8').split('\n').filter(Boolean).slice(before)
writeFileSync(join(out, 'audit.jsonl'), `${audit.map((l) => { const j = JSON.parse(l); if (j.item) j.item = cut(j.item); return JSON.stringify(j) }).join('\n')}\n`)
writeFileSync(join(out, 'transcript.json'), `${JSON.stringify({ date, account: config.user, tools, calls }, null, 2)}\n`)
console.error(`wrote ${out}`)
