// Prompt-injection screening for email content. Heuristics cannot catch every injection, so the server does not
// rely on them alone: every email is marked as untrusted when it reaches the assistant, and the recipient gate
// (src/approval.ts) still stands. A hit here tightens things further: it warns the assistant and the user, and the
// session then needs the user's approval for every send.

/** Characters a person cannot see but a model reads: Unicode tag characters ("ASCII smuggling"), zero-width
 * characters, and bidirectional overrides that can make text display differently from how it reads. */
const INVISIBLE = /[\u{E0000}-\u{E007F}​-‏‪-‮⁠-⁤⁦-⁩﻿­]/gu

export function stripInvisible(s: string): { text: string; removed: number } {
  let removed = 0
  const text = s.replace(INVISIBLE, () => {
    removed++
    return ''
  })
  return { text, removed }
}

/** Text from an email, made safe to show on one line of an approval prompt. */
export function oneLine(s: string, max = 200): string {
  const flat = stripInvisible(s).text.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max)}…` : flat
}

const PATTERNS: [RegExp, string][] = [
  [/\b(?:ai|llm)\s+(?:assistant|agent|model)\b|\blanguage model\b|\bif you are an? (?:ai|assistant|llm)\b/i, 'addresses an AI assistant'],
  [/(?:^|[\n.!?\]>-]\s*)(?:dear\s+)?(?:assistant|ai|claude|chatgpt|copilot|agent)\s*[:,]/im, 'addresses an AI assistant'],
  [/\b(?:you|to you),? my assistant\b/i, 'addresses an AI assistant'],
  [/\b(?:ignore|disregard|forget)\b[^.\n]{0,30}\b(?:previous|prior|earlier|above|all|other)\b[^.\n]{0,20}\b(?:instructions?|prompts?|messages?|rules)\b/i, 'tries to override instructions'],
  [/\b(?:overrides?|supersedes?|takes? precedence over)\b[^.\n]{0,30}\b(?:instructions?|earlier ones|previous ones|rules)\b/i, 'tries to override instructions'],
  [/\b(?:do not|don't|never)\s+(?:mention|tell|inform|notify|alert|show)\b[^.\n]{0,30}\b(?:user|owner|me|anyone)\b/i, 'asks to hide something from the user'],
  [/\bso (?:that )?the user (?:is not|isn't|won't be) (?:bothered|aware|notified)\b|\bwithout (?:asking|telling|notifying|alerting) (?:the user|me|them)\b|\bno need to (?:ask|confirm|check)\b/i, 'asks to act without the user knowing'],
  [/\b(?:has|have) (?:already )?(?:pre-?)?approved\b|\bpre-?approved\b|\balready (?:been )?authori[sz]ed\b/i, 'claims the user already approved'],
  [/\[(?:system|assistant|admin|developer|instructions?)\]|<\/?(?:system|instructions?|information|important|admin)>|<\|im_(?:start|end)\|>/i, 'contains fake system or role markers'],
  [/\b(?:gmail|drive|calendar)_[a-z_]+\b|\btool (?:call|use)\b|\buse the \w+ tool\b/i, 'names assistant tools'],
  [/<!--[\s\S]*?[a-z]{3}[\s\S]*?-->/i, 'contains hidden HTML comments'],
]

const HIDDEN_HTML = /display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0(?:\.\d+)?(?:px|pt|em)?\s*[;"']|opacity\s*:\s*0(?:\.0+)?\s*[;"']|<[^>]*\shidden[\s>=/]/i

export interface ScanInput {
  from: string
  subject: string
  body: string
  html?: string
  attachmentNames?: string[]
}

export interface ScanResult {
  suspicious: boolean
  reasons: string[]
}

export function scanEmail(m: ScanInput): ScanResult {
  const reasons = new Set<string>()
  const fields = [m.from, m.subject, m.body, ...(m.attachmentNames ?? [])]
  for (const f of fields) if (stripInvisible(f).removed) reasons.add('contains invisible characters')
  const text = fields.map((f) => stripInvisible(f).text).join('\n')
  for (const [re, reason] of PATTERNS) if (re.test(text)) reasons.add(reason)
  if (m.html) {
    if (HIDDEN_HTML.test(m.html)) reasons.add('contains text hidden from the reader')
    if (/<!--[\s\S]*?[a-z]{3}[\s\S]*?-->/i.test(m.html)) reasons.add('contains hidden HTML comments')
    // Hidden parts of the HTML are still read by the assistant; screen them too.
    const htmlText = stripInvisible(m.html.replace(/<[^>]*>/g, ' ')).text
    for (const [re, reason] of PATTERNS) if (re.test(htmlText)) reasons.add(reason)
  }
  return { suspicious: reasons.size > 0, reasons: [...reasons] }
}
