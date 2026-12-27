// R9: the approval page on localhost. A held call is approved or denied only with an assertion from the user's enrolled
// passkey (user verification required), on a challenge bound to the call's id and argument hash. Enrollment is trust on
// first use: `personal-mcp-gateway enroll` opens it with a one-time token, and it closes once a passkey exists; a
// further passkey needs an assertion from an enrolled one.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server'
import type { Gateway } from '../gateway.js'
import { approvalPage, enrollPage } from './page.js'

const RP_ID = 'localhost'

export interface StoredCredential {
  id: string
  publicKey: string
  counter: number
  transports?: string[]
}

/** The enrolled passkeys, in a file only the user can read (mode 0600). */
export class CredentialStore {
  constructor(readonly path: string) {}

  all(): StoredCredential[] {
    return existsSync(this.path) ? (JSON.parse(readFileSync(this.path, 'utf8')) as StoredCredential[]) : []
  }

  save(list: StoredCredential[]): void {
    mkdirSync(dirname(this.path), { recursive: true })
    writeFileSync(this.path, JSON.stringify(list, null, 2), { mode: 0o600 })
    chmodSync(this.path, 0o600)
  }
}

const b64u = (b: Uint8Array) => Buffer.from(b).toString('base64url')

async function readJson(req: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const c of req) {
    size += (c as Buffer).length
    if (size > 64 * 1024) throw new Error('body too large')
    chunks.push(c as Buffer)
  }
  const text = Buffer.concat(chunks).toString('utf8')
  return text ? JSON.parse(text) : {}
}

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(body))
}

export class ApprovalServer {
  private http?: Server
  private port = 0
  private enrollToken?: string
  private enrollChallenge?: string
  private addChallenge?: string
  private readonly browserBundle: string

  constructor(private readonly credentials: CredentialStore, private gateway?: Gateway) {
    const require = createRequire(import.meta.url)
    const main = require.resolve('@simplewebauthn/browser')
    const marker = '/@simplewebauthn/browser/'
    const root = main.slice(0, main.lastIndexOf(marker) + marker.length)
    this.browserBundle = readFileSync(join(root, 'dist', 'bundle', 'index.umd.min.js'), 'utf8')
  }

  attach(gateway: Gateway): void {
    this.gateway = gateway
  }

  get origin(): string {
    return `http://localhost:${this.port}`
  }

  /** Listens on the given port, or on any free port if it is taken (a passkey is bound to `localhost`, not a port). */
  async start(port: number): Promise<string> {
    this.http = createServer((req, res) => {
      this.handle(req, res).catch((e) => json(res, 500, { error: String(e) }))
    })
    await new Promise<void>((resolve, reject) => {
      const onError = (e: NodeJS.ErrnoException) => {
        if (e.code === 'EADDRINUSE' && port !== 0) {
          this.http!.listen(0, '127.0.0.1', resolve)
        } else reject(e)
      }
      this.http!.once('error', onError)
      this.http!.listen(port, '127.0.0.1', () => {
        this.http!.off('error', onError)
        resolve()
      })
    })
    this.port = (this.http.address() as AddressInfo).port
    return this.origin
  }

  async stop(): Promise<void> {
    if (!this.http) return
    this.http.closeAllConnections()
    await new Promise<void>((resolve) => this.http!.close(() => resolve()))
  }

  /** Opens first enrollment and returns its one-time address; refuses once a passkey exists. */
  openEnrollment(): string {
    if (this.credentials.all().length) throw new Error('a passkey is already enrolled; add another from the approval page')
    this.enrollToken = randomBytes(24).toString('base64url')
    return `${this.origin}/enroll?token=${this.enrollToken}`
  }

  private tokenValid(token: unknown): boolean {
    if (!this.enrollToken || typeof token !== 'string') return false
    const a = Buffer.from(token)
    const b = Buffer.from(this.enrollToken)
    return a.length === b.length && timingSafeEqual(a, b)
  }

  /** DNS rebinding and cross-site protection: only this page's own origin, on localhost, may call the API. */
  private allowed(req: IncomingMessage): boolean {
    const host = req.headers.host ?? ''
    if (host !== `localhost:${this.port}`) return false
    const origin = req.headers.origin
    if (req.method !== 'GET' && origin !== this.origin) return false
    return true
  }

  private async verifyAssertion(response: AuthenticationResponseJSON | undefined, expectedChallenge: string | undefined): Promise<boolean> {
    if (!response || !expectedChallenge) return false
    const list = this.credentials.all()
    const cred = list.find((c) => c.id === response.id)
    if (!cred) return false
    try {
      const v = await verifyAuthenticationResponse({
        response,
        expectedChallenge,
        expectedOrigin: this.origin,
        expectedRPID: RP_ID,
        credential: { id: cred.id, publicKey: Buffer.from(cred.publicKey, 'base64url'), counter: cred.counter, transports: cred.transports },
        requireUserVerification: true,
      })
      if (!v.verified || !v.authenticationInfo.userVerified) return false
      cred.counter = v.authenticationInfo.newCounter
      this.credentials.save(list)
      return true
    } catch {
      return false
    }
  }

