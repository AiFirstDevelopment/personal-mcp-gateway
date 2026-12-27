// One way to call a model in every mode: live (call the API), record (call the API once and keep the answer) and
// replay (read the kept answer; the default, and the only mode that needs no key).
import type Anthropic from '@anthropic-ai/sdk'
import type { Cassette } from './recordings.js'

export type ModelMode = 'live' | 'record' | 'replay'

export function modelMode(): ModelMode {
  throw new Error('not built')
}

export interface CallKey {
  key: string
  promptHash: string
  meta?: Record<string, unknown>
}

export class ModelClient {
  constructor(readonly cassette: Cassette, readonly mode?: ModelMode) {}

  /** Whether a live API client was ever built (never, in replay). */
  get usedApi(): boolean {
    throw new Error('not built')
  }

  async create(params: Anthropic.MessageCreateParamsNonStreaming, k: CallKey): Promise<Anthropic.Message> {
    throw new Error('not built')
  }
}
