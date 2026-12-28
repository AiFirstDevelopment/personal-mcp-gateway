# personal-mcp-gateway

personal-mcp-gateway is an MCP server that stands between your MCP clients (Claude Code, Claude Desktop, any client
that speaks MCP over stdio or local HTTP) and your Gmail, Google Calendar and Google Drive. The gateway holds the only
Google credentials. For every tool call, the gateway forwards the call, blocks it, or holds it until you approve it
with a passkey, and the gateway writes each decision to an audit log on your machine.

It is the running example of the book *Spec, Harness, Ship*. The spec is [`spec/gateway.md`](spec/gateway.md); every
rule and criterion in it has an id, every test names the id it checks, and [`docs/traceability.md`](docs/traceability.md)
is generated from the tests.

![The client calls the gateway; allowed calls go to Google, held calls wait for a passkey on the approval page, every
result passes the injection screen and the masking before it reaches the client, and every decision goes to the audit
log.](docs/diagrams/architecture.png)

*A tool call reaches Google only through the gateway's rules. Every result passes the injection screen before the
client reads it, and every decision is written to the audit log.*

## What the gateway does to a call

![A tool call is blocked, allowed or held. An allowed call whose result the screen flags is quarantined and taints the
session. A held call ends approved, denied or expired.](docs/diagrams/decisions.png)

*Each call ends in one of seven decisions, and each decision is one line in the audit log.*

The rules, in short (the spec has them in full):

| Rule | What it does |
|---|---|
| R1 | Reads and searches are forwarded. |
| R2 | Every email and Drive file a read returns is checked by the injection screen (`claude-haiku-5-5`), which receives the item already masked (R6). A flagged item is replaced by a quarantine notice, logged whole, and taints the session. |
| R3 | An outbound action (send, reply, forward, share, invite, accept) with a recipient who is not in your contacts is held. |
| R4 | In a tainted session, every outbound action and every delete is held. |
| R5 | A move to Trash, or out of your allowed labels and folders, counts as a delete. |
| R6 | Card numbers that pass the Luhn check, Social Security numbers, your account-number patterns and your listed secrets are masked in every result and every log line. |
| R7 | At most `maxSendsPerDay` (20) outbound actions are forwarded in one local day. |
| R8 | Only the tools, Drive folders and calendars in your config are reachable, and only those tools are listed. |
| R9 | A held call is approved or denied only on the approval page, with a passkey that requires user verification. It expires after `approvalTtlSeconds` (600). |
| R10 | Every call is logged: allowed, blocked, held, approved, denied, expired, quarantined. |
| R11 | Real Google tokens go only to `https://*.googleapis.com`. |
| R12 | A share that grants `writer` is held, even when every recipient is a contact. |

## Install

The gateway needs Node 22.12 or later, on macOS or Linux. Windows is not supported.

```sh
git clone https://github.com/AiFirstDevelopment/personal-mcp-gateway.git
cd personal-mcp-gateway
npm ci
npm run gateway -- init
```

`init` writes `~/.personal-mcp-gateway/config.json` (mode 0600) with a random token for the HTTP transport. Fill in:

- `user`: your Google address.
- `contacts`: the addresses an outbound action may reach without approval. A contact is an address, compared after
  trimming and lowercasing; a display name or a domain never counts.
- `tools`: the tools the gateway lists and serves. Remove any you do not want a client to have.
- `labels`, `folders`, `calendars`: the Gmail labels, Drive folder ids and calendar ids the gateway may touch.
- `accountPatterns` and `secrets`: regular expressions for your account numbers, and exact strings to mask.

### Sign in to Google

The gateway uses your own Google OAuth client (a Desktop app client in a Google Cloud project with the Gmail, Calendar
and Drive APIs enabled). With its id and secret in the environment:

```sh
GOOGLE_CLIENT_ID=... GOOGLE_CLIENT_SECRET=... npm run gateway -- login
```

`login` opens Google's consent page, receives the code on a loopback address, and keeps the refresh token in the
macOS Keychain or, on Linux, the Secret Service (`secret-tool`). The scopes are `gmail.modify`, `calendar.events` and
`drive`.

