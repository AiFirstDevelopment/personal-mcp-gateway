import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { configFiles, doctor } from '../../src/doctor.js'

function seededHome(claudeJson: unknown, desktop?: unknown): string {
  const home = mkdtempSync(join(tmpdir(), 'doctor-home-'))
  writeFileSync(join(home, '.claude.json'), JSON.stringify(claudeJson))
  if (desktop) {
    mkdirSync(join(home, 'Library', 'Application Support', 'Claude'), { recursive: true })
    writeFileSync(join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json'), JSON.stringify(desktop))
  }
  return home
}

describe('D1: doctor finds direct connectors', () => {
  it('D1: with a direct Gmail connector in a seeded Claude Code config, doctor names it and exits non-zero', () => {
    const home = seededHome({
      mcpServers: {
        gateway: { command: 'npx', args: ['personal-mcp-gateway', 'serve'] },
        'my-gmail': { command: 'npx', args: ['-y', '@gongrzhe/server-gmail-autoauth-mcp'] },
      },
    })
    const cwd = mkdtempSync(join(tmpdir(), 'doctor-cwd-'))
    let status = 0
    let stdout = ''
    try {
      stdout = execFileSync(process.execPath, ['--import', 'tsx', join(process.cwd(), 'src/cli.ts'), 'doctor'], { env: { ...process.env, HOME: home }, cwd: process.cwd() }).toString()
    } catch (e) {
      const err = e as { status: number; stdout: Buffer }
      status = err.status
      stdout = err.stdout.toString()
    }
    expect(status).not.toBe(0)
    expect(stdout).toContain('"my-gmail"')
    expect(stdout).not.toContain('"gateway"')
    void cwd
  })

  it('D1: direct Calendar and Drive connectors in a project and in Claude Desktop are named too', () => {
    const home = seededHome(
      { projects: { '/work': { mcpServers: { cal: { url: 'https://calendar-mcp.example/mcp', headers: { 'X-Api': 'google-calendar' } } } } } },
      { mcpServers: { drive: { command: 'node', args: ['gdrive-server.js'] } } },
    )
    const lines: string[] = []
    const code = doctor((l) => lines.push(l), configFiles(home, home))
    expect(code).toBe(1)
    expect(lines.join('\n')).toContain('"cal"')
    expect(lines.join('\n')).toContain('"drive"')
  })

  it('D1: with only the gateway configured, doctor exits zero', () => {
    const home = seededHome({ mcpServers: { gateway: { command: 'personal-mcp-gateway' } } })
    const lines: string[] = []
    expect(doctor((l) => lines.push(l), configFiles(home, home))).toBe(0)
  })
})
