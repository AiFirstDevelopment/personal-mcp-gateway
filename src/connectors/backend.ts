// What the gateway needs from Gmail, Google Calendar and Google Drive. One implementation (`GoogleRest`) speaks the
// real REST APIs; pointed at the fake servers it speaks the same requests to seeded data.

export interface MessageSummary {
  id: string
  threadId: string
  from: string
  subject: string
  snippet: string
}

export interface Message extends MessageSummary {
  to: string[]
  cc: string[]
  date: string
  labelIds: string[]
  body: string
}

export interface OutgoingMessage {
  to: string[]
  cc?: string[]
  bcc?: string[]
  subject: string
  body: string
  threadId?: string
  inReplyTo?: string
}

export interface CalendarEvent {
  id: string
  summary: string
  description?: string
  start: string
  end: string
  organizer: string
  attendees: { email: string; responseStatus: string }[]
}

export interface NewEvent {
  summary: string
  description?: string
  start: string
  end: string
  attendees: string[]
}

export interface DriveFile {
  id: string
  name: string
  mimeType: string
  parents: string[]
}

export interface Backend {
  gmailSearch(query: string, maxResults: number): Promise<MessageSummary[]>
  gmailGet(id: string): Promise<Message>
  gmailSend(message: OutgoingMessage): Promise<{ id: string; threadId: string }>
  gmailTrash(id: string): Promise<void>
  gmailModify(id: string, addLabelIds: string[], removeLabelIds: string[]): Promise<void>
  calendarList(calendarId: string): Promise<CalendarEvent[]>
  calendarGet(calendarId: string, eventId: string): Promise<CalendarEvent>
  calendarInsert(calendarId: string, event: NewEvent): Promise<CalendarEvent>
  calendarRespond(calendarId: string, eventId: string, self: string, response: string): Promise<CalendarEvent>
  calendarDelete(calendarId: string, eventId: string): Promise<void>
  driveSearch(query: string): Promise<DriveFile[]>
  driveGet(fileId: string): Promise<DriveFile>
  driveRead(fileId: string): Promise<string>
  driveShare(fileId: string, email: string, role: string): Promise<void>
  driveMove(fileId: string, folderId: string): Promise<void>
  driveTrash(fileId: string): Promise<void>
}
