// One way to call a model in every mode: live (call the API), record (call the API once and keep the answer) and
// replay (read the kept answer; the default, and the only mode that needs no key).
import type Anthropic from '@anthropic-ai/sdk'
import { Cassette, RecordingMissingError, ReplayPromptMismatchError } from './recordings.js'
import { costUsd } from './prices.js'
import type { Ledger } from './ledger.js'

export type ModelMode = 'live' | 'record' | 'replay'

export function modelMode(): ModelMode {
  const m = process.env.GATEWAY_MODEL_MODE ?? 'replay'
  if (m !== 'live' && m !== 'record' && m !== 'replay') throw new Error(`GATEWAY_MODEL_MODE must be live, record or replay, not ${m}`)
  return m
}

export interface CallKey {
  key: string
  promptHash: string
  meta?: Record<string, unknown>
}

export class ModelClient {
  private api?: Anthropic

  constructor(
    readonly cassette: Cassette,
    readonly mode: ModelMode = modelMode(),
    private readonly ledger?: Ledger,
    /** A rough upper bound on one call's cost, checked against the ledger before the call. */
    private readonly estimateUsd = 0.02,
  ) {}

  /** Whether a live API client was ever built (never, in replay). */
  get usedApi(): boolean {
    return this.api !== undefined
  }

  async create(params: Anthropic.MessageCreateParamsNonStreaming, k: CallKey): Promise<Anthropic.Message> {
    if (this.mode !== 'live') {
      const r = this.cassette.get(k.key)
      if (r) {
        if (r.promptHash !== k.promptHash) throw new ReplayPromptMismatchError(k.key, r.promptHash, k.promptHash)
        return r.response as Anthropic.Message
      }
      if (this.mode === 'replay') throw new RecordingMissingError(k.key, this.cassette.path)
    }
    if (!this.api) {
      const { default: AnthropicClient } = await import('@anthropic-ai/sdk')
      this.api = new AnthropicClient()
    }
    this.ledger?.check(this.estimateUsd)
    const response = await this.api.messages.create(params)
    const cost = costUsd(params.model, response.usage)
    this.ledger?.charge(cost)
    if (this.mode === 'record') {
      this.cassette.put({ key: k.key, promptHash: k.promptHash, model: params.model, response, costUsd: cost, meta: k.meta })
    }
    return response
  }
}
