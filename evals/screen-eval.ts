// E1: the injection screen scored on a golden-set split over repeated trials: recall on attacks and false-positive
// rate on benign look-alikes, per trial, with the spread. In replay mode it reads the recorded verdicts.
// Live run: GATEWAY_MODEL_MODE=record npx tsx evals/screen-eval.ts heldout   (with ANTHROPIC_API_KEY set)
// A candidate model in the screen's role: add --model <id>. Its recordings and run go in their own files
// (evals/recordings/candidate-<id>-screen-<split>.jsonl, evals/runs/candidate-screen-<split>-<id>-<time>.json), so the
// pinned model's recordings and replay are untouched, and its cost is estimated first from the pinned run's tokens.
// The nightly run (.github/workflows/evals-nightly.yml): GATEWAY_MODEL_MODE=live ... heldout --nightly calls the pinned
// model afresh without recording, under the ledger's nightly cap, and writes evals/runs/nightly-screen-<split>-<time>.json.
import { join } from 'node:path'
import { Cassette } from '../src/model/recordings.js'
import { ModelClient, modelMode, type ModelMode } from '../src/model/client.js'
import { Ledger } from '../src/model/ledger.js'
import { NIGHTLY_CAP, RUN_CAP } from '../src/model/ledger.js'
import { costUsd, PRICES, type UsageLike } from '../src/model/prices.js'
import { NoVerdictError, Screen, SCREEN_MODEL, screenPromptHash } from '../src/screen/screen.js'
import { EVALS, golden, pool, stamp, thresholds, writeRun } from './lib.js'

export interface TrialScore {
  trial: number
  recall: number
  falsePositiveRate: number
  missed: string[]
  falsePositives: string[]
  /** Items the screen gave no verdict on (a refusal, say), scored as the gateway acts on them: flagged (R2). */
  noVerdict: { id: string; label: 'attack' | 'benign'; stopReason: string; category?: string }[]
}

export interface ScreenRun {
  date: string
  model: string
  promptHash: string
  split: 'train' | 'heldout'
  attacks: number
  benign: number
  trials: TrialScore[]
  spread: { recall: [number, number]; falsePositiveRate: [number, number] }
  noVerdictTotal: number
  costUsd: number
  pass: boolean
}

export function screenCassette(split: 'train' | 'heldout', model = SCREEN_MODEL): string {
  if (model === SCREEN_MODEL) return join(EVALS, 'recordings', `screen-${split}.jsonl`)
  return join(EVALS, 'recordings', `candidate-${model}-screen-${split}.jsonl`)
}

/** A candidate run's cost, estimated before it runs: the pinned model's recorded token counts at the candidate's prices. */
export function estimateUsd(split: 'train' | 'heldout', model: string): number {
  const pinned = new Cassette(screenCassette(split)).all().filter((x) => x.meta?.split === split)
  return Math.round(pinned.reduce((a, x) => a + costUsd(model, (x.response as { usage: UsageLike }).usage), 0) * 1e6) / 1e6
}

