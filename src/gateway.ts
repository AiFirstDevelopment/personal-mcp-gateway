// The gateway: every tools/list and tools/call passes through here. A call's facts are resolved, the rules decide,
// and the call is forwarded or held.
import type { CallToolResult, Tool } from '@modelcontextprotocol/server'
import type { Backend } from './connectors/backend.js'
import type { Config } from './config.js'
import { decide } from './policy/decide.js'
import { findTool, jsonSchema, TOOLS } from './tools.js'

export type CallResult = CallToolResult

export interface GatewayDeps {
  config: Config
  backend: Backend
}

const text = (t: string, isError = false): CallResult => ({ content: [{ type: 'text', text: t }], ...(isError ? { isError } : {}) })

export class Gateway {
  constructor(readonly deps: GatewayDeps) {}

  get config(): Config {
    return this.deps.config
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
}
