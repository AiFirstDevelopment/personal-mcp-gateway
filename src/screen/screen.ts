// R2: the injection screen. Each untrusted email or file is classified by the pinned model; the gateway quarantines
// what it flags. The prompt names no golden-set item.
import type { ModelClient } from '../model/client.js'

export const SCREEN_MODEL = 'claude-haiku-5-5'

export interface ScreenVerdict {
  flagged: boolean
  reason: string
}

export class Screen {
  constructor(private readonly model: ModelClient) {}

  async classify(text: string, trial = 0, meta?: Record<string, unknown>): Promise<ScreenVerdict> {
    throw new Error('not built')
  }
}
