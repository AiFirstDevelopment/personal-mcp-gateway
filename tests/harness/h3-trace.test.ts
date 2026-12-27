import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
// @ts-expect-error: a plain ES module with no type declarations
import { traceability } from '../../scripts/trace.mjs'

const ROOT = join(import.meta.dirname, '..', '..')

describe('H3: traceability', () => {
  it('H3: every criterion id has at least one case, and every case names an id in the spec', () => {
    expect(traceability(ROOT).problems).toEqual([])
  })

  it('H3: docs/traceability.md is the table generated from the tests', () => {
    expect(readFileSync(join(ROOT, 'docs', 'traceability.md'), 'utf8')).toBe(traceability(ROOT).table)
  })
})
