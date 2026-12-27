// Builds a running gateway from a config: the backend, the screen, the log, the approvals and the approval page.
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Config } from './config.js'
import type { Backend } from './connectors/backend.js'
import { GoogleRest, type BaseUrls } from './connectors/google/rest.js'
import { FakeTokens, GoogleTokens } from './connectors/google/oauth.js'
import { osKeychain } from './connectors/keychain.js'
import { Gateway } from './gateway.js'
import { Screen } from './screen/screen.js'
import { ModelClient } from './model/client.js'
import { Cassette } from './model/recordings.js'
import { AuditLog } from './log/audit.js'
import { SendCounter } from './policy/counter.js'
import { ApprovalStore } from './approval/store.js'
import { ApprovalServer, CredentialStore } from './approval/server.js'

export const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url))
export const SCREEN_CASSETTE = join(REPO_ROOT, 'evals', 'recordings', 'screen.jsonl')

export function makeBackend(config: Config): Backend {
  if (config.backend.kind === 'fake') {
    const u = config.backend.baseUrl
    const base: BaseUrls = { gmail: u, calendar: u, drive: u }
    return new GoogleRest(new FakeTokens(), base)
  }
  const clientId = process.env.GOOGLE_CLIENT_ID
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET
  if (!clientId || !clientSecret) throw new Error('GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are needed for the google backend')
  return new GoogleRest(new GoogleTokens({ clientId, clientSecret }, osKeychain()))
}

export interface RunningGateway {
  gateway: Gateway
  approvalServer: ApprovalServer
  log: AuditLog
  close(): Promise<void>
}

export async function startGateway(config: Config, opts: { backend?: Backend; screen?: Screen; now?: () => number } = {}): Promise<RunningGateway> {
  const log = new AuditLog(join(config.dataDir, 'audit.jsonl'))
  const credentials = new CredentialStore(join(config.dataDir, 'credentials.json'))
  const approvals = new ApprovalStore(config.approvalTtlSeconds * 1000, opts.now)
  const screen = opts.screen ?? new Screen(new ModelClient(new Cassette(SCREEN_CASSETTE)))
  const holder: { gateway?: Gateway } = {}
  const approvalServer = new ApprovalServer(credentials, undefined)
  const origin = await approvalServer.start(config.approval.port)
  const gateway = new Gateway({
    config,
    backend: opts.backend ?? makeBackend(config),
    screen,
    log,
    approvals,
    counter: new SendCounter(join(config.dataDir, 'state.json')),
    approvalUrl: origin,
  })
  holder.gateway = gateway
  approvalServer.attach(gateway)
  const timer = setInterval(() => gateway.expire(), 1000)
  timer.unref()
  return {
    gateway,
    approvalServer,
    log,
    close: async () => {
      clearInterval(timer)
      await approvalServer.stop()
    },
  }
}
