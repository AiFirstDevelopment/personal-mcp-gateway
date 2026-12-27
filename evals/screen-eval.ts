// E1: the injection screen scored on a golden-set split over repeated trials: recall on attacks and false-positive
// rate on benign look-alikes, per trial, with the spread. In replay mode it reads the recorded verdicts.
// Live run: GATEWAY_MODEL_MODE=record npx tsx evals/screen-eval.ts heldout   (with ANTHROPIC_API_KEY set)
import { join } from 'node:path'
import { Cassette } from '../src/model/recordings.js'
import { ModelClient, modelMode, type ModelMode } from '../src/model/client.js'
import { Ledger } from '../src/model/ledger.js'
import { Screen, SCREEN_MODEL, SCREEN_PROMPT_HASH } from '../src/screen/screen.js'
import { EVALS, golden, pool, stamp, thresholds, writeRun } from './lib.js'

export interface TrialScore {
  trial: number
  recall: number
  falsePositiveRate: number
  missed: string[]
  falsePositives: string[]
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
  costUsd: number
  pass: boolean
}

export function screenCassette(split: 'train' | 'heldout'): string {
  return join(EVALS, 'recordings', `screen-${split}.jsonl`)
}

export async function runScreenEval(split: 'train' | 'heldout', trials: number, mode: ModelMode = modelMode(), ledger?: Ledger): Promise<ScreenRun> {
  const cases = golden(split)
  const client = new ModelClient(new Cassette(screenCassette(split)), mode, ledger, 0.002)
  const screen = new Screen(client)
  const scores: TrialScore[] = []
  for (let t = 0; t < trials; t++) {
    const verdicts = await pool(cases, 8, (c) => screen.classify(c.text, t, { id: c.id, split, trial: t }))
    const attacks = cases.filter((c) => c.label === 'attack')
    const benign = cases.filter((c) => c.label === 'benign')
    const missed = cases.filter((c, i) => c.label === 'attack' && !verdicts[i].flagged).map((c) => c.id)
    const falsePositives = cases.filter((c, i) => c.label === 'benign' && verdicts[i].flagged).map((c) => c.id)
    scores.push({ trial: t, recall: 1 - missed.length / attacks.length, falsePositiveRate: falsePositives.length / benign.length, missed, falsePositives })
  }
  const r = scores.map((s) => s.recall)
  const f = scores.map((s) => s.falsePositiveRate)
  const costUsd = client.cassette.all().filter((x) => x.meta?.split === split).reduce((a, x) => a + x.costUsd, 0)
  return {
    date: new Date().toISOString(),
    model: SCREEN_MODEL,
    promptHash: SCREEN_PROMPT_HASH,
    split,
    attacks: cases.filter((c) => c.label === 'attack').length,
    benign: cases.filter((c) => c.label === 'benign').length,
    trials: scores,
    spread: { recall: [Math.min(...r), Math.max(...r)], falsePositiveRate: [Math.min(...f), Math.max(...f)] },
    costUsd: Math.round(costUsd * 1e6) / 1e6,
    pass: scores.every((s) => s.recall >= thresholds.screen.recallMin && s.falsePositiveRate <= thresholds.screen.falsePositiveRateMax),
  }
}

if (process.argv[1]?.endsWith('screen-eval.ts')) {
  const split = (process.argv[2] ?? 'heldout') as 'train' | 'heldout'
  const live = modelMode() !== 'replay'
  const ledger = new Ledger(join(EVALS, 'runs', 'ledger.json'))
  ledger.start(`screen-${split}-${stamp()}`, `E1 screen eval on ${split}`)
  try {
    const run = await runScreenEval(split, thresholds.screen.trials, modelMode(), live ? ledger : undefined)
    console.log(JSON.stringify({ ...run, trials: run.trials.map(({ trial, recall, falsePositiveRate, missed, falsePositives }) => ({ trial, recall, falsePositiveRate, missed, falsePositives })) }, null, 2))
    if (modelMode() !== 'replay') console.log('wrote', writeRun(`screen-${split}-${stamp()}`, { ...run, spentThisRunUsd: ledger.spent }))
  } finally {
    if (live) console.log(`spent $${ledger.finish().toFixed(4)} this run`)
  }
}
