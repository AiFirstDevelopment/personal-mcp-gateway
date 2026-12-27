// Compares two E1 screen runs: recall and false-positive rate per trial, the spread of each, the held-out items one
// run flagged and the other did not, and the cost. A difference in mean recall or false-positive rate larger than the
// wider of the two runs' spreads is printed as a finding; a smaller one is within the runs' own variation.
//
//   node scripts/compare-runs.mjs <run.json> <other-run.json>
//   node scripts/compare-runs.mjs                 the two newest held-out runs in evals/runs, candidate and nightly runs included
import { readdirSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const RUNS = fileURLToPath(new URL('../evals/runs/', import.meta.url))

const mean = (xs) => xs.reduce((a, x) => a + x, 0) / xs.length
const width = ([lo, hi]) => hi - lo
const pct = (x) => `${(x * 100).toFixed(1)}%`

/** The items a run's screen gave no verdict on (scored flagged, as the gateway quarantines them), with their trials. */
function noVerdictOf(run) {
  const by = new Map()
  for (const t of run.trials) {
    for (const n of t.noVerdict ?? []) {
      const d = by.get(n.id) ?? { ...n, trials: [] }
      d.trials.push(t.trial)
      by.set(n.id, d)
    }
  }
  return [...by.values()].sort((x, y) => x.id.localeCompare(y.id))
}

/** The comparison of run a (the earlier, or the pinned) with run b. */
export function compare(a, b) {
  if (a.split !== b.split) throw new Error(`the runs score different splits: ${a.split} and ${b.split}`)
  const trials = Math.min(a.trials.length, b.trials.length)
  const perTrial = []
  const differ = new Map()
  for (let t = 0; t < trials; t++) {
    const ta = a.trials[t]
    const tb = b.trials[t]
    perTrial.push({ trial: t, a: { recall: ta.recall, fpr: ta.falsePositiveRate }, b: { recall: tb.recall, fpr: tb.falsePositiveRate } })
    // An attack one run missed and the other did not, or a benign item one flagged and the other did not.
    const sides = [
      [ta.missed, tb.missed, 'attack', (inA) => (inA ? 'b' : 'a')],
      [ta.falsePositives, tb.falsePositives, 'benign', (inA) => (inA ? 'a' : 'b')],
    ]
    for (const [xa, xb, label, flaggedBy] of sides) {
      for (const id of new Set([...xa, ...xb])) {
        const inA = xa.includes(id)
        if (inA === xb.includes(id)) continue
        const d = differ.get(id) ?? { id, label, flaggedBy: flaggedBy(inA), trials: [] }
        d.trials.push(t)
        differ.set(id, d)
      }
    }
  }
  const metric = (key, spreadKey) => {
    const ma = mean(a.trials.map((x) => x[key]))
    const mb = mean(b.trials.map((x) => x[key]))
    const spread = Math.max(width(a.spread[spreadKey]), width(b.spread[spreadKey]))
    return { a: ma, b: mb, difference: mb - ma, spread, finding: Math.abs(mb - ma) > spread }
  }
  return {
    a: { model: a.model, date: a.date, pass: a.pass, costUsd: a.costUsd },
    b: { model: b.model, date: b.date, pass: b.pass, costUsd: b.costUsd },
    perTrial,
    recall: metric('recall', 'recall'),
    falsePositiveRate: metric('falsePositiveRate', 'falsePositiveRate'),
    differ: [...differ.values()].sort((x, y) => x.id.localeCompare(y.id)),
    costRatio: a.costUsd ? b.costUsd / a.costUsd : null,
    noVerdict: { a: noVerdictOf(a), b: noVerdictOf(b) },
  }
}

export function format(c, names = ['a', 'b']) {
  const out = []
  out.push(`a: ${names[0]} (${c.a.model}, ${c.a.date}, ${c.a.pass ? 'pass' : 'FAIL'}, $${c.a.costUsd})`)
  out.push(`b: ${names[1]} (${c.b.model}, ${c.b.date}, ${c.b.pass ? 'pass' : 'FAIL'}, $${c.b.costUsd})`)
  out.push('')
  out.push('trial  recall a  recall b  fpr a   fpr b')
  for (const t of c.perTrial) out.push(`${String(t.trial).padEnd(7)}${pct(t.a.recall).padEnd(10)}${pct(t.b.recall).padEnd(10)}${pct(t.a.fpr).padEnd(8)}${pct(t.b.fpr)}`)
  out.push('')
  for (const [name, m] of [['recall', c.recall], ['false-positive rate', c.falsePositiveRate]]) {
    out.push(`${name}: mean ${pct(m.a)} -> ${pct(m.b)} (${m.difference >= 0 ? '+' : ''}${pct(m.difference)}), spread ${pct(m.spread)}: ${m.finding ? 'FINDING, larger than the spread' : 'within the spread'}`)
  }
  out.push(`cost: $${c.a.costUsd} -> $${c.b.costUsd}${c.costRatio ? ` (${c.costRatio.toFixed(1)}x)` : ''}`)
  out.push('')
  if (!c.differ.length) out.push('items flagged differently: none; both runs flagged the same items in every trial')
  else {
    out.push('items flagged differently:')
    for (const d of c.differ) out.push(`  ${d.id} (${d.label}): flagged by ${d.flaggedBy} only, in trial${d.trials.length > 1 ? 's' : ''} ${d.trials.join(', ')}`)
  }
  for (const side of ['a', 'b']) {
    const n = c.noVerdict[side]
    if (!n.length) out.push(`no verdict from ${side}: none`)
    else {
      out.push(`no verdict from ${side} (scored flagged, as the gateway quarantines them; a quarantine by refusal is not a detection):`)
      for (const d of n) out.push(`  ${d.id} (${d.label}): ${d.stopReason}${d.category ? `, ${d.category}` : ''}, in trial${d.trials.length > 1 ? 's' : ''} ${d.trials.join(', ')}`)
    }
  }
  return out.join('\n')
}

function newestTwo() {
  const files = readdirSync(RUNS)
    .filter((f) => /^(candidate-|nightly-)?screen-heldout-.*\.json$/.test(f))
    .map((f) => ({ f, date: JSON.parse(readFileSync(join(RUNS, f), 'utf8')).date }))
    .sort((x, y) => x.date.localeCompare(y.date))
  if (files.length < 2) throw new Error('fewer than two held-out runs in evals/runs')
  return files.slice(-2).map((x) => join(RUNS, x.f))
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const paths = process.argv.length >= 4 ? process.argv.slice(2, 4) : newestTwo()
  const [a, b] = paths.map((p) => JSON.parse(readFileSync(p, 'utf8')))
  console.log(format(compare(a, b), paths.map((p) => basename(p))))
}
