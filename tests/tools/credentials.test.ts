// R11 around the sign-in: the token exchange goes only to Google, and the keychain gets the secret on stdin.
import { describe, expect, it } from 'vitest'
import { GoogleTokens, TOKEN_URL } from '../../src/connectors/google/oauth.js'
import { LinuxKeychain, MacKeychain, MemoryKeychain } from '../../src/connectors/keychain.js'

describe('R11: credentials', () => {
  it('R11: an access token is refreshed at Google token endpoint with the stored refresh token', async () => {
    const keychain = new MemoryKeychain()
    await keychain.set('google-refresh-token', 'refresh-1')
    const calls: { url: string; body: string }[] = []
    const fetchFn = (async (url: string, init: RequestInit) => {
      calls.push({ url, body: String(init.body) })
      return new Response(JSON.stringify({ access_token: 'access-1', expires_in: 3600 }), { status: 200 })
    }) as unknown as typeof fetch
    const tokens = new GoogleTokens({ clientId: 'id', clientSecret: 'secret' }, keychain, fetchFn)
    expect(await tokens.token()).toBe('access-1')
    expect(await tokens.token()).toBe('access-1')
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe(TOKEN_URL)
    expect(new URL(calls[0].url).hostname.endsWith('.googleapis.com')).toBe(true)
    expect(calls[0].body).toContain('refresh_token=refresh-1')
  })

  it('R11: the keychain receives the secret on stdin, never in argv', async () => {
    const seen: { cmd: string; args: string[]; stdin?: string }[] = []
    const exec = async (cmd: string, args: string[], stdin?: string) => {
      seen.push({ cmd, args, stdin })
      return ''
    }
    await new MacKeychain(exec).set('acct', 's3cret "x"')
    await new LinuxKeychain(exec).set('acct', 's3cret')
    for (const s of seen) expect(s.args.join(' ')).not.toContain('s3cret')
    expect(seen[0].stdin).toContain('s3cret \\"x\\"')
    expect(seen[1].stdin).toBe('s3cret')
  })
})