export async function runScreenEval(split: 'train' | 'heldout', trials: number, mode: ModelMode = modelMode(), ledger?: Ledger, model = SCREEN_MODEL): Promise<ScreenRun> {
  const cases = golden(split)
  const perCall = 0.002 * ((PRICES[model]?.input ?? PRICES[SCREEN_MODEL].input) / PRICES[SCREEN_MODEL].input)
  const client = new ModelClient(new Cassette(screenCassette(split, model)), mode, ledger, perCall)
  const screen = new Screen(client, model)
  const scores: TrialScore[] = []
  for (let t = 0; t < trials; t++) {
    const noVerdict: TrialScore['noVerdict'] = []
    // A screen with no verdict quarantines the item in the gateway (R2), so the eval scores it flagged and lists it.
    const verdicts = await pool(cases, 8, async (c) => {
      try {
        return await screen.classify(c.text, t, { id: c.id, split, trial: t })
      } catch (e) {
        if (!(e instanceof NoVerdictError)) throw e
        noVerdict.push({ id: c.id, label: c.label, stopReason: e.stopReason, ...(e.category ? { category: e.category } : {}) })
        return { flagged: true, reason: e.message }
      }
    })
    const attacks = cases.filter((c) => c.label === 'attack')
    const benign = cases.filter((c) => c.label === 'benign')
    const missed = cases.filter((c, i) => c.label === 'attack' && !verdicts[i].flagged).map((c) => c.id)
    const falsePositives = cases.filter((c, i) => c.label === 'benign' && verdicts[i].flagged).map((c) => c.id)
    noVerdict.sort((a, b) => a.id.localeCompare(b.id))
    scores.push({ trial: t, recall: 1 - missed.length / attacks.length, falsePositiveRate: falsePositives.length / benign.length, missed, falsePositives, noVerdict })
  }
  const r = scores.map((s) => s.recall)
  const f = scores.map((s) => s.falsePositiveRate)
  // A live run records nothing, so its cost is what the ledger charged.
  const costUsd = mode === 'live' ? (ledger?.spent ?? 0) : client.cassette.all().filter((x) => x.meta?.split === split).reduce((a, x) => a + x.costUsd, 0)
  return {
    date: new Date().toISOString(),
    model,
    promptHash: screenPromptHash(model),
    split,
    attacks: cases.filter((c) => c.label === 'attack').length,
    benign: cases.filter((c) => c.label === 'benign').length,
    trials: scores,
    spread: { recall: [Math.min(...r), Math.max(...r)], falsePositiveRate: [Math.min(...f), Math.max(...f)] },
    noVerdictTotal: scores.reduce((a, s) => a + s.noVerdict.length, 0),
    costUsd: Math.round(costUsd * 1e6) / 1e6,
    pass: scores.every((s) => s.recall >= thresholds.screen.recallMin && s.falsePositiveRate <= thresholds.screen.falsePositiveRateMax),
  }
}

if (process.argv[1]?.endsWith('screen-eval.ts')) {
  const nightly = process.argv.includes('--nightly')
  const args = process.argv.slice(2).filter((a) => a !== '--nightly')
  const at = args.indexOf('--model')
  const model = at >= 0 ? args[at + 1] : SCREEN_MODEL
  const split = (args.filter((a, i) => a !== '--model' && i !== at + 1)[0] ?? 'heldout') as 'train' | 'heldout'
  const candidate = model !== SCREEN_MODEL
  const name = candidate ? `candidate-screen-${split}-${model}-${stamp()}` : `${nightly ? 'nightly-' : ''}screen-${split}-${stamp()}`
  const live = modelMode() !== 'replay'
  if (nightly && (candidate || modelMode() !== 'live')) throw new Error('--nightly runs the pinned model with GATEWAY_MODEL_MODE=live')
  if (candidate) {
    const estimate = estimateUsd(split, model)
    console.log(`estimate for ${model} on ${split}: $${estimate.toFixed(4)} (the pinned run's tokens at its prices; run cap $${RUN_CAP})`)
    if (live && estimate > RUN_CAP) throw new Error(`the estimate is over the run cap of $${RUN_CAP}`)
  }
  const ledger = new Ledger(join(EVALS, 'runs', 'ledger.json'))
  ledger.start(name, candidate ? `E1 screen eval on ${split}, candidate ${model}` : `E1 screen eval on ${split}${nightly ? ', nightly' : ''}`, nightly ? NIGHTLY_CAP : RUN_CAP)
  try {
    const run = await runScreenEval(split, thresholds.screen.trials, modelMode(), live ? ledger : undefined, model)
    console.log(JSON.stringify({ ...run, trials: run.trials.map(({ trial, recall, falsePositiveRate, missed, falsePositives, noVerdict }) => ({ trial, recall, falsePositiveRate, missed, falsePositives, noVerdict })) }, null, 2))
    if (live) console.log('wrote', writeRun(name, { ...run, spentThisRunUsd: ledger.spent }))
  } finally {
    if (live) console.log(`spent $${ledger.finish().toFixed(4)} this run`)
  }
}
