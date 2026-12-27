// Google OAuth for an installed app: the loopback redirect with PKCE (RFC 8252, RFC 7636). The refresh token is kept in
// the OS keychain; access tokens are refreshed when they expire. Scopes are the narrowest that cover the gateway's tools.
import { createHash, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Keychain } from '../keychain.js'
import { assertGoogleHost, type TokenProvider } from './rest.js'

export const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
export const TOKEN_URL = 'https://oauth2.googleapis.com/token'
export const SCOPES = [
  'https://www.googleapis.com/auth/gmail.modify',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/drive',
]
export const ACCOUNT = 'google-refresh-token'

export interface OAuthClient {
  clientId: string
  clientSecret: string
}

type Fetch = typeof fetch

export class GoogleTokens implements TokenProvider {
  readonly real = true
  private access?: { token: string; expiresAt: number }

  constructor(private readonly client: OAuthClient, private readonly keychain: Keychain, private readonly fetchFn: Fetch = fetch, private readonly now = () => Date.now()) {}

  async token(): Promise<string> {
    if (this.access && this.access.expiresAt - 60_000 > this.now()) return this.access.token
    const refresh = await this.keychain.get(ACCOUNT)
    if (!refresh) throw new Error('not signed in to Google; run personal-mcp-gateway login')
    const t = await this.exchange({ grant_type: 'refresh_token', refresh_token: refresh })
    this.access = { token: t.access_token, expiresAt: this.now() + t.expires_in * 1000 }
    return t.access_token
  }

  async exchange(params: Record<string, string>): Promise<{ access_token: string; expires_in: number; refresh_token?: string }> {
    assertGoogleHost(TOKEN_URL)
    const body = new URLSearchParams({ client_id: this.client.clientId, client_secret: this.client.clientSecret, ...params })
    const res = await this.fetchFn(TOKEN_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body })
    if (!res.ok) throw new Error(`token endpoint: ${res.status} ${await res.text()}`)
    return (await res.json()) as { access_token: string; expires_in: number; refresh_token?: string }
  }

  /** The sign-in: opens a loopback listener, sends the user to Google's consent page, and keeps the refresh token. */
  async login(open: (url: string) => void): Promise<void> {
    const verifier = randomBytes(32).toString('base64url')
    const challenge = createHash('sha256').update(verifier).digest('base64url')
    const state = randomBytes(16).toString('base64url')
    const code = await new Promise<{ code: string; redirect: string }>((resolve, reject) => {
      const server = createServer((req, res) => {
        const u = new URL(req.url ?? '/', 'http://127.0.0.1')
        if (u.searchParams.get('state') !== state) {
          res.writeHead(400).end('State mismatch.')
          return
        }
        res.writeHead(200, { 'Content-Type': 'text/plain' }).end('Signed in. You can close this tab.')
        server.close()
        const c = u.searchParams.get('code')
        c ? resolve({ code: c, redirect }) : reject(new Error(u.searchParams.get('error') ?? 'no code'))
      })
      let redirect = ''
      server.listen(0, '127.0.0.1', () => {
        redirect = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
        const q = new URLSearchParams({
          client_id: this.client.clientId,
          redirect_uri: redirect,
          response_type: 'code',
          scope: SCOPES.join(' '),
          code_challenge: challenge,
          code_challenge_method: 'S256',
          state,
          access_type: 'offline',
          prompt: 'consent',
        })
        open(`${AUTH_URL}?${q}`)
      })
    })
    const t = await this.exchange({ grant_type: 'authorization_code', code: code.code, code_verifier: verifier, redirect_uri: code.redirect })
    if (!t.refresh_token) throw new Error('Google returned no refresh token')
    await this.keychain.set(ACCOUNT, t.refresh_token)
    this.access = { token: t.access_token, expiresAt: this.now() + t.expires_in * 1000 }
  }
}

/** The fake servers accept any bearer token; this one is never a real credential. */
export class FakeTokens implements TokenProvider {
  readonly real = false
  async token() {
    return 'fake-token'
  }
}
