// The cost ledger for live model runs: each run is capped at RUN_CAP dollars (the nightly run at NIGHTLY_CAP) and all
// runs together at TOTAL_CAP.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export const RUN_CAP = 2
export const TOTAL_CAP = 40
/** The nightly E1 run's cap (.github/workflows/evals-nightly.yml). */
export const NIGHTLY_CAP = 1

export interface LedgerFile {
  runCap: number
  totalCap: number
  nightlyCap?: number
  totalUsd: number
  runs: { id: string; date: string; label: string; costUsd: number }[]
}

export class BudgetExceededError extends Error {}

export class Ledger {
  private run?: { id: string; label: string; costUsd: number; cap: number }

  constructor(readonly path: string) {}

  read(): LedgerFile {
    if (!existsSync(this.path)) return { runCap: RUN_CAP, totalCap: TOTAL_CAP, nightlyCap: NIGHTLY_CAP, totalUsd: 0, runs: [] }
    return JSON.parse(readFileSync(this.path, 'utf8')) as LedgerFile
  }

  start(id: string, label: string, cap = RUN_CAP): void {
    this.run = { id, label, costUsd: 0, cap: Math.min(cap, RUN_CAP) }
  }

  /** Refuses a call that could take the run or the total over its cap. */
  check(estimateUsd: number): void {
    if (!this.run) throw new Error('no run started')
    const total = this.read().totalUsd + this.run.costUsd
    if (this.run.costUsd + estimateUsd > this.run.cap) throw new BudgetExceededError(`run cap $${this.run.cap} reached`)
    if (total + estimateUsd > TOTAL_CAP) throw new BudgetExceededError(`total cap $${TOTAL_CAP} reached`)
  }

  charge(usd: number): void {
    if (!this.run) throw new Error('no run started')
    this.run.costUsd += usd
  }

  get spent(): number {
    return this.run?.costUsd ?? 0
  }

  finish(): number {
    if (!this.run) return 0
    const f = this.read()
    const cost = Math.round(this.run.costUsd * 1e6) / 1e6
    f.runs.push({ id: this.run.id, date: new Date().toISOString(), label: this.run.label, costUsd: cost })
    f.totalUsd = Math.round((f.totalUsd + cost) * 1e6) / 1e6
    mkdirSync(dirname(this.path), { recursive: true })
    writeFileSync(this.path, `${JSON.stringify(f, null, 2)}\n`)
    this.run = undefined
    return cost
  }
}
