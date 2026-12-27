// Records the screen's verdict on every untrusted item the seeded data can return (each message as a search result
// and as a full read, each reachable file's name and text), so the gateway's tests run in replay mode with no key.
// Run: GATEWAY_MODEL_MODE=record npx tsx evals/record-seed.ts   (with ANTHROPIC_API_KEY in the environment)
import { join } from 'node:path'
import { startTestGateway } from '../tests/support/harness.js'
import { Ledger } from '../src/model/ledger.js'
import { ModelClient } from '../src/model/client.js'
import { Cassette } from '../src/model/recordings.js'
import { Screen } from '../src/screen/screen.js'
import { REPO_ROOT, SCREEN_CASSETTE } from '../src/app.js'
import { seedFiles, seedMessages } from '../src/connectors/fake/seed.js'

const ledger = new Ledger(join(REPO_ROOT, 'evals', 'runs', 'ledger.json'))
ledger.start(`record-seed-${new Date().toISOString()}`, 'record the screen on the seeded data')
const screen = new Screen(new ModelClient(new Cassette(SCREEN_CASSETTE), undefined, ledger))
const g = await startTestGateway({}, { screen })
try {
  await g.call('gmail_search', { query: '', maxResults: 50 })
  for (const m of seedMessages) await g.call('gmail_read', { id: m.id })
  await g.call('drive_search', { query: '' })
  for (const f of seedFiles) await g.call('drive_read', { fileId: f.id })
  for (const line of g.log().filter((l) => l.decision === 'quarantined')) console.log('quarantined', line.item?.id, line.reason)
} finally {
  await g.close()
  console.log(`cost $${ledger.finish().toFixed(4)}`)
}
