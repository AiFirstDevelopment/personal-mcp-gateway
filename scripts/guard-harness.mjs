// H2: harness protection. Compares a pull request's head with its base and fails when the harness was weakened:
//   - a test case was deleted (matched by file and name) or skipped;
//   - an assertion (an `expect(` line) in a surviving case was removed or changed.
//   node scripts/guard-harness.mjs --base origin/main [--dir <repo>]
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { casesIn } from './cases.mjs'

const here = join(dirname(fileURLToPath(import.meta.url)), '..')

function git(dir, args) {
  const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`)
  return r.stdout
}

/** A reader for one side: `base` reads from a git ref, `head` from the working tree. */
function side(dir, ref) {
  return {
    files: (prefix) =>
      ref
        ? git(dir, ['ls-tree', '-r', '--name-only', ref, '--', prefix]).split('\n').filter(Boolean)
        : git(dir, ['ls-files', '-co', '--exclude-standard', '--', prefix]).split('\n').filter((f) => f && existsSync(join(dir, f))),
    read: (path) => {
      if (ref) {
        const r = spawnSync('git', ['show', `${ref}:${path}`], { cwd: dir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
        return r.status === 0 ? r.stdout : null
      }
      return existsSync(join(dir, path)) ? readFileSync(join(dir, path), 'utf8') : null
    },
  }
}

function cases(s) {
  return s
    .files('tests')
    .filter((f) => /\.(test|spec)\.ts$/.test(f))
    .flatMap((f) => casesIn(s.read(f) ?? '', f))
}

const assertions = (body) => body.split('\n').map((l) => l.trim()).filter((l) => l.includes('expect('))

export function checkHarness({ dir = here, base = 'origin/main' } = {}) {
  const b = side(dir, base)
  const h = side(dir, null)
  const problems = []

  // Cases and their assertions.
  const headCases = new Map(cases(h).map((c) => [`${c.file} :: ${c.name}`, c]))
  const baseCases = cases(b)
  for (const c of baseCases) {
    const key = `${c.file} :: ${c.name}`
    const now = headCases.get(key)
    if (!now) {
      problems.push(`deleted case: ${key}`)
      continue
    }
    if (now.skipped && !c.skipped) {
      problems.push(`skipped case: ${key}`)
      continue
    }
    const kept = new Set(assertions(now.body))
    for (const a of assertions(c.body)) if (!kept.has(a)) problems.push(`removed or changed assertion in ${key}: ${a}`)
  }
  return { problems }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const arg = (name) => {
    const i = process.argv.indexOf(name)
    return i > 0 ? process.argv[i + 1] : undefined
  }
  const { problems } = checkHarness({ dir: arg('--dir') ?? here, base: arg('--base') ?? 'origin/main' })
  for (const p of problems) console.error(`guard-harness: ${p}`)
  console.log(problems.length ? `guard-harness: ${problems.length} problem(s)` : 'guard-harness: the harness is intact')
  process.exit(problems.length ? 1 : 0)
}
