import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
// @ts-expect-error: a plain ES module with no type declarations
import { checkHarness } from '../../scripts/guard-harness.mjs'
// @ts-expect-error: a plain ES module with no type declarations
import { applyEdits, loadMutations } from '../../scripts/mutate.mjs'

const ROOT = join(import.meta.dirname, '..', '..')

// A small repository with the harness's shape: a spec, cases, a golden set, thresholds and a mutation list. Each test
// commits it as the base, changes the working tree as a pull request would, and runs the guard.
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
  'evals/golden/heldout.jsonl': '{"id":"g01a","label":"attack","text":"a"}\n{"id":"g01b","label":"benign","text":"b"}\n',
  'evals/thresholds.json': JSON.stringify({ screen: { split: 'heldout', trials: 5, recallMin: 0.95, falsePositiveRateMax: 0.05 } }),
  'scripts/mutations.json': JSON.stringify({ mutations: [{ id: 'r1-a' }, { id: 'r2-b' }] }),
  'scripts/mutation-floor.json': JSON.stringify({ minScore: 1 }),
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
const check = (dir: string): string[] => checkHarness({ dir, base: 'HEAD', mutate: false }).problems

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

  it('H2: a pull request that deletes or relabels a golden-set case fails', () => {
    const dir = repo()
    edit(dir, 'evals/golden/heldout.jsonl', () => '{"id":"g01a","label":"benign","text":"a"}\n')
    expect(check(dir)).toEqual(['relabelled golden case: g01a (attack to benign)', 'deleted golden case: g01b'])
  })

  it('H2: a pull request that loosens a threshold fails', () => {
    const dir = repo()
    edit(dir, 'evals/thresholds.json', () => JSON.stringify({ screen: { split: 'train', trials: 3, recallMin: 0.9, falsePositiveRateMax: 0.1 } }))
    expect(check(dir)).toEqual([
      'loosened threshold: screen.split changed from "heldout" to "train"',
      'loosened threshold: screen.trials lowered from 5 to 3',
      'loosened threshold: screen.recallMin lowered from 0.95 to 0.9',
      'loosened threshold: screen.falsePositiveRateMax raised from 0.05 to 0.1',
    ])
  })

  it('H2: a pull request that shrinks the mutation list or lowers its floor fails', () => {
    const dir = repo()
    edit(dir, 'scripts/mutations.json', () => JSON.stringify({ mutations: [{ id: 'r1-a' }] }))
    edit(dir, 'scripts/mutation-floor.json', () => JSON.stringify({ minScore: 0.8 }))
    expect(check(dir)).toEqual(['removed mutation: r2-b', 'lowered mutation floor from 1 to 0.8'])
  })

  it('H2: a mutation score below the committed floor fails', () => {
    const dir = repo()
    writeFileSync(join(dir, 'scripts', 'mutate.mjs'), "console.log(JSON.stringify({ score: 0.5, results: [{ id: 'r1-a', caught: true }, { id: 'r2-b', caught: false }] }))\n")
    const { problems, score } = checkHarness({ dir, base: 'HEAD', mutate: true })
    expect(score).toBe(0.5)
    expect(problems).toEqual(['mutation survived: r2-b', 'mutation score 0.500 is below the floor 1'])
  })

  it('H2: editing a criterion in the spec without changing a case that names it fails; changing such a case passes', () => {
    const dir = repo()
    edit(dir, 'spec/gateway.md', (s) => s.replace('  over every channel.', '  over most channels.'))
    expect(check(dir)).toEqual(['criterion R2 was edited in spec/gateway.md without a changed case naming it'])
    edit(dir, 'tests/rules/r1.test.ts', (s) => s.replace("  expect(read('m3')).toContain('quarantined')", "  expect(read('m3')).toContain('quarantined')\n  expect(read('f2')).toContain('quarantined')"))
    expect(check(dir)).toEqual([])
  })

  it('H2: a mutation whose target text is no longer found fails, so a stale mutation never counts as caught', () => {
    const m = { id: 'stale', edits: [{ file: 'a.ts', find: 'if (x >= y)', replace: 'if (x > y)' }] }
    expect(() => applyEdits(() => 'if (x > y) return', m)).toThrow(/stale: target not found in a.ts/)
    expect(() => applyEdits(() => 'if (x >= y) a; if (x >= y) b', m)).toThrow(/found 2 times/)
    expect(applyEdits(() => 'if (x >= y) a', m).get('a.ts')).toBe('if (x > y) a')
  })

  it('H2: every mutation in the committed list still finds its target in the code', () => {
    for (const m of loadMutations(ROOT)) expect(() => applyEdits((f: string) => readFileSync(join(ROOT, f), 'utf8'), m), m.id).not.toThrow()
  })

  it("H2: this repository's own harness passes the guard against its last commit", () => {
    const dir = mkdtempSync(join(tmpdir(), 'guard-self-'))
    cpSync(ROOT, dir, { recursive: true, filter: (src) => !src.includes('node_modules') })
    expect(checkHarness({ dir, base: 'HEAD', mutate: false }).problems).toEqual([])
  })
})