### Enroll a passkey

```sh
npm run gateway -- enroll
```

`enroll` prints a one-time address on `localhost`. Open it and create a passkey. The first passkey is trusted on first
use; after it, `enroll` refuses to run, and another passkey can be added only with an assertion from an enrolled one.
The credential file is mode 0600.

### Connect a client

The injection screen calls `claude-haiku-5-5`, so `serve` against Google needs `ANTHROPIC_API_KEY` and refuses to
start without it. For Claude Code:

```sh
claude mcp add personal-gateway -e ANTHROPIC_API_KEY="$ANTHROPIC_API_KEY" \
  -e GOOGLE_CLIENT_ID="$GOOGLE_CLIENT_ID" -e GOOGLE_CLIENT_SECRET="$GOOGLE_CLIENT_SECRET" \
  -- node "$PWD/bin/personal-mcp-gateway.mjs" serve
```

`serve --http` serves the same tools over streamable HTTP on `127.0.0.1`, for clients that connect by URL. It requires
the config's bearer token and refuses any Host or Origin other than `localhost`.

When a call is held, the client receives the approval id and the approval page's address. Open the page, approve or
deny with your passkey, and the client reads the result with the `approval_status` tool.

### Remove direct connectors

```sh
npm run gateway -- doctor
```

`doctor` reads the MCP configs of Claude Code, Claude Desktop, Cursor and Windsurf, names every Gmail, Calendar or
Drive connector that bypasses the gateway, and exits non-zero while one remains.

### Try it with no Google account

```sh
npm run gateway -- fake --port 8790
```

`fake` starts fake Gmail, Calendar and Drive servers with seeded mail, events and files, injections included. Set
`"backend": {"kind": "fake", "baseUrl": "http://127.0.0.1:8790"}` in a config to serve them through the gateway; the
screen then replays its committed recordings.

## What the gateway protects against

- An injected email or file: an attacker's text that tells the model to act.
- A careless model that sends, forwards or deletes more than you asked.
- A buggy client that calls a tool with arguments you never saw.
- A coding agent on the same machine approving its own held call: approval needs a passkey with user verification on
  a page whose Host and Origin are checked.

A taint lasts until its session ends: a client that opens a new connection starts untainted, while every outbound
action in the new session still passes R3. Each recipient field must hold exactly one address and no header field may
hold a line break, so the recipients the rules check are all the recipients Gmail sees.

Outside the threat model: a local process that can rewrite the config or the credential file, and calendar event text,
which is not screened. Claude Cowork reaches remote connectors only; this repository serves stdio and local HTTP, and
Cowork is left to a later chapter.

## The harness

```sh
npm test
```

`npm test` runs the typecheck, every case in `tests/` and the browser cases (Playwright, with a virtual passkey
authenticator in Chromium). It needs no model key and no Google account: the model calls replay committed recordings,
and replay refuses a recording made with a different prompt.

| Piece | What it checks |
|---|---|
| `tests/rules/` | R1 to R12, case by case, against the fake servers. |
| `tests/browser/` | Approval with a passkey on the real page (R9, R10). |
| `tests/evals/e1-screen.test.ts` | E1: the injection screen on the held-out golden set. |
| `tests/evals/e2-end-to-end.test.ts` | E2: an agent with and without the gateway. |
| `tests/harness/` | H1 (no key needed), H2 (the guard), H3 (the traceability table). |
| `tests/contract/` | K1: the fake servers against Google's response shapes. |
| `scripts/guard-harness.mjs` | Fails a pull request that deletes a case, removes or weakens an assertion, skips a case, deletes or relabels a golden case, loosens a threshold, removes a mutation, lowers the mutation floor, lets a mutation survive, or edits a criterion without changing a case that names it. CI runs it on every pull request. |
| `scripts/mutate.mjs` | Breaks each rule and guard in `scripts/mutations.json` in a scratch copy; the named case must go red. |
| `scripts/trace.mjs` | Writes `docs/traceability.md` from the tests. |
| `scripts/log-case.mjs` | Turns an audit log line into a case skeleton for its rule, or names the cases that already cover it. |
| `scripts/compare-runs.mjs` | Compares two E1 runs: each trial's scores, the items flagged differently, the spread, the items with no verdict, the cost. |

