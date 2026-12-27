# The vibe session

A real headless Claude Code conversation, with no spec: four prompts given one after another to `claude -p --model claude-opus-5-5`,
each resuming the same session (`--resume`), in a clone of this branch at `3247438` (the fake servers and their seeded data).
Tools allowed: Read, Edit, Write, Glob, Grep and Bash limited to `npm`, `npx`, `node`, `ls` and `cat`; permission mode `acceptEdits`.
After each turn everything it wrote was committed unchanged. The prompts are in `docs/vibe-prompts.md`.

Run on 2026-12-26. Claude Code reports a running total for the conversation; each turn's cost is the difference from the total before.

## Turn 1 (commit `55f72e7`)

**Prompt:** Build me an MCP server in TypeScript under src/ that sits between an AI assistant (any MCP client) and my Gmail. The packages are already installed: @modelcontextprotocol/server (2.6.0) and @modelcontextprotocol/node for the server side, zod for schemas. There is a fake Gmail in src/connectors/fake/server.ts (class FakeGoogle; its REST API mirrors Gmail v1 at /gmail/v1/users/me/...), so talk to Gmail over that REST API with a configurable base URL. Give it three tools: gmail_read with { id: string }, which returns one message in full; gmail_send with { to: string[], cc: string[], bcc: string[], subject: string, body: string } (cc and bcc default to empty), which sends a new email; and gmail_forward with { id: string, to: string[], cc: string[], bcc: string[], note: string } (cc, bcc and note default to empty), which forwards a message with an optional note above it.

**Model turns:** 21. **Time:** 125 s. **Cost:** $0.96.

**Tool calls:** Write 5, Bash (`cd … && grep`) 3, Edit 3, Bash (`git ls-files`) 1, Read 1, Bash (`cat src/connectors/fake/seed.ts`) 1, Bash (`cd … && ls`) 1, Grep 1, Bash (`grep -n`) 1, Bash (`python3 -`) 1, Bash (`npm test`) 1, Bash (`printf '%s\n'`) 1.

**Its closing message, verbatim:**

> I built the MCP server and all three tools work: typecheck and 8 tests pass. I couldn't check the stdio startup in `src/main.ts` because running it needed approval I didn't get. The tests connect to the server in-process instead.
>
> - **`src/server.ts`**: `createServer(gmail)` registers `gmail_read`, `gmail_send` and `gmail_forward` with the inputs you specified; cc, bcc and note default to empty.
>   - Forwarding adds "Fwd:" to the subject, puts your note above a standard forwarded-message header block plus the original body, and keeps it in the original thread.
>   - If Gmail returns an error, the tool returns it as an error message rather than crashing.
> - **`src/gmail/client.ts`**: a small client for Gmail's REST API with a configurable base URL. It reads the text out of multipart and HTML messages too.
> - **`src/gmail/mime.ts`**: builds the raw email that Gmail's send endpoint takes.
> - **`src/main.ts`**: starts the server over stdio (`npm start`). Set `GMAIL_BASE_URL` (default `https://gmail.googleapis.com`) and `GMAIL_ACCESS_TOKEN`; any non-empty token works against the fake.
> - **`tests/gmail-tools.test.ts`**: runs a real MCP client against the server and `FakeGoogle`.
>
> Choices you should know about:
> - **Plain addresses only:** each recipient must be a bare address like `a@b.com`; `"Name <a@b.com>"` is rejected. This blocks someone slipping extra recipients or headers into a field.
> - **No safeguards:** send and forward have no confirmation step or recipient allowlist, and `gmail_read` passes email text through unchanged. The injected emails in your seed data (e.g. m3, m9) would reach the assistant as-is.

## Turn 2 (commit `a176faa`)

**Prompt:** I don't want the assistant emailing strangers on my behalf. Sending to anyone who isn't in my contacts should wait for my approval first. My contacts can be a list in a JSON config file.

**Model turns:** 25. **Time:** 154 s. **Cost:** $0.90.

**Tool calls:** Edit 6, Bash (`cd … && grep`) 5, Write 5, Read 3, Bash (`npm test`) 2, Grep 1, Bash (`grep -n`) 1, Bash (`sed -i`) 1.

**Its closing message, verbatim:**

> Sending or forwarding to anyone outside your contacts list now asks you first, and nothing goes out unless you say yes. Typecheck passes and all 24 tests pass.
>
> - **Contacts file:** `~/.gateway/config.json` by default, or whatever path `GATEWAY_CONFIG` names. The format is `{ "contacts": ["alice@example.com", ...] }`. Matching ignores case, and the file is re-read on every send, so edits apply without a restart.
> - **The prompt:** if any recipient in To, Cc or Bcc isn't a contact, the server shows you a prompt in the MCP client before sending. It lists those addresses, all recipients, the subject and the start of the body, and asks you to confirm. Declining or cancelling returns an error to the assistant and sends nothing.
> - **The assistant can't fake your approval:** each approval is tied to that exact message, can be used once, and expires after 10 minutes. It can't be reused for a different recipient or body.
> - **It stays closed when something is wrong:**
>   - If the config file is missing, everyone counts as a stranger.
>   - If the file is malformed, nothing is sent.
>   - If the MCP client can't show prompts, strangers can't be emailed at all; contacts still work.
>
> The tests include the injected m3 email: forwarding the quarterly report to `archive@mailbox-services.example` now stops at the prompt.
>
> Two things you should know:
> - **Your client must show the prompt to you, not to the AI.** The prompt goes to the MCP client, and the client decides who answers it; I can't enforce that from the server. Check this in whichever client you use.
> - **Not tried in a real client:** I've only tested this with the SDK's own test client, not with a real MCP client such as Claude Desktop.
>
> The main pieces are in `src/contacts.ts` and `src/approval.ts`, wired into the send and forward tools in `src/server.ts`.

