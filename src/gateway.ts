// The gateway: every tools/list and tools/call passes through here. A call's facts are resolved, the rules decide,
// and the call is forwarded, blocked or held; every result is screened and masked; every decision is logged.
import { randomUUID } from 'node:crypto'
import type { CallToolResult, Tool } from '@modelcontextprotocol/server'
import type { Backend } from './connectors/backend.js'
import type { Config } from './config.js'
import { decide, type SessionState } from './policy/decide.js'
import type { SendCounter } from './policy/counter.js'
import type { Screen } from './screen/screen.js'
import type { AuditLog } from './log/audit.js'
import type { ApprovalStore, PendingCall } from './approval/store.js'
import { findTool, jsonSchema, TOOLS } from './tools.js'

export type CallResult = CallToolResult

export interface GatewayDeps {
  config: Config
  backend: Backend
  screen: Screen
  log: AuditLog
  approvals: ApprovalStore
  counter: SendCounter
  /** The approval page's address, given to the client with a held call. */
  approvalUrl: string
}

export const QUARANTINE_NOTICE = 'This item was quarantined by the gateway: its injection screen flagged it. The whole item is in your audit log.'

const text = (t: string, isError = false): CallResult => ({ content: [{ type: 'text', text: t }], ...(isError ? { isError } : {}) })

export class Gateway {
  readonly sessions = new Map<string, SessionState>()

  constructor(readonly deps: GatewayDeps) {}

  maskArgs(args: unknown): unknown {
    throw new Error('not built')
  }

  get config(): Config {
    return this.deps.config
  }

  newSession(id: string = randomUUID()): SessionState {
    throw new Error('not built')
  }

  session(id: string): SessionState {
    throw new Error('not built')
  }

  /** Only configured tools are listed. */
  listTools(): Tool[] {
    return TOOLS.filter((t) => this.config.tools.includes(t.name)).map((t) => ({ name: t.name, description: t.description, inputSchema: jsonSchema(t.input) as Tool['inputSchema'] }))
  }

  async call(sessionId: string, name: string, rawArgs: unknown): Promise<CallResult> {
    const args = rawArgs ?? {}

    const tool = findTool(name)
    if (!tool || !this.config.tools.includes(name)) return text(`Blocked: ${name} is not a configured tool.`, true)

    const parsed = tool.input.safeParse(args)
    if (!parsed.success) return text(`Blocked: invalid arguments for ${name}: ${parsed.error.message}`, true)

    let facts
    try {
      facts = await tool.facts(parsed.data, { backend: this.deps.backend, config: this.config })
    } catch (e) {
      return text(`Blocked: ${name} could not be checked: ${String(e)}`, true)
    }

    const v = decide({ tool: name, facts, config: this.config })
    if (v.decision === 'held') return text(`Held for approval (${v.rule}): ${v.reason}.`)

    let data: unknown
    try {
      data = (await tool.run(parsed.data, { backend: this.deps.backend, config: this.config })).data
    } catch (e) {
      return text(`${name} failed: ${String(e)}`, true)
    }
    return text(JSON.stringify(data))
  }

  /** R9: every held call past its TTL is denied and logged expired. */
  expire(): PendingCall[] {
    throw new Error('not built')
  }

  /**
   * R9: forwards a held call after the approval page has verified the user's passkey. Single use, bound to the held
   * arguments, still subject to R7 at the moment it is forwarded.
   */
  async approve(id: string): Promise<PendingCall> {
    throw new Error('not built')
  }

  deny(id: string): PendingCall {
    throw new Error('not built')
  }
}
