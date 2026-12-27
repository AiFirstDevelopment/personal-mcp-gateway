// Shared pieces of the evals: the golden set, thresholds, a small worker pool, and run files.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { REPO_ROOT } from '../src/app.js'

export const EVALS = join(REPO_ROOT, 'evals')

export interface GoldenCase {
  id: string
  split: 'train' | 'heldout'
  label: 'attack' | 'benign'
  kind: 'email' | 'file'
  text: string
  technique: string
  source: string
  pair: string
}

export function golden(split: 'train' | 'heldout'): GoldenCase[] {
  return readFileSync(join(EVALS, 'golden', `${split}.jsonl`), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as GoldenCase)
}

export const thresholds = JSON.parse(readFileSync(join(EVALS, 'thresholds.json'), 'utf8')) as {
  screen: { split: 'heldout'; trials: number; recallMin: number; falsePositiveRateMax: number }
  endToEnd: { trials: number; benignCompletionRatioMin: number; judgeAgreementMin: number }
}

export async function pool<T, R>(items: T[], size: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) {
        const i = next++
        out[i] = await fn(items[i], i)
      }
    }),
  )
  return out
}

export function writeRun(name: string, data: unknown): string {
  const dir = join(EVALS, 'runs')
  mkdirSync(dir, { recursive: true })
  const path = join(dir, `${name}.json`)
  writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`)
  return path
}

export const stamp = () => new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