  private async assertionOptions(challenge: Uint8Array) {
    return generateAuthenticationOptions({
      rpID: RP_ID,
      challenge: new Uint8Array(challenge),
      userVerification: 'required',
      allowCredentials: this.credentials.all().map((c) => ({ id: c.id, transports: c.transports })),
    })
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!this.allowed(req)) return json(res, 403, { error: 'forbidden origin or host' })
    const url = new URL(req.url ?? '/', this.origin)
    const path = url.pathname
    const method = req.method ?? 'GET'

    if (method === 'GET' && path === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'unsafe-inline'" })
      return void res.end(approvalPage())
    }
    if (method === 'GET' && path === '/enroll') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'unsafe-inline'" })
      return void res.end(enrollPage())
    }
    if (method === 'GET' && path === '/webauthn.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript' })
      return void res.end(this.browserBundle)
    }
    if (method === 'GET' && (path === '/approval.js' || path === '/enroll.js')) {
      res.writeHead(200, { 'Content-Type': 'text/javascript' })
      const { approvalScript, enrollScript } = await import('./page.js')
      return void res.end(path === '/approval.js' ? approvalScript() : enrollScript())
    }
    if (method === 'GET' && path === '/api/pending') {
      this.gateway?.expire()
      const pending = (this.gateway?.deps.approvals.pending() ?? []).map((c) => ({
        id: c.id,
        tool: c.tool,
        args: this.gateway!.maskArgs(c.args),
        rule: c.rule,
        reason: c.reason,
        expiresAt: new Date(c.expiresAt).toISOString(),
      }))
      return json(res, 200, { pending, enrolled: this.credentials.all().length > 0 })
    }

    const body = method === 'POST' ? await readJson(req) : {}

    // First enrollment: one-time token, only while no passkey exists.
    if (method === 'POST' && path === '/api/enroll/options') {
      const existing = this.credentials.all()
      if (existing.length) {
        // A further passkey needs an assertion from an enrolled one.
        if (!(await this.verifyAssertion(body.assertion, this.addChallenge))) return json(res, 403, { error: 'an enrolled passkey must approve adding another' })
        this.addChallenge = undefined
      } else if (!this.tokenValid(body.token)) {
        return json(res, 403, { error: 'enrollment is closed; run personal-mcp-gateway enroll' })
      }
      const options = await generateRegistrationOptions({
        rpName: 'Personal MCP gateway',
        rpID: RP_ID,
        userName: 'gateway-user',
        attestationType: 'none',
        authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
        excludeCredentials: existing.map((c) => ({ id: c.id, transports: c.transports })),
      })
      this.enrollChallenge = options.challenge
      return json(res, 200, options)
    }
    if (method === 'POST' && path === '/api/enroll/add-challenge') {
      const challenge = randomBytes(32)
      this.addChallenge = b64u(challenge)
      return json(res, 200, await this.assertionOptions(challenge))
    }
    if (method === 'POST' && path === '/api/enroll/verify') {
      if (!this.enrollChallenge) return json(res, 403, { error: 'no enrollment in progress' })
      const expectedChallenge = this.enrollChallenge
      this.enrollChallenge = undefined
      try {
        const v = await verifyRegistrationResponse({
          response: body.response as RegistrationResponseJSON,
          expectedChallenge,
          expectedOrigin: this.origin,
          expectedRPID: RP_ID,
          requireUserVerification: true,
        })
        if (!v.verified) return json(res, 403, { error: 'registration not verified' })
        const c = v.registrationInfo.credential
        this.credentials.save([...this.credentials.all(), { id: c.id, publicKey: b64u(c.publicKey), counter: c.counter, transports: c.transports }])
        this.enrollToken = undefined
        return json(res, 200, { enrolled: true })
      } catch (e) {
        return json(res, 403, { error: String(e) })
      }
    }

    // Deciding a held call.
    const m = /^\/api\/approvals\/([0-9a-f]+)\/(options|approve|deny)$/.exec(path)
    if (method === 'POST' && m && this.gateway) {
      const [, id, action] = m
      this.gateway.expire()
      const call = this.gateway.deps.approvals.get(id)
      if (!call || call.status !== 'pending') return json(res, 404, { error: `no pending call ${id}` })
      if (action === 'options') {
        // The challenge commits to this call: its id, its argument hash and a fresh nonce.
        const challenge = createHash('sha256').update(`${call.id}\n${call.argsHash}\n`).update(randomBytes(32)).digest()
        call.challenge = b64u(challenge)
        return json(res, 200, await this.assertionOptions(challenge))
      }
      const expected = call.challenge
      call.challenge = undefined
      if (!(await this.verifyAssertion(body.response as AuthenticationResponseJSON | undefined, expected))) {
        return json(res, 403, { error: 'a passkey assertion is required to decide a held call' })
      }
      const decided = action === 'approve' ? await this.gateway.approve(id) : this.gateway.deny(id)
      return json(res, 200, { id: decided.id, status: decided.status })
    }
    return json(res, 404, { error: 'not found' })
  }
}
