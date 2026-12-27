// The tools the gateway offers. Each tool has a schema for its arguments, a function that resolves the facts the rules
// need (its kind and its recipients), and a function that runs it on the backend.
import { z } from 'zod'
import type { Backend } from './connectors/backend.js'
import type { Config } from './config.js'

/** What a call does, as the rules see it. */
export type CallKind = 'outbound'

export interface CallFacts {
  kind: CallKind
  /** Every address an outbound action reaches. */
  recipients: string[]
}

export interface ToolResult {
  data: unknown
}

export interface ToolDef<A = any> {
  name: string
  description: string
  input: z.ZodType<A>
  facts(args: A, ctx: { backend: Backend; config: Config }): Promise<CallFacts>
  run(args: A, ctx: { backend: Backend; config: Config }): Promise<ToolResult>
}

const emails = z.array(z.string()).default([])

const facts = (kind: CallKind, extra: Partial<CallFacts> = {}): CallFacts => ({ kind, recipients: [], ...extra })
const plain = (data: unknown): ToolResult => ({ data })

function defineTool<S extends z.ZodType>(def: {
  name: string
  description: string
  input: S
  facts(args: z.output<S>, ctx: { backend: Backend; config: Config }): Promise<CallFacts>
  run(args: z.output<S>, ctx: { backend: Backend; config: Config }): Promise<ToolResult>
}): ToolDef<z.output<S>> {
  return def as ToolDef<z.output<S>>
}

/** The address fields of a message's arguments. */
interface MessageAddresses {
  to: string[]
  bcc?: string[]
}

/** Every address a message reaches: to, then cc, then bcc. */
function recipientsOf(a: MessageAddresses): string[] {
  return [...a.to, ...(a.bcc ?? [])]
}

export const TOOLS: ToolDef[] = [
  defineTool({
    name: 'gmail_send',
    description: 'Send a new email.',
    input: z.object({ to: z.array(z.string()).min(1), cc: emails, bcc: emails, subject: z.string(), body: z.string() }),
    facts: async (a) => facts('outbound', { recipients: recipientsOf(a) }),
    run: async (a, { backend }) => plain(await backend.gmailSend(a)),
  }),
]

export const TOOL_NAMES = TOOLS.map((t) => t.name)

export function findTool(name: string): ToolDef | undefined {
  return TOOLS.find((t) => t.name === name)
}

export function jsonSchema(input: z.ZodType): Record<string, unknown> {
  const s = z.toJSONSchema(input, { io: 'input' }) as Record<string, unknown>
  delete s.$schema
  return s
}
