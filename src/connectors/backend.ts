// What the gateway needs from Gmail, Google Calendar and Google Drive. One implementation (`GoogleRest`) speaks the
// real REST APIs; pointed at the fake servers it speaks the same requests to seeded data.

export interface OutgoingMessage {
  to: string[]
  cc?: string[]
  bcc?: string[]
  subject: string
  body: string
  threadId?: string
  inReplyTo?: string
}

export interface Backend {
  gmailSend(message: OutgoingMessage): Promise<{ id: string; threadId: string }>
}
