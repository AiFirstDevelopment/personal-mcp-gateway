// R7: the count of outbound actions forwarded today (local calendar day), kept in the data folder across restarts.

export class SendCounter {
  constructor(private readonly path: string, private readonly now: () => Date = () => new Date()) {}

  today(): number {
    throw new Error('not built')
  }

  increment(): void {
    throw new Error('not built')
  }
}
