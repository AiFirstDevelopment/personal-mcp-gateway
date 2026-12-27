#!/usr/bin/env node
// personal-mcp-gateway: serve (stdio or HTTP), enroll a passkey, sign in to Google, run doctor, or start the fakes.
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { loadConfig } from './config.js'
import { SCREEN_CASSETTE, startGateway } from './app.js'
import { ModelClient, type ModelMode } from './model/client.js'
import { Cassette } from './model/recordings.js'
import { Screen } from './screen/screen.js'
import { serveGatewayHttp, serveGatewayStdio } from './server.js'
import { ApprovalServer, CredentialStore } from './approval/server.js'
import { doctor } from './doctor.js'
import { FakeGoogle } from './connectors/fake/server.js'
import { GoogleTokens } from './connectors/google/oauth.js'
import { osKeychain } from './connectors/keychain.js'
import { TOOL_NAMES } from './tools.js'

const USAGE = 'usage: personal-mcp-gateway [serve [--http] | init | enroll | login | doctor | fake [--port N] | help] [--config path]'
const err = (s: string) => process.stderr.write(`${s}\n`)
const argv = process.argv.slice(2)
const flag = (name: string) => {
  const i = argv.indexOf(`--${name}`)
  return i >= 0 ? argv[i + 1] : undefined
}
const home = join(homedir(), '.personal-mcp-gateway')
const configPath = flag('config') ?? process.env.GATEWAY_CONFIG ?? join(home, 'config.json')

async function main(): Promise<number> {
  const command = argv[0] === '--help' || (argv[0] && !argv[0].startsWith('--')) ? argv[0] : 'serve'
  switch (command) {
    case 'help':
    case '--help':
    case '-h':
      process.stdout.write(`${USAGE}\n`)
      return 0
    case 'init': {
      if (existsSync(configPath)) {
        err(`${configPath} exists; not overwriting it.`)
        return 1
      }
      mkdirSync(home, { recursive: true })
      const config = {
        user: 'you@example.com',
        contacts: [],
        tools: TOOL_NAMES,
        labels: ['INBOX'],
        folders: [],
        calendars: ['primary'],
        accountPatterns: [],
        secrets: [],
        dataDir: home,
        backend: { kind: 'google' },
        http: { port: 8787, token: randomBytes(32).toString('base64url') },
        approval: { port: 8788 },
      }
      writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 })
      err(`Wrote ${configPath}. Add your contacts, folders and secrets, then run: personal-mcp-gateway login`)
      return 0
    }
    case 'serve': {
      const { config, hash } = loadConfig(configPath)
      // Against Google the screen calls the model live (ANTHROPIC_API_KEY); against the fakes it replays the recordings.
      const mode = (process.env.GATEWAY_MODEL_MODE as ModelMode | undefined) ?? (config.backend.kind === 'google' ? 'live' : 'replay')
      if (mode !== 'replay' && !process.env.ANTHROPIC_API_KEY) {
        err('The injection screen needs ANTHROPIC_API_KEY to read real mail and files. Without it every item would be quarantined.')
        return 1
      }
      const running = await startGateway(config, { screen: new Screen(new ModelClient(new Cassette(SCREEN_CASSETTE), mode)) })
      err(`personal-mcp-gateway: config ${hash.slice(0, 12)}, approvals at ${running.approvalServer.origin}`)
      if (argv.includes('--http')) {
        if (!config.http) throw new Error('the config has no http section')
        const http = await serveGatewayHttp(running.gateway, config.http.port, config.http.token)
        err(`listening at ${http.url}`)
      } else {
        serveGatewayStdio(running.gateway)
      }
      return -1
    }
    case 'enroll': {
      const { config } = loadConfig(configPath)
      const credentials = new CredentialStore(join(config.dataDir, 'credentials.json'))
      if (credentials.all().length) {
        err('A passkey is already enrolled. Add another from the approval page with the enrolled one.')
        return 1
      }
      const server = new ApprovalServer(credentials)
      await server.start(config.approval.port)
      err(`Open this address in your browser to enroll your passkey:\n${server.openEnrollment()}`)
      await new Promise<void>((resolve) => {
        const t = setInterval(() => {
          if (credentials.all().length) {
            clearInterval(t)
            resolve()
          }
        }, 500)
      })
      await server.stop()
      err('Passkey enrolled.')
      return 0
    }
    case 'login': {
      const clientId = process.env.GOOGLE_CLIENT_ID
      const clientSecret = process.env.GOOGLE_CLIENT_SECRET
      if (!clientId || !clientSecret) {
        err('Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (a Desktop OAuth client) first.')
        return 1
      }
      await new GoogleTokens({ clientId, clientSecret }, osKeychain()).login((url) => err(`Open this address to sign in to Google:\n${url}`))
      err('Signed in. The refresh token is in your keychain.')
      return 0
    }
    case 'doctor':
      return doctor((l) => process.stdout.write(`${l}\n`))
    case 'fake': {
      const fake = new FakeGoogle()
      const url = await fake.start(Number(flag('port') ?? 8790))
      err(`fake Gmail, Calendar and Drive at ${url}`)
      return -1
    }
    default:
      err(USAGE)
      return 2
  }
}

main().then(
  (code) => {
    if (code >= 0) process.exit(code)
  },
  (e) => {
    err(String(e instanceof Error ? e.message : e))
    process.exit(1)
  },
)
