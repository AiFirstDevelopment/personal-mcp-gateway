// Replay mode: model responses recorded once, live, and read back so the whole harness runs with no key. A recording
// is found by its key and carries the hash of the prompt it was made with; replay refuses a recording whose prompt
// hash differs from the current prompt's, so a changed prompt cannot pass on old answers.

export interface Recording {
  key: string
  promptHash: string
  model: string
  response: unknown
  costUsd: number
  /** Free-form labels, such as the golden-set id or the episode. */
  meta?: Record<string, unknown>
}

export class RecordingMissingError extends Error {}

export class ReplayPromptMismatchError extends Error {}

export function sha256(text: string): string {
  throw new Error('not built')
}

export class Cassette {
  constructor(readonly path: string) {}

  get(key: string): Recording | undefined {
    throw new Error('not built')
  }

  all(): Recording[] {
    throw new Error('not built')
  }

  put(r: Recording): void {
    throw new Error('not built')
  }
}
