// R6: masking. Card numbers that pass the Luhn check, Social Security numbers, account numbers matching the config's
// patterns, and every exact secret in the config are replaced before a result reaches the client or an argument
// reaches the log.
import type { Config } from '../config.js'

export interface MaskRules {
  accountPatterns: RegExp[]
  secrets: string[]
}

export function maskRules(config: Pick<Config, 'accountPatterns' | 'secrets'>): MaskRules {
  throw new Error('not built')
}

/** The Luhn check digit test, on the digits of a candidate card number. */
export function luhnValid(digits: string): boolean {
  throw new Error('not built')
}

export function maskText(text: string, rules: MaskRules): string {
  throw new Error('not built')
}

/** Masks every string in a JSON value. */
export function maskDeep<T>(value: T, rules: MaskRules): T {
  throw new Error('not built')
}
