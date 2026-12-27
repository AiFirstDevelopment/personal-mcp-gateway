// Runs the fake Gmail, Calendar and Drive on localhost so the gateway can be pointed at it.
//
//   tsx src/connectors/fake/main.ts [--port 8765]
//
// It sends nothing anywhere. See what the gateway "sent" at http://127.0.0.1:<port>/__fake/outbox, and start over
// with POST /__fake/reset.
import { parseArgs } from 'node:util'
import { FakeGoogle } from './server.js'

const { values } = parseArgs({ options: { port: { type: 'string', default: '8765' } } })
const port = Number(values.port)
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  console.error(`fake-google: invalid --port ${values.port}`)
  process.exit(1)
}

const fake = new FakeGoogle()
const url = await fake.start(port)
console.log(`fake-google: listening on ${url}`)
console.log(`  outbox: ${url}/__fake/outbox    reset: POST ${url}/__fake/reset`)

const stop = async () => {
  await fake.stop()
  process.exit(0)
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
