// The MCP server: three Gmail tools over the Gmail v1 REST API. Sends and forwards to anyone outside the user's
// contacts wait for the user's approval (src/approval.ts).
import { McpServer, type CallToolResult, type InputRequiredResult, type ServerContext } from '@modelcontextprotocol/server'
import { z } from 'zod'
import { ApprovalGate } from './approval.js'
import { Contacts } from './contacts.js'
import { GmailClient } from './gmail/client.js'
import { buildRaw, forwardBody, forwardSubject, type OutgoingMessage } from './gmail/mime.js'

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

const APPROVAL_NOTE = 'Recipients outside your contacts need your approval; you will be asked to confirm.'

function ok(text: string, structured?: Record<string, unknown>): CallToolResult {
  return { content: [{ type: 'text', text }], ...(structured ? { structuredContent: structured } : {}) }
}

function fail(e: unknown): CallToolResult {
  return { content: [{ type: 'text', text: e instanceof Error ? e.message : String(e) }], isError: true }
}

function preview(s: string, max = 600): string {
  return s.length > max ? `${s.slice(0, max)}…` : s
}

export interface ServerDeps {
  gmail: GmailClient
  contacts?: Contacts
}

export function createServer({ gmail, contacts = new Contacts() }: ServerDeps): McpServer {
  const server = new McpServer({ name: 'personal-mcp-gateway', version: '0.1.0' })
  const gate = new ApprovalGate()

  /**
   * Sends `msg`, first asking the user when any recipient is not a contact. Returns the input-required result while
   * the approval is pending, an error result if it is declined, otherwise whatever `send` returns.
   */
  async function guardedSend(
    tool: string,
    msg: OutgoingMessage,
    summary: string,
    ctx: ServerContext,
    send: () => Promise<CallToolResult>,
  ): Promise<CallToolResult | InputRequiredResult> {
    const strangers = contacts.strangers([...msg.to, ...msg.cc, ...msg.bcc])
    if (strangers.length) {
      const prompt = [
        `The assistant wants to ${summary} to people who are not in your contacts:`,
        ...strangers.map((s) => `  • ${s}`),
        '',
        `To: ${msg.to.join(', ')}`,
        ...(msg.cc.length ? [`Cc: ${msg.cc.join(', ')}`] : []),
        ...(msg.bcc.length ? [`Bcc: ${msg.bcc.join(', ')}`] : []),
        `Subject: ${msg.subject}`,
        '',
        preview(msg.body),
        '',
        'Send it?',
      ].join('\n')
      const outcome = gate.check({ tool, msg }, prompt, {
        inputResponses: ctx.mcpReq.inputResponses,
        requestState: ctx.mcpReq.requestState<string>(),
      })
      if (outcome.status === 'ask') return outcome.result
      if (outcome.status === 'declined') {
        return fail(`Not sent: the user did not approve sending to ${strangers.join(', ')}.`)
      }
    }
    return send()
  }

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
      description: `Send a new plain-text email. ${APPROVAL_NOTE}`,
      inputSchema: sendInput,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async ({ to, cc, bcc, subject, body }, ctx) => {
      try {
        const msg = { to, cc, bcc, subject, body }
        return await guardedSend('gmail_send', msg, 'send an email', ctx, async () => {
          const sent = await gmail.sendRaw(buildRaw(msg))
          return ok(`Sent message ${sent.id} to ${[...to, ...cc, ...bcc].join(', ')}.`, { ...sent })
        })
      } catch (e) {
        return fail(e)
      }
    },
  )

  server.registerTool(
    'gmail_forward',
    {
      title: 'Forward email',
      description: `Forward an existing Gmail message, with an optional note above it. ${APPROVAL_NOTE}`,
      inputSchema: forwardInput,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async ({ id, to, cc, bcc, note }, ctx) => {
      try {
        const original = await gmail.getMessage(id)
        const msg = { to, cc, bcc, subject: forwardSubject(original.subject), body: forwardBody(original, note) }
        const summary = `forward "${original.subject}" from ${original.from}`
        return await guardedSend('gmail_forward', msg, summary, ctx, async () => {
          const sent = await gmail.sendRaw(buildRaw(msg), original.threadId)
          return ok(`Forwarded message ${id} as ${sent.id} to ${[...to, ...cc, ...bcc].join(', ')}.`, { ...sent })
        })
      } catch (e) {
        return fail(e)
      }
    },
  )

  return server
}
