// Reads the spec's criterion ids and every test case's name from the source text. Shared by the traceability table
// and the harness guard.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

export const ID = /^(R\d+|E\d+|H\d+|D\d+|K\d+):/
const CASE = /\b(?:it|test)\(\s*(['"`])((?:\\.|(?!\1).)*)\1/g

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

/** Each test case in a file: its full name, its id, and its body (to the next case). */
export function casesIn(text, file) {
  const found = [...text.matchAll(CASE)].map((m) => ({ name: m[2], index: m.index }))
  return found.map((c, i) => ({
    file,
    name: c.name,
    id: ID.exec(c.name)?.[1] ?? null,
    body: text.slice(c.index, i + 1 < found.length ? found[i + 1].index : text.length),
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
