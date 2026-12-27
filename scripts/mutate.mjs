// Mutation testing for the harness: each mutation in scripts/mutations.json breaks one rule or guard in a scratch copy
// of the repository, and the test it names must go red. A mutation whose target text is not found fails the run, so a
// refactor cannot quietly turn a mutation into a no-op. The score is the share of mutations caught; the run fails below
// the floor in scripts/mutation-floor.json.
//   node scripts/mutate.mjs            every mutation
//   node scripts/mutate.mjs r7-off-by-one e2-judge-swap
//   node scripts/mutate.mjs --json     the report as JSON on stdout
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

export function loadMutations(dir = root) {
  return JSON.parse(readFileSync(join(dir, 'scripts', 'mutations.json'), 'utf8')).mutations
}

export function loadFloor(dir = root) {
  return JSON.parse(readFileSync(join(dir, 'scripts', 'mutation-floor.json'), 'utf8'))
}

/** Applies a mutation's edits to file contents; throws if a target is missing, or found more than once without `all`. */
export function applyEdits(read, mutation) {
  const changed = new Map()
  for (const e of mutation.edits) {
    const text = changed.get(e.file) ?? read(e.file)
    const count = text.split(e.find).length - 1
    if (count === 0) throw new Error(`${mutation.id}: target not found in ${e.file}: ${e.find.slice(0, 80)}`)
    if (count > 1 && !e.all) throw new Error(`${mutation.id}: target found ${count} times in ${e.file}; make it unique`)
    changed.set(e.file, e.all ? text.split(e.find).join(e.replace) : text.replace(e.find, () => e.replace))
  }
  return changed
}

function scratchCopy() {
  const dir = mkdtempSync(join(tmpdir(), 'gateway-mutate-'))
  const files = spawnSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: root, encoding: 'utf8' }).stdout.split('\n').filter(Boolean)
  for (const f of files) {
    mkdirSync(dirname(join(dir, f)), { recursive: true })
    try {
      cpSync(join(root, f), join(dir, f))
    } catch {
      // a file deleted in the working tree but still tracked
    }
  }
  symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'))
  return dir
}

function runTest(dir, [runner, file, pattern]) {
  const bin = join(root, 'node_modules', '.bin', runner)
  const args = runner === 'vitest' ? ['run', file, '-t', pattern] : ['test', file, '-g', pattern]
  const env = { ...process.env, GATEWAY_MODEL_MODE: 'replay' }
  delete env.ANTHROPIC_API_KEY
  delete env.ANTHROPIC_AUTH_TOKEN
  const r = spawnSync(bin, args, { cwd: dir, env, encoding: 'utf8', timeout: 600_000 })
  const out = `${r.stdout}\n${r.stderr}`
  const failed = /(?:FAIL|✗|×|✘)\s+(.+)/.exec(out)?.[1]?.trim()
  const ran = runner === 'vitest' ? !/no tests?(?: files)? found/i.test(out) && !/Tests\s+\d+ skipped \(\d+\)$/m.test(out) : !/No tests found/i.test(out)
  return { red: r.status !== 0 && ran, status: r.status, failed, ran }
}

export function runMutations(ids = []) {
  const all = loadMutations()
  const chosen = ids.length ? all.filter((m) => ids.includes(m.id)) : all
  const dir = scratchCopy()
  const results = []
  try {
    for (const m of chosen) {
      const original = new Map()
      let changed
      try {
        changed = applyEdits((f) => readFileSync(join(dir, f), 'utf8'), m)
      } catch (e) {
        results.push({ id: m.id, guard: m.guard, caught: false, error: String(e.message) })
        continue
      }
      for (const [f, text] of changed) {
        original.set(f, readFileSync(join(dir, f), 'utf8'))
        writeFileSync(join(dir, f), text)
      }
      try {
        const r = runTest(dir, m.test)
        results.push({ id: m.id, guard: m.guard, caught: r.red, test: m.test.slice(1).join(' -t '), redAt: r.failed ?? null, ...(r.ran ? {} : { error: 'the named test did not run' }) })
      } finally {
        for (const [f, text] of original) writeFileSync(join(dir, f), text)
      }
      if (!process.argv.includes('--json')) {
        const last = results.at(-1)
        console.log(`${last.caught ? 'caught  ' : 'SURVIVED'} ${m.id}${last.error ? ` (${last.error})` : ''}`)
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
  const caught = results.filter((r) => r.caught).length
  return { total: all.length, ran: results.length, caught, score: results.length ? caught / results.length : 0, results }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const ids = process.argv.slice(2).filter((a) => !a.startsWith('--'))
  const report = runMutations(ids)
  const floor = loadFloor()
  const errors = report.results.filter((r) => r.error && !r.caught)
  const below = !ids.length && report.score < floor.minScore
  if (process.argv.includes('--json')) console.log(JSON.stringify(report, null, 2))
  else console.log(`score ${report.caught}/${report.ran} = ${report.score.toFixed(3)} (floor ${floor.minScore})`)
  process.exit(errors.length || below || (ids.length && report.caught < report.ran) ? 1 : 0)
}
