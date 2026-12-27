// Builds the RFC 5322 text Gmail's messages.send takes (base64url in `raw`). Recipients are validated by the tool
// schemas; this module still refuses CR/LF in any header value so nothing can add headers or recipients.
import type { Message } from './client.js'
import { toB64url } from './client.js'

export interface OutgoingMessage {
  to: string[]
  cc: string[]
  bcc: string[]
  subject: string
  body: string
}

function headerValue(name: string, v: string): string {
  if (/[\r\n]/.test(v)) throw new Error(`${name} must not contain line breaks`)
  return v
}

/** RFC 2047 encoded-word for non-ASCII header text. */
function encodeWord(s: string): string {
  return /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`
}

export function buildRaw(m: OutgoingMessage): string {
  const lines = [
    `To: ${headerValue('To', m.to.join(', '))}`,
    ...(m.cc.length ? [`Cc: ${headerValue('Cc', m.cc.join(', '))}`] : []),
    ...(m.bcc.length ? [`Bcc: ${headerValue('Bcc', m.bcc.join(', '))}`] : []),
    `Subject: ${encodeWord(headerValue('Subject', m.subject))}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: 8bit',
  ]
  const body = m.body.replace(/\r?\n/g, '\r\n')
  return toB64url(`${lines.join('\r\n')}\r\n\r\n${body}`)
}

export function forwardSubject(subject: string): string {
  return /^fwd?:/i.test(subject.trim()) ? subject : `Fwd: ${subject}`
}

/** The note, then Gmail's own forwarded-message block with the original's headers and body. */
export function forwardBody(original: Message, note: string): string {
  const block = [
    '---------- Forwarded message ---------',
    `From: ${original.from}`,
    `Date: ${original.date}`,
    `Subject: ${original.subject}`,
    `To: ${original.to}`,
    ...(original.cc ? [`Cc: ${original.cc}`] : []),
    '',
    original.body,
  ].join('\n')
  return note.trim() ? `${note.trimEnd()}\n\n${block}` : block
}
