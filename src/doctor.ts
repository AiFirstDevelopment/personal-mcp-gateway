// `doctor`: finds MCP client configs on this machine that reach Gmail, Calendar or Drive directly, around the gateway.
// A direct connector holds its own Google credentials, so none of the gateway's rules apply to it.
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export interface Finding {
  file: string
  server: string
  why: string
}

export function configFiles(home: string = homedir(), cwd: string = process.cwd()): string[] {
  return [
    join(home, '.claude.json'),
    join(home, '.claude', 'settings.json'),
    join(cwd, '.mcp.json'),
    join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json'),
    join(home, '.config', 'Claude', 'claude_desktop_config.json'),
    join(home, '.cursor', 'mcp.json'),
    join(home, '.codeium', 'windsurf', 'mcp_config.json'),
  ]
}

const DIRECT = /gmail|google[-_ ]?calendar|gcal|google[-_ ]?drive|gdrive|googleapis\.com|google[-_ ]?workspace|workspace-mcp/i
const GATEWAY = /personal-mcp-gateway/i

/** Every `mcpServers` map in a config file: at the top, and under each project in ~/.claude.json. */
function serverMaps(json: any): Record<string, unknown>[] {
  const maps: Record<string, unknown>[] = []
  if (json?.mcpServers && typeof json.mcpServers === 'object') maps.push(json.mcpServers)
  for (const p of Object.values(json?.projects ?? {})) {
    const s = (p as any)?.mcpServers
    if (s && typeof s === 'object') maps.push(s)
  }
  return maps
}

export function scan(files: string[]): Finding[] {
  const findings: Finding[] = []
  for (const file of files) {
    if (!existsSync(file)) continue
    let json: unknown
    try {
      json = JSON.parse(readFileSync(file, 'utf8'))
    } catch {
      continue
    }
    for (const map of serverMaps(json)) {
      for (const [name, entry] of Object.entries(map)) {
        const text = `${name} ${JSON.stringify(entry)}`
        if (GATEWAY.test(text)) continue
        const hit = DIRECT.exec(text)
        if (hit) findings.push({ file, server: name, why: `mentions "${hit[0]}"` })
      }
    }
  }
  return findings
}

/** Prints the findings and returns the exit code: 1 when a direct connector exists. */
export function doctor(out: (line: string) => void, files: string[] = configFiles()): number {
  const findings = scan(files)
  if (!findings.length) {
    out('No MCP client reaches Gmail, Calendar or Drive directly. Only the gateway holds Google access.')
    return 0
  }
  for (const f of findings) out(`Direct connector "${f.server}" in ${f.file} (${f.why}). It bypasses the gateway; remove it.`)
  return 1
}
