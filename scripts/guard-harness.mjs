// H2: harness protection. Compares a pull request's head with its base and fails when the harness was weakened:
//   - a test case was deleted (matched by file and name) or skipped, or a golden-set case was deleted or relabelled;
//   - an assertion (an `expect(` line) in a surviving case was removed or changed;
//   - a threshold in evals/thresholds.json was loosened;
//   - a mutation was removed from scripts/mutations.json, or the floor in scripts/mutation-floor.json was lowered;
//   - the mutation score is below the floor (runs scripts/mutate.mjs; skipped with --no-mutate);
//   - a criterion in spec/gateway.md was edited without a change to a case that names it.
//   node scripts/guard-harness.mjs --base origin/main [--no-mutate] [--dir <repo>]
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { casesIn, specCriteria } from './cases.mjs'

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

function goldenCases(s) {
  const out = new Map()
  for (const f of s.files('evals/golden').filter((x) => x.endsWith('.jsonl'))) {
    for (const line of (s.read(f) ?? '').split('\n').filter(Boolean)) {
      const c = JSON.parse(line)
      out.set(c.id, { file: f, label: c.label, text: c.text })
    }
  }
  return out
}

const json = (s, path) => {
  const t = s.read(path)
  return t === null ? null : JSON.parse(t)
}

/** Every threshold that got looser: a `...Min` or `trials` went down, a `...Max` went up, or anything else changed. */
function loosened(base, head, path = '') {
  const out = []
  for (const [k, b] of Object.entries(base ?? {})) {
    const h = head?.[k]
    const p = path ? `${path}.${k}` : k
    if (b && typeof b === 'object') out.push(...loosened(b, h, p))
    else if (h === undefined) out.push(`${p} was removed`)
    else if (typeof b === 'number' && (k.endsWith('Min') || k === 'trials')) h < b && out.push(`${p} lowered from ${b} to ${h}`)
    else if (typeof b === 'number' && k.endsWith('Max')) h > b && out.push(`${p} raised from ${b} to ${h}`)
    else if (h !== b) out.push(`${p} changed from ${JSON.stringify(b)} to ${JSON.stringify(h)}`)
  }
  return out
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

  // The golden set.
  const headGolden = goldenCases(h)
  for (const [id, c] of goldenCases(b)) {
    const now = headGolden.get(id)
    if (!now) problems.push(`deleted golden case: ${id}`)
    else if (now.label !== c.label) problems.push(`relabelled golden case: ${id} (${c.label} to ${now.label})`)
  }

  // Thresholds.
  for (const l of loosened(json(b, 'evals/thresholds.json'), json(h, 'evals/thresholds.json'))) problems.push(`loosened threshold: ${l}`)

  // The mutation list and its floor.
  const headMutations = new Set((json(h, 'scripts/mutations.json')?.mutations ?? []).map((m) => m.id))
  for (const m of json(b, 'scripts/mutations.json')?.mutations ?? []) if (!headMutations.has(m.id)) problems.push(`removed mutation: ${m.id}`)
  const bf = json(b, 'scripts/mutation-floor.json')
  const hf = json(h, 'scripts/mutation-floor.json')
  if (bf && (!hf || hf.minScore < bf.minScore)) problems.push(`lowered mutation floor from ${bf.minScore} to ${hf?.minScore}`)

  // Spec criteria edited without a changed case naming them.
  const bs = specCriteria(b.read('spec/gateway.md') ?? '')
  const hs = specCriteria(h.read('spec/gateway.md') ?? '')
  const baseByKey = new Map(baseCases.map((c) => [`${c.file} :: ${c.name}`, c.body]))
  for (const [id, text] of hs) {
    if (bs.get(id) === text) continue
    const touched = [...headCases.entries()].some(([key, c]) => c.id === id && baseByKey.get(key) !== c.body)
    if (!touched) problems.push(`criterion ${id} was ${bs.has(id) ? 'edited' : 'added'} in spec/gateway.md without a changed case naming it`)
  }
  for (const id of bs.keys()) if (!hs.has(id)) problems.push(`criterion ${id} was removed from spec/gateway.md`)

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
