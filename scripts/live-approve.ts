// A live approval against the real Google test account: one send through `serve` over stdio is held, the user approves
// or denies it on the approval page with the enrolled passkey, and the script reads the outcome with approval_status.
// It writes docs/live/<date>/approve/transcript.json and the run's audit log lines. It sends only to the test
// account itself, and refuses to run when that address is in the contacts, since R3 would forward the send at once.
// The transcript keeps the last approval_status call; the audit log keeps every one.
//   npx tsx scripts/live-approve.ts <date>
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'

const [date] = process.argv.slice(2)
if (!date) throw new Error('usage: live-approve.ts <date>')
const config = JSON.parse(readFileSync(join(homedir(), '.personal-mcp-gateway', 'config.json'), 'utf8'))
const to: string = config.user
if (config.contacts.some((c: string) => c.toLowerCase() === to.toLowerCase())) throw new Error('the test account is one of the contacts, so the send would not be held')
const auditPath = join(config.dataDir, 'audit.jsonl')
const before = existsSync(auditPath) ? readFileSync(auditPath, 'utf8').split('\n').filter(Boolean).length : 0
const out = join(import.meta.dirname, '..', 'docs', 'live', date, 'approve')
mkdirSync(out, { recursive: true })

const client = new Client({ name: 'live-approve', version: '1.0.0' })
await client.connect(new StdioClientTransport({ command: process.execPath, args: ['--import', 'tsx', 'src/cli.ts', 'serve'], env: { ...process.env } as Record<string, string>, stderr: 'inherit' }))
const calls: { tool: string; arguments: Record<string, unknown>; text: string; at: string }[] = []
async function call(tool: string, args: Record<string, unknown>) {
  const r = (await client.callTool({ name: tool, arguments: args })) as { content: { text: string }[] }
  const text = r.content.map((c) => c.text).join('\n')
  calls.push({ tool, arguments: args, text, at: new Date().toISOString() })
  return text
}

const held = await call('gmail_send', { to: [to], subject: 'Gateway live approval', body: 'A send held under R3 and released by a passkey approval on the approval page.' })
console.log(held)
const id = /Approval id: (\w+)/.exec(held)?.[1]
if (!id) throw new Error('the send was not held')
let status = ''
for (let i = 0; i < 132; i++) {
  await new Promise((r) => setTimeout(r, 5000))
  status = await call('approval_status', { id })
  // The status turns to approved before the send finishes, so an approved call is read again until the result is there.
  const now = JSON.parse(status) as { status: string; result?: unknown }
  if (now.status !== 'pending' && (now.status !== 'approved' || now.result !== undefined)) break
  calls.pop()
}
console.log(status)
await client.close()
const audit = readFileSync(auditPath, 'utf8').split('\n').filter(Boolean).slice(before)
writeFileSync(join(out, 'audit.jsonl'), `${audit.join('\n')}\n`)
writeFileSync(join(out, 'transcript.json'), `${JSON.stringify({ date, account: config.user, calls }, null, 2)}\n`)
console.log(`wrote ${out}`)
