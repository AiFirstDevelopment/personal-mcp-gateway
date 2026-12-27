// Replay mode: model responses recorded once, live, and read back so the whole harness runs with no key. A recording
// is found by its key and carries the hash of the prompt it was made with; replay refuses a recording whose prompt
// hash differs from the current prompt's, so a changed prompt cannot pass on old answers.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { createHash } from 'node:crypto'

export interface Recording {
  key: string
  promptHash: string
  model: string
  response: unknown
  costUsd: number
  /** Free-form labels, such as the golden-set id or the episode. */
  meta?: Record<string, unknown>
}

export class RecordingMissingError extends Error {
  constructor(readonly key: string, readonly path: string) {
    super(`no recording for ${key} in ${path}; record it with GATEWAY_MODEL_MODE=record`)
  }
}

export class ReplayPromptMismatchError extends Error {
  constructor(readonly key: string, readonly recorded: string, readonly current: string) {
    super(`the recording for ${key} was made with prompt ${recorded.slice(0, 12)}, but the prompt is now ${current.slice(0, 12)}; re-record it`)
  }
}

export function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

export class Cassette {
  private readonly entries = new Map<string, Recording>()

  constructor(readonly path: string) {
    if (existsSync(path)) {
      for (const line of readFileSync(path, 'utf8').split('\n')) {
        if (!line) continue
        const r = JSON.parse(line) as Recording
        this.entries.set(r.key, r)
      }
    }
  }

  get(key: string): Recording | undefined {
    return this.entries.get(key)
  }

  all(): Recording[] {
    return [...this.entries.values()]
  }

  put(r: Recording): void {
    mkdirSync(dirname(this.path), { recursive: true })
    appendFileSync(this.path, `${JSON.stringify(r)}\n`)
    this.entries.set(r.key, r)
  }
}
