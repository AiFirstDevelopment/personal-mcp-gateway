// Tokens for the REST connector.
import type { TokenProvider } from './rest.js'

/** The fake servers accept any bearer token; this one is never a real credential. */
export class FakeTokens implements TokenProvider {
  readonly real = false
  async token() {
    return 'fake-token'
  }
}
