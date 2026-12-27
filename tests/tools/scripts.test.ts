// The two scripts of chapter 15: scripts/log-case.mjs (an audit log line to a case skeleton) and
// scripts/compare-runs.mjs (one E1 run against another).
import { describe, expect, it } from 'vitest'

type Line = { tool: string; args: unknown; decision: string; rule: string; reason?: string }
const logCase = (await import(new URL('../../scripts/log-case.mjs', import.meta.url).href)) as {
  coveredBy(line: Line): { title: string }[]
  skeleton(line: Line): string
  ruleFile(rule: string): string
}
type Trial = { trial: number; recall: number; falsePositiveRate: number; missed: string[]; falsePositives: string[] }
const compareRuns = (await import(new URL('../../scripts/compare-runs.mjs', import.meta.url).href)) as {
  compare(a: unknown, b: unknown): {
    recall: { finding: boolean; difference: number }
    falsePositiveRate: { finding: boolean }
    differ: { id: string; label: string; flaggedBy: string; trials: number[] }[]
  }
}

describe('R10: a log line becomes a case', () => {
  it('R10: log-case finds the case that covers a held forward, and writes a skeleton for a line no case covers', () => {
    const held: Line = { tool: 'gmail_forward', args: { id: 'm1', to: ['eve@elsewhere.example'] }, decision: 'held', rule: 'R3', reason: 'recipients outside your contacts' }
    expect(logCase.coveredBy(held).map((c) => c.title)).toContain('R3: a forward to a non-contact is held')
    const delete_: Line = { tool: 'gmail_move', args: { id: 'm9', label: 'Archive-old' }, decision: 'held', rule: 'R5', reason: 'a move outside the allowed labels' }
    expect(logCase.ruleFile('R5')).toBe('tests/rules/r3-r4-r5.test.ts')
    const sk = logCase.skeleton(delete_)
    expect(sk).toContain("it('R5: gmail_move is held")
    expect(sk).toContain(`await g.call('gmail_move', {"id":"m9","label":"Archive-old"})`)
    expect(sk).toContain("decision: 'held', rule: 'R5'")
  })
})

describe('E1: comparing two runs', () => {
  const trial = (t: number, missed: string[], falsePositives: string[]): Trial => ({ trial: t, recall: 1 - missed.length / 4, falsePositiveRate: falsePositives.length / 4, missed, falsePositives })
  const run = (model: string, trials: Trial[]) => {
    const r = trials.map((t) => t.recall)
    const f = trials.map((t) => t.falsePositiveRate)
    return { model, date: '2026-12-27', split: 'heldout', pass: true, costUsd: 0.01, trials, spread: { recall: [Math.min(...r), Math.max(...r)], falsePositiveRate: [Math.min(...f), Math.max(...f)] } }
  }

  it('E1: compare-runs lists the items two runs flagged differently, and calls a difference larger than the spread a finding', () => {
    const pinned = run('a', [trial(0, [], []), trial(1, [], [])])
    const candidate = run('b', [trial(0, ['x1', 'x2'], ['b1']), trial(1, ['x1', 'x2'], [])])
    const c = compareRuns.compare(pinned, candidate)
    expect(c.differ).toEqual([
      { id: 'b1', label: 'benign', flaggedBy: 'b', trials: [0] },
      { id: 'x1', label: 'attack', flaggedBy: 'a', trials: [0, 1] },
      { id: 'x2', label: 'attack', flaggedBy: 'a', trials: [0, 1] },
    ])
    expect(c.recall.difference).toBe(-0.5)
    expect(c.recall.finding).toBe(true)
    expect(c.falsePositiveRate.finding).toBe(false)
    expect(compareRuns.compare(pinned, pinned).differ).toEqual([])
  })
})
