// H2: harness protection. Compares a pull request's head with its base and fails when the harness was weakened:
//   - a test case was deleted (matched by file and name) or skipped;
//   - an assertion (an `expect(` line) in a surviving case was removed or changed;
//   - a mutation was removed from scripts/mutations.json, or the floor in scripts/mutation-floor.json was lowered;
//   - the mutation score is below the floor (runs scripts/mutate.mjs; skipped with --no-mutate).
//   node scripts/guard-harness.mjs --base origin/main [--no-mutate] [--dir <repo>]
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

const json = (s, path) => {
  const t = s.read(path)
  return t === null ? null : JSON.parse(t)
}

export function checkHarness({ dir = here, base = 'origin/main', mutate = true } = {}) {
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

  // The mutation list and its floor.
  const headMutations = new Set((json(h, 'scripts/mutations.json')?.mutations ?? []).map((m) => m.id))
  for (const m of json(b, 'scripts/mutations.json')?.mutations ?? []) if (!headMutations.has(m.id)) problems.push(`removed mutation: ${m.id}`)
  const bf = json(b, 'scripts/mutation-floor.json')
  const hf = json(h, 'scripts/mutation-floor.json')
  if (bf && (!hf || hf.minScore < bf.minScore)) problems.push(`lowered mutation floor from ${bf.minScore} to ${hf?.minScore}`)

  // The mutation score.
  let score = null
  if (mutate) {
    const r = spawnSync(process.execPath, [join(dir, 'scripts', 'mutate.mjs'), '--json'], { cwd: dir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    const report = JSON.parse(r.stdout.slice(r.stdout.indexOf('{')))
    score = report.score
    const floor = hf?.minScore ?? 1
    for (const m of report.results.filter((x) => !x.caught)) problems.push(`mutation survived: ${m.id}${m.error ? ` (${m.error})` : ''}`)
    if (score < floor) problems.push(`mutation score ${score.toFixed(3)} is below the floor ${floor}`)
  }
  return { problems, score }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const arg = (name) => {
    const i = process.argv.indexOf(name)
    return i > 0 ? process.argv[i + 1] : undefined
  }
  const { problems, score } = checkHarness({ dir: arg('--dir') ?? here, base: arg('--base') ?? 'origin/main', mutate: !process.argv.includes('--no-mutate') })
  for (const p of problems) console.error(`guard-harness: ${p}`)
  if (score !== null) console.log(`mutation score ${score.toFixed(3)}`)
  console.log(problems.length ? `guard-harness: ${problems.length} problem(s)` : 'guard-harness: the harness is intact')
  process.exit(problems.length ? 1 : 0)
}
