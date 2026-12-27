// The Google refresh token lives in the OS keychain: macOS `security`, Linux `secret-tool`. The secret is passed on
// stdin, never in argv, and every command runs with execFile, not a shell.
import { execFile } from 'node:child_process'

export interface Keychain {
  get(account: string): Promise<string | undefined>
  set(account: string, secret: string): Promise<void>
}

export const SERVICE = 'personal-mcp-gateway'

type Exec = (cmd: string, args: string[], stdin?: string) => Promise<string>

const run: Exec = (cmd, args, stdin) =>
  new Promise((resolve, reject) => {
    const child = execFile(cmd, args, (err, stdout) => (err ? reject(err) : resolve(stdout)))
    if (stdin !== undefined) child.stdin?.end(stdin)
  })

/** Quotes one argument for `security -i`, which reads a command line from stdin. */
function securityQuote(s: string): string {
  return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

export class MacKeychain implements Keychain {
  constructor(private readonly exec: Exec = run) {}
  async get(account: string) {
    try {
      return (await this.exec('security', ['find-generic-password', '-s', SERVICE, '-a', account, '-w'])).trim()
    } catch {
      return undefined
    }
  }
  async set(account: string, secret: string) {
    const line = ['add-generic-password', '-U', '-s', SERVICE, '-a', account, '-w', secret].map(securityQuote).join(' ')
    await this.exec('security', ['-i'], `${line}\n`)
  }
}

export class LinuxKeychain implements Keychain {
  constructor(private readonly exec: Exec = run) {}
  async get(account: string) {
    try {
      return (await this.exec('secret-tool', ['lookup', 'service', SERVICE, 'account', account])).trim() || undefined
    } catch {
      return undefined
    }
  }
  async set(account: string, secret: string) {
    await this.exec('secret-tool', ['store', `--label=${SERVICE}`, 'service', SERVICE, 'account', account], secret)
  }
}

export class MemoryKeychain implements Keychain {
  private readonly items = new Map<string, string>()
  async get(account: string) {
    return this.items.get(account)
  }
  async set(account: string, secret: string) {
    this.items.set(account, secret)
  }
}

export function osKeychain(): Keychain {
  if (process.platform === 'darwin') return new MacKeychain()
  if (process.platform === 'linux') return new LinuxKeychain()
  throw new Error('Windows is not supported')
}
