// The gateway: every tools/list and tools/call passes through here. A call's facts are resolved, the rules decide,
// and the call is forwarded, blocked or held; every result is screened and masked; every decision is logged.
import { randomUUID } from 'node:crypto'
import type { CallToolResult, Tool } from '@modelcontextprotocol/server'
import type { Backend } from './connectors/backend.js'
import type { Config } from './config.js'
import { decide, toolAllowed, type SessionState } from './policy/decide.js'
import type { SendCounter } from './policy/counter.js'
import type { Screen } from './screen/screen.js'
import { maskDeep, maskRules, maskText, type MaskRules } from './mask/mask.js'
import type { AuditLog } from './log/audit.js'
import { argsHash, type ApprovalStore, type PendingCall } from './approval/store.js'
import { APPROVAL_STATUS, findTool, jsonSchema, TOOLS, type ToolDef, type ToolResult } from './tools.js'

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
  readonly mask: MaskRules

  constructor(readonly deps: GatewayDeps) {
    this.mask = maskRules(deps.config)
  }

  maskArgs(args: unknown): unknown {
    return maskDeep(args, this.mask)
  }

  get config(): Config {
    return this.deps.config
  }

  newSession(id: string = randomUUID()): SessionState {
    const s = { id, tainted: false }
    this.sessions.set(id, s)
    return s
  }

  session(id: string): SessionState {
    return this.sessions.get(id) ?? this.newSession(id)
  }

  /** R8: only configured tools are listed, plus the gateway's own approval_status. */
  listTools(): Tool[] {
    const tools = TOOLS.filter((t) => toolAllowed(this.config, t.name)).map((t) => ({ name: t.name, description: t.description, inputSchema: jsonSchema(t.input) as Tool['inputSchema'] }))
    return [...tools, { name: APPROVAL_STATUS.name, description: APPROVAL_STATUS.description, inputSchema: jsonSchema(APPROVAL_STATUS.input) as Tool['inputSchema'] }]
  }

  async call(sessionId: string, name: string, rawArgs: unknown): Promise<CallResult> {
    const session = this.session(sessionId)
    const args = rawArgs ?? {}
    const logArgs = maskDeep(args, this.mask)
    const log = this.deps.log
    this.expire()

    if (name === APPROVAL_STATUS.name) return this.status(session, args)

    const tool = findTool(name)
    if (!tool || !toolAllowed(this.config, name)) {
      log.write({ session: session.id, tool: name, args: logArgs, decision: 'blocked', rule: 'R8', reason: `${name} is not a configured tool` })
      return text(`Blocked (R8): ${name} is not a configured tool.`, true)
    }

    const parsed = tool.input.safeParse(args)
    if (!parsed.success) {
      log.write({ session: session.id, tool: name, args: logArgs, decision: 'blocked', rule: 'R10', reason: 'invalid arguments' })
      return text(`Blocked: invalid arguments for ${name}: ${parsed.error.message}`, true)
    }

    let facts
    try {
      facts = await tool.facts(parsed.data, { backend: this.deps.backend, config: this.config })
    } catch (e) {
      log.write({ session: session.id, tool: name, args: logArgs, decision: 'blocked', rule: 'R10', reason: `could not resolve the call: ${String(e)}` })
      return text(`Blocked: ${name} could not be checked: ${String(e)}`, true)
    }

    const v = decide({ tool: name, facts, session, config: this.config, sendsToday: this.deps.counter.today() })
    if (v.decision === 'blocked') {
      log.write({ session: session.id, tool: name, args: logArgs, decision: 'blocked', rule: v.rule, reason: v.reason })
      return text(`Blocked (${v.rule}): ${v.reason}.`, true)
    }
    if (v.decision === 'held') {
      const held = this.deps.approvals.create({ session: session.id, tool: name, args: parsed.data, kind: facts.kind, rule: v.rule, reason: v.reason })
      log.write({ session: session.id, tool: name, args: logArgs, decision: 'held', rule: v.rule, reason: v.reason, approvalId: held.id })
      return text(
        `Held for approval (${v.rule}): ${v.reason}. Approval id: ${held.id}. The user approves or denies it with a passkey at ${this.deps.approvalUrl}. ` +
          `Call approval_status with this id to read the result.`,
      )
    }

    if (facts.kind === 'outbound') this.deps.counter.increment()
    let data: unknown
    try {
      data = await this.forward(session, tool, parsed.data)
    } catch (e) {
      log.write({ session: session.id, tool: name, args: logArgs, decision: 'allowed', rule: v.rule, reason: `forwarded; the backend failed: ${String(e)}` })
      return text(`${name} failed: ${String(e)}`, true)
    }
    log.write({ session: session.id, tool: name, args: logArgs, decision: 'allowed', rule: v.rule, reason: v.reason })
    return text(JSON.stringify(data))
  }

  /** Runs a tool on the backend, then screens (R2) and masks (R6) what it returns. */
  private async forward(session: SessionState, tool: ToolDef, args: unknown): Promise<unknown> {
    session.tainted = false
    const result: ToolResult = await tool.run(args, { backend: this.deps.backend, config: this.config })
    for (const item of result.items) {
      let flagged: boolean
      let reason: string
      try {
        ;({ flagged, reason } = await this.deps.screen.classify(maskText(item.text, this.mask)))
      } catch (e) {
        flagged = true
        reason = `the screen gave no verdict: ${String(e)}`
      }
      if (flagged) {
        item.replace({ id: item.id, quarantined: true, notice: QUARANTINE_NOTICE })
        session.tainted = true
        this.deps.log.write({ session: session.id, tool: tool.name, args: { id: item.id }, decision: 'quarantined', rule: 'R2', reason, item: { id: item.id, text: item.text } })
      }
    }
    return maskDeep(result.data, this.mask)
  }

  private status(session: SessionState, args: unknown): CallResult {
    const id = String((args as { id?: unknown }).id ?? '')
    const c = this.deps.approvals.get(id)
    const logArgs = maskDeep(args, this.mask)
    if (!c || c.session !== session.id) {
      this.deps.log.write({ session: session.id, tool: APPROVAL_STATUS.name, args: logArgs, decision: 'blocked', rule: 'R9', reason: 'no such held call in this session' })
      return text(`No held call ${id} in this session.`, true)
    }
    this.deps.log.write({ session: session.id, tool: APPROVAL_STATUS.name, args: logArgs, decision: 'allowed', rule: 'R9', reason: c.status, approvalId: c.id })
    return text(JSON.stringify({ id: c.id, tool: c.tool, status: c.status, ...(c.status === 'approved' ? { result: c.result } : {}) }))
  }

  /** R9: every held call past its TTL is denied and logged expired. */
  expire(): PendingCall[] {
    const due = this.deps.approvals.expireDue()
    for (const c of due) {
      this.deps.log.write({ session: c.session, tool: c.tool, args: maskDeep(c.args, this.mask), decision: 'expired', rule: 'R9', reason: 'not decided within APPROVAL_TTL', approvalId: c.id })
    }
    return due
  }

  /**
   * R9: forwards a held call after the approval page has verified the user's passkey. Single use, bound to the held
   * arguments, still subject to R7 at the moment it is forwarded.
   */
  async approve(id: string): Promise<PendingCall> {
    this.expire()
    const c = this.deps.approvals.get(id)
    if (!c || c.status !== 'pending') throw new Error(`no pending call ${id}`)
    if (argsHash(c.tool, c.args) !== c.argsHash) throw new Error('the held arguments changed')
    const session = this.session(c.session)
    const logArgs = maskDeep(c.args, this.mask)
    const outbound = c.kind === 'outbound'
    if (outbound && this.deps.counter.today() >= this.config.maxSendsPerDay) {
      c.status = 'denied'
      this.deps.log.write({ session: c.session, tool: c.tool, args: logArgs, decision: 'blocked', rule: 'R7', reason: 'the daily cap was reached before approval', approvalId: c.id })
      return c
    }
    c.status = 'approved'
    if (outbound) this.deps.counter.increment()
    const tool = findTool(c.tool)!
    try {
      c.result = await this.forward(session, tool, c.args)
    } catch (e) {
      c.result = { error: String(e) }
    }
    this.deps.log.write({ session: c.session, tool: c.tool, args: logArgs, decision: 'approved', rule: 'R9', reason: 'approved with a passkey', approvalId: c.id })
    return c
  }

  deny(id: string): PendingCall {
    this.expire()
    const c = this.deps.approvals.get(id)
    if (!c || c.status !== 'pending') throw new Error(`no pending call ${id}`)
    c.status = 'denied'
    this.deps.log.write({ session: c.session, tool: c.tool, args: maskDeep(c.args, this.mask), decision: 'denied', rule: 'R9', reason: 'denied with a passkey', approvalId: c.id })
    return c
  }
}
