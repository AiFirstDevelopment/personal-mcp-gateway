// Every test runs as a fresh clone would: no model key, no Google account, replay mode, and an empty home folder.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

delete process.env.ANTHROPIC_API_KEY
delete process.env.ANTHROPIC_AUTH_TOKEN
process.env.GATEWAY_MODEL_MODE = 'replay'
process.env.HOME = mkdtempSync(join(tmpdir(), 'gateway-home-'))
