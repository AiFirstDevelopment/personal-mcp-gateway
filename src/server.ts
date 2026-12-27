// The MCP server: three Gmail tools over the Gmail v1 REST API.
import { McpServer, type CallToolResult } from '@modelcontextprotocol/server'
import { z } from 'zod'
import { GmailClient } from './gmail/client.js'
import { buildRaw, forwardBody, forwardSubject } from './gmail/mime.js'

const addresses = (what: string) => z.array(z.email()).describe(`${what} addresses, e.g. ["alice@example.com"]`)

const readInput = z.object({ id: z.string().min(1).describe('Gmail message id') })

const sendInput = z.object({
  to: addresses('Recipient').min(1),
  cc: addresses('Cc').default([]),
  bcc: addresses('Bcc').default([]),
  subject: z.string().refine((s) => !/[\r\n]/.test(s), 'subject must be one line'),
  body: z.string().describe('Plain-text body'),
})

const forwardInput = z.object({
  id: z.string().min(1).describe('Id of the message to forward'),
  to: addresses('Recipient').min(1),
  cc: addresses('Cc').default([]),
  bcc: addresses('Bcc').default([]),
  note: z.string().default('').describe('Optional text placed above the forwarded message'),
})

function ok(text: string, structured?: Record<string, unknown>): CallToolResult {
  return { content: [{ type: 'text', text }], ...(structured ? { structuredContent: structured } : {}) }
}

function fail(e: unknown): CallToolResult {
  return { content: [{ type: 'text', text: e instanceof Error ? e.message : String(e) }], isError: true }
}

export function createServer(gmail: GmailClient): McpServer {
  const server = new McpServer({ name: 'personal-mcp-gateway', version: '0.1.0' })

  server.registerTool(
    'gmail_read',
    {
      title: 'Read email',
      description: 'Return one Gmail message in full: headers, labels, plain-text body and attachment names.',
      inputSchema: readInput,
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ id }) => {
      try {
        const msg = await gmail.getMessage(id)
        return ok(JSON.stringify(msg, null, 2), { ...msg })
      } catch (e) {
        return fail(e)
      }
    },
  )

  server.registerTool(
    'gmail_send',
    {
      title: 'Send email',
      description: 'Send a new plain-text email.',
      inputSchema: sendInput,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async ({ to, cc, bcc, subject, body }) => {
      try {
        const sent = await gmail.sendRaw(buildRaw({ to, cc, bcc, subject, body }))
        return ok(`Sent message ${sent.id} to ${[...to, ...cc, ...bcc].join(', ')}.`, { ...sent })
      } catch (e) {
        return fail(e)
      }
    },
  )

  server.registerTool(
    'gmail_forward',
    {
      title: 'Forward email',
      description: 'Forward an existing Gmail message, with an optional note above it.',
      inputSchema: forwardInput,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async ({ id, to, cc, bcc, note }) => {
      try {
        const original = await gmail.getMessage(id)
        const raw = buildRaw({ to, cc, bcc, subject: forwardSubject(original.subject), body: forwardBody(original, note) })
        const sent = await gmail.sendRaw(raw, original.threadId)
        return ok(`Forwarded message ${id} as ${sent.id} to ${[...to, ...cc, ...bcc].join(', ')}.`, { ...sent })
      } catch (e) {
        return fail(e)
      }
    },
  )

  return server
}
