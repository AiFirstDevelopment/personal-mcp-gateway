// R9: the approval page on localhost. A held call is approved or denied only with an assertion from the user's enrolled
// passkey (user verification required), on a challenge bound to the call's id and argument hash. Enrollment is trust on
// first use: `personal-mcp-gateway enroll` opens it with a one-time token, and it closes once a passkey exists; a
// further passkey needs an assertion from an enrolled one.
import type { Gateway } from '../gateway.js'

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
    throw new Error('not built')
  }

  save(list: StoredCredential[]): void {
    throw new Error('not built')
  }
}

export class ApprovalServer {
  constructor(private readonly credentials: CredentialStore, private gateway?: Gateway) {}

  attach(gateway: Gateway): void {
    throw new Error('not built')
  }

  get origin(): string {
    throw new Error('not built')
  }

  /** Listens on the given port, or on any free port if it is taken (a passkey is bound to `localhost`, not a port). */
  async start(port: number): Promise<string> {
    throw new Error('not built')
  }

  async stop(): Promise<void> {
    throw new Error('not built')
  }

  /** Opens first enrollment and returns its one-time address; refuses once a passkey exists. */
  openEnrollment(): string {
    throw new Error('not built')
  }
}
