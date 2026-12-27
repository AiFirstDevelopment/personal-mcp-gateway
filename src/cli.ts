#!/usr/bin/env node
// personal-mcp-gateway: serve over stdio or HTTP.
import { homedir } from 'node:os'
import { join } from 'node:path'
import { loadConfig } from './config.js'
import { startGateway } from './app.js'
import { serveGatewayHttp, serveGatewayStdio } from './server.js'

const USAGE = 'usage: personal-mcp-gateway [serve [--http] | help] [--config path]'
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
    case 'serve': {
      const { config, hash } = loadConfig(configPath)
      const running = await startGateway(config)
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
