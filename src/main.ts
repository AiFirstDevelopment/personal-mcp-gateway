// stdio entry point. Configure with:
//   GMAIL_BASE_URL      default https://gmail.googleapis.com (point it at the fake for local runs)
//   GMAIL_ACCESS_TOKEN  OAuth access token with Gmail scopes (any non-empty value works against the fake)
//   GATEWAY_CONFIG      contacts file, default ~/.gateway/config.json: { "contacts": ["alice@example.com"] }
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio'
import { GmailClient } from './gmail/client.js'
import { createServer } from './server.js'

const accessToken = process.env.GMAIL_ACCESS_TOKEN
if (!accessToken) {
  console.error('GMAIL_ACCESS_TOKEN is not set')
  process.exit(1)
}
const gmail = new GmailClient({ baseUrl: process.env.GMAIL_BASE_URL ?? 'https://gmail.googleapis.com', accessToken })
await createServer({ gmail }).connect(new StdioServerTransport())
