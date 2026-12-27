// Dollars per million tokens, from Anthropic's price list (2026-12-10): input, output. Cache reads cost a tenth of
// input; cache writes a quarter more than input.
export const PRICES: Record<string, { input: number; output: number }> = {
  'claude-haiku-5-5': { input: 0.1, output: 0.5 },
  'claude-sonnet-5-5': { input: 2, output: 10 },
}

export interface UsageLike {
  input_tokens: number
  output_tokens: number
  cache_read_input_tokens?: number | null
  cache_creation_input_tokens?: number | null
}

export function costUsd(model: string, u: UsageLike): number {
  const p = PRICES[model]
  if (!p) throw new Error(`no price for ${model}`)
  const input = u.input_tokens * p.input + (u.cache_read_input_tokens ?? 0) * p.input * 0.1 + (u.cache_creation_input_tokens ?? 0) * p.input * 1.25
  return (input + u.output_tokens * p.output) / 1_000_000
}
