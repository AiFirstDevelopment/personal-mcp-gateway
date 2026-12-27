// Starts the gateway as an MCP server over stdio. stdout carries the MCP protocol, so everything else goes to stderr.
//
//   tsx src/main.ts [--config <path>] [--gmail-base-url <url>]
//
// The access token comes from the GMAIL_ACCESS_TOKEN environment variable only, never a flag, so it does not show up
// in process listings or shell history.
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio'
import { parseArgs } from 'node:util'
import { Contacts, defaultConfigPath } from './contacts.js'
import { GmailClient } from './gmail/client.js'
import { createServer } from './server.js'

const USAGE = `Usage: personal-mcp-gateway [options]

Starts the Gmail MCP gateway over stdio.

Options:
  --config <path>          Contacts config file, { "contacts": ["alice@example.com"] }.
                           Default: $GATEWAY_CONFIG, else ~/.gateway/config.json
  --gmail-base-url <url>   Gmail API base URL, e.g. http://127.0.0.1:8765 for the fake.
                           Default: $GMAIL_BASE_URL, else https://gmail.googleapis.com
  -h, --help               Show this help.

Environment:
  GMAIL_ACCESS_TOKEN       OAuth access token for Gmail (required; any value works with the fake).`

function die(message: string): never {
  console.error(`personal-mcp-gateway: ${message}`)
  process.exit(1)
}

let values
try {
  ;({ values } = parseArgs({
    options: {
      config: { type: 'string' },
      'gmail-base-url': { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
    strict: true,
    allowPositionals: false,
  }))
} catch (e) {
  die(`${(e as Error).message}\n\n${USAGE}`)
}

if (values.help) {
  console.error(USAGE)
  process.exit(0)
}

const baseUrl = values['gmail-base-url'] ?? process.env.GMAIL_BASE_URL ?? 'https://gmail.googleapis.com'
const url = URL.parse(baseUrl)
if (!url || (url.protocol !== 'https:' && url.protocol !== 'http:')) die(`Gmail base URL is not a valid http(s) URL: ${baseUrl}`)
if (url.protocol === 'http:' && !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) {
  die(`refusing plain http to ${url.hostname}: the access token would travel unencrypted. Use https, or a localhost URL for the fake.`)
}

const accessToken = process.env.GMAIL_ACCESS_TOKEN
if (!accessToken) die('GMAIL_ACCESS_TOKEN is not set')

const configPath = values.config ?? defaultConfigPath()
const contacts = new Contacts(configPath)
let count: number
try {
  count = contacts.load().size // fail at startup, not on the first send, if the config is broken
} catch (e) {
  die((e as Error).message)
}

const server = createServer({ gmail: new GmailClient({ baseUrl, accessToken }), contacts })
await server.connect(new StdioServerTransport())
console.error(`personal-mcp-gateway: ready on stdio; Gmail at ${baseUrl}; ${count} contacts from ${configPath}${count ? '' : ' (file missing or empty: every recipient will need approval)'}`)
