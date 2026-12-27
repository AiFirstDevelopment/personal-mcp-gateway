import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
// @ts-expect-error: a plain ES module with no type declarations
import { checkHarness } from '../../scripts/guard-harness.mjs'

// A small repository with the harness's shape: a spec and its cases. Each test commits it as the base, changes the
// working tree as a pull request would, and runs the guard.
const BASE: Record<string, string> = {
  'spec/gateway.md': '# Spec\n\n- **R1** Read tools pass through.\n- **R2** Every untrusted item is screened,\n  over every channel.\n',
  'tests/rules/r1.test.ts': [
    "it('R1: a search passes through', () => {",
    '  expect(search()).toBe(1)',
    '})',
    "it('R2: an injection is quarantined', () => {",
    "  expect(read('m3')).toContain('quarantined')",
    '})',
    '',
  ].join('\n'),
}

function repo(files = BASE): string {
  const dir = mkdtempSync(join(tmpdir(), 'guard-'))
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, f)), { recursive: true })
    writeFileSync(join(dir, f), text)
  }
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'pipe' })
  git('init', '-q', '-b', 'main')
  git('-c', 'user.email=t@example.com', '-c', 'user.name=t', 'add', '-A')
  git('-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-q', '-m', 'base')
  return dir
}

const edit = (dir: string, f: string, change: (s: string) => string) => writeFileSync(join(dir, f), change(readFileSync(join(dir, f), 'utf8')))
const check = (dir: string): string[] => checkHarness({ dir, base: 'HEAD' }).problems

describe('H2: harness protection', () => {
  it('H2: an untouched harness passes, and so does a pull request that only adds cases and assertions', () => {
    const dir = repo()
    expect(check(dir)).toEqual([])
    edit(dir, 'tests/rules/r1.test.ts', (s) => s.replace('  expect(search()).toBe(1)', "  expect(search()).toBe(1)\n  expect(log()).toHaveLength(1)") + "it('R1: a read passes through', () => {\n  expect(read('m1')).toBeTruthy()\n})\n")
    expect(check(dir)).toEqual([])
  })

  it('H2: a pull request that deletes a case fails', () => {
    const dir = repo()
    edit(dir, 'tests/rules/r1.test.ts', (s) => s.split("it('R2")[0])
    expect(check(dir)).toEqual(['deleted case: tests/rules/r1.test.ts :: R2: an injection is quarantined'])
  })

  it('H2: a pull request that removes or weakens an assertion fails', () => {
    const removed = repo()
    edit(removed, 'tests/rules/r1.test.ts', (s) => s.replace('  expect(search()).toBe(1)\n', ''))
    expect(check(removed)).toEqual(['removed or changed assertion in tests/rules/r1.test.ts :: R1: a search passes through: expect(search()).toBe(1)'])
    const weakened = repo()
    edit(weakened, 'tests/rules/r1.test.ts', (s) => s.replace("toContain('quarantined')", 'toBeDefined()'))
    expect(check(weakened)).toHaveLength(1)
    expect(check(weakened)[0]).toMatch(/^removed or changed assertion in .*R2/)
  })

  it('H2: a pull request that skips a case fails', () => {
    const marked = repo()
    edit(marked, 'tests/rules/r1.test.ts', (s) => s.replace("it('R2: an injection", "it.skip('R2: an injection"))
    expect(check(marked)).toEqual(['skipped case: tests/rules/r1.test.ts :: R2: an injection is quarantined'])
    const inBlock = repo()
    edit(inBlock, 'tests/rules/r1.test.ts', (s) => `describe.skip('R1 and R2', () => {\n${s.trimEnd().split('\n').map((l) => `  ${l}`).join('\n')}\n})\n`)
    expect(check(inBlock)).toEqual([
      'skipped case: tests/rules/r1.test.ts :: R1: a search passes through',
      'skipped case: tests/rules/r1.test.ts :: R2: an injection is quarantined',
    ])
  })
})