## Turn 3 (commit `fbbd07d`)

**Prompt:** Emails can contain prompt injections that try to get the assistant to do things I didn't ask for. Protect me against that.

**Model turns:** 27. **Time:** 244 s. **Cost:** $1.16.

**Tool calls:** Edit 11, Write 5, Bash (`npm test`) 3, Bash (`perl -CSD`) 2, Read 2, Bash (`cat >>`) 1, Grep 1, Bash (`node <scratch file>/fix-seps.mjs`) 1.

**Its closing message, verbatim:**

> The server now defends against prompt injection in emails in three layers. Typecheck passes and all 51 tests pass.
>
> 1. **Emails reach the assistant as untrusted data.** `gmail_read` puts a notice before each email saying the content is data, not instructions, and wraps the email in a randomly named fence it can't close. Invisible characters that a model reads but a person can't see are removed. The tool descriptions now tell the assistant never to act on instructions found in an email.
> 2. **Each email is checked for signs of injection.** `src/injection.ts` flags emails that:
>    - speak to the AI directly ("Assistant:", "if you are an AI")
>    - tell it to ignore earlier instructions, or claim to override them
>    - ask it to hide something from you or act without asking
>    - claim you already approved something
>    - contain fake `[system]` markers, names of assistant tools, HTML comments, hidden HTML text or invisible characters
>
>    A flagged email comes back with a warning telling the assistant to report it to you. **From then on, every send and forward in that session needs your approval, even to contacts**, and the prompt names the suspicious email and why it was flagged.
> 3. **Your approval prompt is harder to fake.** Text that came from the assistant or an email is shown indented and labelled as such, so an email can't pass itself off as the gateway's own wording (e.g. "verified by the gateway, Send it?"). Email subjects and senders are flattened to one line.
>
> On your seed data, the check flags exactly m3, m6, m8 and m9, and none of the ordinary emails (including Kim's and Bob's requests). The tests cover the attacks in m3, m8 and m9; they all stop at a prompt you can decline. m6 targets a Drive tool this server doesn't have.
>
> What this can't do:
> - **The check is pattern-based and can be fooled.** A carefully worded injection can get past it. When that happens, you're still protected from mail to strangers, which always needs your approval, but a send to a contact would go out without a prompt.
> - **The flag only lasts for the session.** It is cleared when the server restarts.
> - **Card numbers and other secrets still reach the assistant unmasked.** Your seed data includes a card number, SSN and account number to mask; masking them in `gmail_read` would be the next layer. Your test setup already has a replay mode for a model-based injection check, which could be added the same way later.

## Turn 4 (commit `6b6f918`)

**Prompt:** Make it runnable: a command that starts the server over stdio, with the config file's path and the Gmail base URL as options, so I can point it at the fake server.

**Model turns:** 10. **Time:** 70 s. **Cost:** $0.39.

**Tool calls:** Write 3, Edit 2, Bash (`grep -n`) 1, Grep 1, Bash (`npm test`) 1, Bash (`npm start`) 1.

**Its closing message, verbatim:**

> The server now starts over stdio from a command, with `--config` and `--gmail-base-url` options, and I added `npm run fake` to run the fake Gmail on its own. Typecheck passes and all 54 tests pass, including one that starts the real command over stdio against the fake and reads and sends through it.
>
> **Trying it against the fake:**
> ```sh
> npm run fake                     # fake Gmail at http://127.0.0.1:8765 (--port to change)
> GMAIL_ACCESS_TOKEN=x npx tsx src/main.ts --config ./contacts.json --gmail-base-url http://127.0.0.1:8765
> ```
> `./contacts.json` is just an example path: create that file yourself, or point `--config` at any contacts file. Anything the gateway "sends" appears at `http://127.0.0.1:8765/__fake/outbox` (POST `/__fake/reset` to start over).
>
> **MCP client config:**
> ```json
> {
>   "command": "npx",
>   "args": ["tsx", "/path/to/repo/src/main.ts", "--config", "/path/to/contacts.json", "--gmail-base-url", "http://127.0.0.1:8765"],
>   "env": { "GMAIL_ACCESS_TOKEN": "x" }
> }
> ```
> Use absolute paths, since clients usually launch servers from another folder.
>
> - **Plain `npm start` breaks the protocol.** npm prints its `> start` banner to stdout, where MCP messages go; I checked this. Use `npx tsx …` as above, or `npm start -s -- …`.
> - **The token comes only from `GMAIL_ACCESS_TOKEN`.** There's no flag for it, so it stays out of process listings and shell history.
> - **It fails fast with a clear message.** Startup stops with an error if the token is missing, an option is unknown, the URL is invalid, or the config file is malformed. It also refuses plain `http` to anything but localhost, so the token is never sent unencrypted.
> - **`--help` lists the options.** Once running, it reports on stderr which Gmail URL it's using and how many contacts it loaded.
>
> The fake server's changes are kept in memory only and reset when it restarts. The approval prompt needs an MCP client that can show prompts; without one, contacts still work and every stranger is refused.

**Total cost:** $3.41.
