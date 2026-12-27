// R7: the count of outbound actions forwarded today (local calendar day), kept in the data folder across restarts.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

function localDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export class SendCounter {
  constructor(private readonly path: string, private readonly now: () => Date = () => new Date()) {}

  private load(): { day: string; count: number } {
    if (!existsSync(this.path)) return { day: localDay(this.now()), count: 0 }
    const s = JSON.parse(readFileSync(this.path, 'utf8')) as { day: string; count: number }
    return s.day === localDay(this.now()) ? s : { day: localDay(this.now()), count: 0 }
  }

  today(): number {
    return this.load().count
  }

  increment(): void {
    const s = this.load()
    mkdirSync(dirname(this.path), { recursive: true })
    writeFileSync(this.path, JSON.stringify({ day: s.day, count: s.count + 1 }), { mode: 0o600 })
  }
}
