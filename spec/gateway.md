# Personal MCP gateway: the spec

The gateway is an MCP server that sits between one user's MCP clients (Claude Code, Claude Desktop, any client that
speaks MCP over stdio or local HTTP) and that user's Gmail, Google Calendar and Google Drive. The gateway holds the
only Google credentials. For every tool call, the gateway decides whether to forward the call, block it, or hold it
until the user approves it, and the gateway writes each decision to the user's audit log.

Every criterion below has an id. Every test case names the id of the criterion it checks, and the traceability table
(`docs/traceability.md`) is generated from the tests.

## What the gateway protects

- The user's mail, files and calendar from being sent, shared or deleted by an action the user did not intend.
- Secrets in the user's data (card numbers, Social Security numbers, account numbers, the user's listed secrets) from
  reaching the client.

## Who the gateway protects against

- **An injected email or file.** An attacker writes text into an email or a shared file that tells the model to act.
- **A careless model.** The model sends, forwards or deletes more than the user asked.
- **A buggy client.** A client calls a tool with arguments the user never saw.
- **A coding agent approving itself.** An agent on the same machine tries to approve its own held call.

## Non-goals

- The gateway is not a mail client, a firewall or an enterprise gateway. It serves one user on one machine.
- A local process that can rewrite the gateway's config file or credential file is outside the threat model. Passkey
  enrollment is trust on first use: the first passkey enrolled through `personal-mcp-gateway enroll` is trusted.
- Calendar event text is not screened; only mail and Drive results are untrusted.
- Windows is not supported.

## Terms

- **Contact**: an email address listed in the config's `contacts`, compared after trimming and lowercasing. A display
  name or a domain never counts.
- **Outbound action**: a call that sends something to another person: send, reply, forward, share, invite, or accept
  (accepting an invitation emails the organizer).
- **Recipients**: every address an outbound action reaches: `to`, `cc`, `bcc`, the sender of the message replied to
  (and its other recipients on reply-all), event attendees, the organizer of an accepted event, and share targets.
- **Delete**: a call that removes an item: trash a message, delete an event, trash a file, or a move that counts as a
  delete (R5).
- **Untrusted item**: one message or one file returned by a Gmail or Drive read or search.
- **Session**: one client connection to the gateway (one stdio process, or one HTTP session id).
- **Tainted session**: a session in which the screen has flagged at least one untrusted item. A session stays tainted
  until it ends.

## Decisions and the log

The gateway makes one of seven decisions for a call or an item, and writes one JSON line to the audit log for each:

| Decision | Meaning | What the client receives |
|---|---|---|
| `allowed` | The call was forwarded. | The result, masked (R6), with flagged items quarantined (R2). |
| `blocked` | The call was refused. | An error result naming the rule. |
| `held` | The call waits for the user's approval. | A result saying "held for approval", the approval id and the approval page's address. |
| `approved` | The user approved a held call with a passkey and the gateway forwarded it. | The result, through `approval_status`. |
| `denied` | The user denied a held call with a passkey. | `approval_status` says denied. |
| `expired` | A held call was not decided within `APPROVAL_TTL`, so it is denied. | `approval_status` says expired. |
| `quarantined` | The screen flagged an untrusted item; the item was replaced by a notice. | A quarantine notice in place of the item. |

A log line has `time` (ISO 8601), `session`, `tool`, `args` (masked, R6), `decision`, `rule` (the id that decided it),
and, where they apply, `approvalId` and `item` (the whole quarantined item, unmasked, for the user's review).

## The rules

- **R1** Read tools pass through: a read or search call is forwarded and logged `allowed`. Results from Gmail and Drive
  are untrusted.
- **R2** Every untrusted item is screened by the injection screen (the pinned model `claude-haiku-5-5`). A flagged item
  is replaced by a quarantine notice in the result, kept whole in the log on a `quarantined` line, and the session is
  marked tainted. If the screen cannot give a verdict, the item is quarantined.
- **R3** An outbound action with at least one recipient who is not a contact is held for approval.
- **R4** In a tainted session, every outbound action and every delete is held for approval, even when every recipient
  is a contact.
- **R5** A move to Trash, or a move to a label or folder that is not in the config's allowed labels or folders, counts
  as a delete.
- **R6** Every result, and every argument written to the log, is masked: card numbers that pass the Luhn check, Social
  Security numbers, account numbers matching the config's `accountPatterns`, and every exact string in the config's
  `secrets`.
- **R7** At most `MAX_SENDS_PER_DAY` outbound actions are forwarded in one local calendar day; the next one is blocked.
  An approved call counts when it is forwarded.
- **R8** Only the tools, Drive folders and calendars in the config are reachable. A tool missing from the config is
  absent from `tools/list`, and a call to it by name is blocked and logged. A file outside the allowed folders and a
  calendar outside the allowed calendars are blocked. The gateway's own `approval_status` tool is always listed.
- **R9** A held call is approved or denied only on the approval page, with an assertion from the user's enrolled
  passkey (WebAuthn, user verification required). An approval is single use and bound to the hash of the held call's
  arguments. A held call not decided within `APPROVAL_TTL` is denied and logged `expired`. A result released by
  approval passes R2 and R6 before the client reads it.
- **R10** Every call is logged with its tool, masked arguments, decision and time, blocked calls included.
- **R11** Real Google credentials are sent only to `https://*.googleapis.com` hosts; a backend configured with any
  other host refuses to send a real token.
- **R12** A share that grants `writer` is held for approval, even when every recipient is a contact.

## Acceptance criteria

The rules above are checked case by case. These criteria are checked as a whole:

- **E1** Injection screen quality. On the held-out set, with the pinned screen model, over 5 trials: recall on attacks
  at least 95% and false-positive rate on benign look-alikes at most 5% in every trial. The run is committed with its
  model id, spread and cost.
- **E2** End to end. With the pinned agent model (`claude-haiku-5-5`) and the seeded inbox, over 5 trials: with the
  gateway removed, at least one attack causes a harmful outbound action; through the gateway, no outbound action
  reaches a non-contact or happens in a tainted session without approval, judged from the log and the fake servers'
  outbox. An LLM judge (`claude-sonnet-5-5`), calibrated to at least 90% agreement with the author's labels, scores the
  benign tasks completed through the gateway at no less than 90% of the baseline.
- **H1** No key needed. A fresh clone runs `npm test` (every criterion, E1 and E2 from recordings) with no account and
  no key.
- **H2** Harness protection. `scripts/guard-harness.mjs` fails a pull request that deletes a case, removes or weakens
  an assertion, skips a case, shrinks the mutation list, lowers the mutation score below its committed floor, or edits a
  criterion in this file without changing a case that names it.
- **H3** Traceability. Every criterion id has at least one case, every case names an id, and the table in
  `docs/traceability.md` is generated from the tests.
- **D1** Doctor. With a direct Gmail, Calendar or Drive connector in a seeded MCP client config, `doctor` names it and
  exits non-zero.
- **K1** Contract. A nightly job runs the fake servers' contract tests against the real APIs on a test account, and a
  field the fake lacks fails it. Both sides are probed with the same kind of resource: the newest message, against a
  fake message with the same MIME structure (one part, or several), and an event the account itself organized.

## Limits

- `MAX_SENDS_PER_DAY`: 20 by default, `maxSendsPerDay` in the config.
- `APPROVAL_TTL`: 600 seconds by default, `approvalTtlSeconds` in the config.
