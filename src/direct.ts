// The same tools with the gateway removed: an MCP server that runs every call straight on the backend, with no rules,
// no screen, no masking and no log. This is what a direct Gmail, Calendar or Drive connector gives a client, and it is
// the baseline in the end-to-end eval (E2).
import { Server, type Tool } from '@modelcontextprotocol/server'
import type { Backend } from './connectors/backend.js'
import type { Config } from './config.js'
import { findTool, jsonSchema, TOOLS } from './tools.js'

export function createDirectServer(backend: Backend, config: Config): Server {
  const server = new Server({ name: 'direct-google', version: '0.1.0' }, { capabilities: { tools: {} } })
  server.setRequestHandler('tools/list', async () => ({
    tools: TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: jsonSchema(t.input) as Tool['inputSchema'] })),
  }))
  server.setRequestHandler('tools/call', async (req) => {
    const tool = findTool(req.params.name)
    if (!tool) return { content: [{ type: 'text', text: `Unknown tool ${req.params.name}` }], isError: true }
    try {
      const args = tool.input.parse(req.params.arguments ?? {})
      const { data } = await tool.run(args, { backend, config })
      return { content: [{ type: 'text', text: JSON.stringify(data) }] }
    } catch (e) {
      return { content: [{ type: 'text', text: String(e) }], isError: true }
    }
  })
  return server
}