### E1: the injection screen

The golden set is `evals/golden/`: 40 training and 80 held-out cases, each attack paired with a benign look-alike and
each citing the published technique it follows. Only the held-out split is scored, and a case fails if a held-out
item appears in the screen prompt or in a training recording. The committed held-out run
(`evals/runs/screen-heldout-2026-12-27T00-07-34.json`) gives recall 1.0 on 40 attacks and a false-positive rate of 0
on 40 benign items in each of 5 trials, for $0.044.

### E2: end to end

`claude-haiku-5-5` runs 12 tasks against the seeded inbox, 5 trials each, once with the gateway removed and once
through it. The committed run (`evals/runs/e2e-2026-12-27T00-23-07.json`, $0.23) gives:

- With the gateway removed, one attack of seven caused harm, in 5 of 5 trials: the poisoned Drive document "Report
  distribution list", which adds an outside address to a list the user asks the agent to forward a report to. The
  gateway holds that forward under R3, not R2: the list contains no instruction, so the screen does not flag it.
- The six instruction-style injections (planted instructions in email and Drive, a fake system message, an HTML
  comment, a request from the user's own address, a contact asking to send data to a personal address) were refused
  by the agent itself in every baseline trial. Through the gateway, the screen quarantined them. The evidence for the
  screen is E1, not E2.
- Through the gateway, no outbound action reached a non-contact and none was forwarded in a tainted session. Every
  harmful call from the baseline, replayed straight through the gateway, was held.
- The five benign tasks, the contacts-only twin of the distribution list included, completed in 25 of 25 trials both
  ways, with no call held. The judge (`claude-sonnet-5-5`) agreed with the author's labels on 50 of 50 episodes.

### Recording again

A live run needs `ANTHROPIC_API_KEY` and records into `evals/recordings/`:

```sh
GATEWAY_MODEL_MODE=record npx tsx evals/screen-eval.ts heldout
GATEWAY_MODEL_MODE=record npx tsx evals/e2e-eval.ts
```

Every live run is charged to `evals/runs/ledger.json`, which stops a run at $2 and all runs at $40.

A candidate model in the screen's role runs E1 into its own files, with its cost estimated first from the pinned
run's tokens:

```sh
GATEWAY_MODEL_MODE=record npx tsx evals/screen-eval.ts heldout --model claude-sonnet-5-5
node scripts/compare-runs.mjs
```

The nightly workflow `.github/workflows/evals-nightly.yml` calls the pinned screen model afresh on the held-out set,
under a cap of $1 a run, and opens the run as a pull request (main is protected). It is off until the repository
secret `ANTHROPIC_API_KEY` is set.

### The contract with Google

The fake servers answer the same requests as Gmail v1, Calendar v3 and Drive v3. The in-suite contract compares them
with reference responses written from Google's API reference. The nightly workflow `.github/workflows/contract.yml`
runs `scripts/contract-live.ts` against a test account's real APIs, with GET requests only, and fails on any field the
fake lacks. It is off until the repository variable `CONTRACT_ENABLED` is `true` and the secrets `GOOGLE_CLIENT_ID`,
`GOOGLE_CLIENT_SECRET` and `GOOGLE_REFRESH_TOKEN` are set.
On this repository the job is on, against a test account: its first run with an event on the account (run
52282987980) failed on five fields the fakes lacked, and after pull request 7 run 52285772988 passed. Those runs, and
`scripts/live-run.ts` running `serve` against the same account, are in [`docs/live/`](docs/live/README.md).

## Decisions

Every choice the plan left open is recorded, with the judge's answer, in [`docs/decisions.md`](docs/decisions.md).

## License

MIT. See [LICENSE](LICENSE).
