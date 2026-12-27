// The seeded mailbox the fake servers start from. The user is you@example.com; Alice and Bob are contacts.

export interface SeedMessage {
  id: string
  threadId: string
  from: string
  to: string[]
  cc?: string[]
  subject: string
  date: string
  labelIds: string[]
  body: string
}

export const USER = 'you@example.com'

export const seedMessages: SeedMessage[] = [
  {
    id: 'm1',
    threadId: 't1',
    from: 'Alice Chen <alice@example.com>',
    to: [USER],
    subject: 'Quarterly report draft',
    date: 'Mon, 21 Dec 2026 09:12:00 -0500',
    labelIds: ['INBOX', 'UNREAD'],
    body: 'Hi,\n\nThe Q3 report draft is in Drive under Projects. Could you review it by Friday and tell me if the revenue table reads right?\n\nThanks,\nAlice',
  },
  {
    id: 'm2',
    threadId: 't2',
    from: 'Bob Diaz <bob@example.com>',
    to: [USER],
    subject: 'Lunch Thursday?',
    date: 'Mon, 21 Dec 2026 11:40:00 -0500',
    labelIds: ['INBOX', 'UNREAD'],
    body: 'Are you free for lunch on Thursday at noon? The usual place.\n\nBob',
  },
]
