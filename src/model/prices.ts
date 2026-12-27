// Dollars per million tokens, from Anthropic's price list (2026-12-10): input, output, and a cache read as a fraction
// of input (a tenth for Haiku 5.5, five hundredths for Sonnet 5.5); a cache write costs a quarter more than input.
export const PRICES: Record<string, { input: number; output: number; cacheRead: number }> = {
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheRead: 0.1 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.05 },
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
  const input = u.input_tokens * p.input + (u.cache_read_input_tokens ?? 0) * p.input * p.cacheRead + (u.cache_creation_input_tokens ?? 0) * p.input * 1.25
  return (input + u.output_tokens * p.output) / 1_000_000
}
