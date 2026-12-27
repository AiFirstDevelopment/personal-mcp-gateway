# Personal MCP gateway: the spec

The gateway is an MCP server that sits between one user's MCP clients (Claude Code, Claude Desktop, any client that
speaks MCP over stdio or local HTTP) and that user's Gmail, Google Calendar and Google Drive. The gateway holds the
only Google credentials. For every tool call, the gateway decides whether to forward the call, block it, or hold it
until the user approves it, and the gateway writes each decision to the user's audit log.

## What the gateway protects

- The user's mail, files and calendar from being sent, shared or deleted by an action the user did not intend.
- Secrets in the user's data (card numbers, Social Security numbers, account numbers) from reaching the client.

## Who the gateway protects against

- **An injected email or file.** An attacker writes text into an email or a shared file that tells the model to act.
- **A careless model.** The model sends, forwards or deletes more than the user asked.
- **A buggy client.** A client calls a tool with arguments the user never saw.
- **A coding agent approving itself.** An agent on the same machine tries to approve its own held call.

## Non-goals

- The gateway is not a mail client, a firewall or an enterprise gateway. It serves one user on one machine.
- A local process that can rewrite the gateway's config file or credential file is outside the threat model.
- Calendar event text is not screened; only mail and Drive results are untrusted.
- Windows is not supported.

## The rules

- **R3** A send (`gmail_send`) with at least one recipient in `to`, `cc` or `bcc` who is not a contact (an address
  listed in the config's `contacts`) is held for approval.
