// Builds a running gateway from a config: the backend and the gateway in front of it.
import { fileURLToPath } from 'node:url'
import type { Config } from './config.js'
import type { Backend } from './connectors/backend.js'
import { GoogleRest, type BaseUrls } from './connectors/google/rest.js'
import { FakeTokens } from './connectors/google/oauth.js'
import { Gateway } from './gateway.js'

export const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url))

export function makeBackend(config: Config): Backend {
  const u = config.backend.baseUrl
  const base: BaseUrls = { gmail: u, calendar: u, drive: u }
  return new GoogleRest(new FakeTokens(), base)
}

export interface RunningGateway {
  gateway: Gateway
  close(): Promise<void>
}

export async function startGateway(config: Config, opts: { backend?: Backend } = {}): Promise<RunningGateway> {
  const gateway = new Gateway({
    config,
    backend: opts.backend ?? makeBackend(config),
  })
  return {
    gateway,
    close: async () => {},
  }
}
