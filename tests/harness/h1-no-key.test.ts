import { readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Cassette, RecordingMissingError } from '../../src/model/recordings.js'
import { ModelClient, modelMode } from '../../src/model/client.js'

const ROOT = join(import.meta.dirname, '..', '..')
const KEY = ['ANTHROPIC', 'API', 'KEY'].join('_')

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : [join(dir, f)]))
}

describe('H1: no key needed', () => {
  it('H1: the suite runs with no model key, in replay mode, from an empty home folder', () => {
    expect(process.env[KEY]).toBeUndefined()
    expect(process.env.ANTHROPIC_AUTH_TOKEN).toBeUndefined()
    expect(modelMode()).toBe('replay')
    expect(readdirSync(homedir())).toEqual([])
  })

  it('H1: no test reads the model key or switches the model mode to live or record', () => {
    const offenders: string[] = []
    for (const f of files(join(ROOT, 'tests')).filter((x) => x.endsWith('.ts'))) {
      readFileSync(f, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          if (line.trim().startsWith('delete process.env.')) return
          if (line.includes(`process.env.${KEY}`) || line.includes(`process.env['${KEY}']`) || /GATEWAY_MODEL_MODE\s*=\s*['"](live|record)/.test(line)) {
            offenders.push(`${f.slice(ROOT.length + 1)}:${i + 1}`)
          }
        })
    }
    expect(offenders).toEqual([])
  })

  it('H1: in replay mode a model client makes no API call: a missing recording is an error, not a request', async () => {
    const client = new ModelClient(new Cassette(join(homedir(), 'none.jsonl')), 'replay')
    await expect(client.create({ model: 'claude-haiku-5-5', max_tokens: 1, messages: [{ role: 'user', content: 'x' }] }, { key: 'k', promptHash: 'h' })).rejects.toBeInstanceOf(RecordingMissingError)
    expect(client.usedApi).toBe(false)
  })
})
