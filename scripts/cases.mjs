// Reads the spec's criterion ids and every test case's name from the source text. Shared by the traceability table
// and the harness guard.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

export const ID = /^(R\d+|E\d+|H\d+|D\d+|K\d+):/
const CASE = /\b(?:it|test)(\.skip|\.todo)?\(\s*(['"`])((?:\\.|(?!\2).)*)\2/g

/** The criterion ids and their whole text, from `- **ID** text` items in the spec (continuation lines indented). */
export function specCriteria(text) {
  const out = new Map()
  let current = null
  for (const line of text.split('\n')) {
    const m = /^- \*\*([A-Z]\d+)\*\* (.*)$/.exec(line)
    if (m) {
      current = m[1]
      out.set(current, m[2])
    } else if (current && /^ {2}\S/.test(line)) {
      out.set(current, `${out.get(current)} ${line.trim()}`)
    } else {
      current = null
    }
  }
  return out
}

/**
 * The spans of the `describe.skip(` blocks in a file: each from its opening line to the first later line that is `})` at
 * the opening line's indentation, as the repository's formatting writes every block.
 */
function skippedBlocks(text) {
  const spans = []
  let offset = 0
  let open = null
  for (const line of text.split('\n')) {
    const m = /^(\s*)describe\.skip\(/.exec(line)
    if (!open && m) open = { indent: m[1], start: offset }
    else if (open && line === `${open.indent}})`) {
      spans.push([open.start, offset + line.length])
      open = null
    }
    offset += line.length + 1
  }
  if (open) spans.push([open.start, text.length])
  return spans
}

/**
 * Each test case in a file: its full name, its id, its body (to the next case), and whether it is skipped (written
 * `it.skip`, `test.skip` or `it.todo`, or inside a `describe.skip` block).
 */
export function casesIn(text, file) {
  const blocks = skippedBlocks(text)
  const found = [...text.matchAll(CASE)].map((m) => ({ name: m[3], index: m.index, marked: Boolean(m[1]) }))
  return found.map((c, i) => ({
    file,
    name: c.name,
    id: ID.exec(c.name)?.[1] ?? null,
    body: text.slice(c.index, i + 1 < found.length ? found[i + 1].index : text.length),
    skipped: c.marked || blocks.some(([a, b]) => c.index >= a && c.index < b),
  }))
}

export function testFiles(root) {
  const out = []
  const walk = (dir) => {
    for (const f of readdirSync(dir)) {
      const p = join(dir, f)
      if (statSync(p).isDirectory()) walk(p)
      else if (/\.(test|spec)\.ts$/.test(f)) out.push(p)
    }
  }
  walk(join(root, 'tests'))
  return out.sort()
}

export function allCases(root) {
  return testFiles(root).flatMap((f) => casesIn(readFileSync(f, 'utf8'), f.slice(root.length + 1)))
}
