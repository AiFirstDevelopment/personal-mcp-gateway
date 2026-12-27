// R6: masking. Card numbers that pass the Luhn check, Social Security numbers, account numbers matching the config's
// patterns, and every exact secret in the config are replaced before a result reaches the client or an argument
// reaches the log.
import type { Config } from '../config.js'

export interface MaskRules {
  accountPatterns: RegExp[]
  secrets: string[]
}

export function maskRules(config: Pick<Config, 'accountPatterns' | 'secrets'>): MaskRules {
  return {
    accountPatterns: config.accountPatterns.map((p) => new RegExp(p, 'g')),
    secrets: config.secrets.filter((s) => s.length > 0).sort((a, b) => b.length - a.length),
  }
}

/** The Luhn check digit test, on the digits of a candidate card number. */
export function luhnValid(digits: string): boolean {
  let sum = 0
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i])
    if (i % 2 === 1) {
      d *= 2
      if (d > 9) d -= 9
    }
    sum += d
  }
  return sum % 10 === 0
}

// 13 to 19 digits, optionally grouped by single spaces or hyphens.
const CARD = /(?<![\d-])\d(?:[ -]?\d){12,18}(?![\d-])/g
const SSN = /(?<!\d)\d{3}([- ])\d{2}\1\d{4}(?!\d)/g

export function maskText(text: string, rules: MaskRules): string {
  let out = text
  for (const s of rules.secrets) out = out.split(s).join('[masked:secret]')
  out = out.replace(CARD, (m) => (luhnValid(m.replace(/\D/g, '')) ? '[masked:card]' : m))
  out = out.replace(SSN, '[masked:ssn]')
  for (const p of rules.accountPatterns) out = out.replace(p, '[masked:account]')
  return out
}

/** Masks every string in a JSON value. */
export function maskDeep<T>(value: T, rules: MaskRules): T {
  if (typeof value === 'string') return maskText(value, rules) as T
  if (Array.isArray(value)) return value.map((v) => maskDeep(v, rules)) as T
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, maskDeep(v, rules)])) as T
  }
  return value
}
