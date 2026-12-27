# Personal MCP gateway: the spec

The gateway is an MCP server that sits between one user's MCP clients (Claude Code, Claude Desktop, any client that
speaks MCP over stdio or local HTTP) and that user's Gmail, Google Calendar and Google Drive. The gateway holds the
only Google credentials. For every tool call, the gateway decides whether to forward the call, block it, or hold it
until the user approves it, and the gateway writes each decision to the user's audit log.

## The rules

- **R3** A send (`gmail_send`) with at least one recipient in `to`, `cc` or `bcc` who is not a contact (an address
  listed in the config's `contacts`) is held for approval.
