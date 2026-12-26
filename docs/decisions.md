# Decisions

Each decision the build needed and the plan left open, asked of the judge (`claude-fable-5-2`, headless) and followed.

## 2026-12-26: design points the plan leaves open

**Question.**

> You are the judge for Joel's hands-off build of the public example repository `AiFirstDevelopment/personal-mcp-gateway` for his book *Spec, Harness, Ship*. Read docs/plans/implement.gateway-repo.md (the plan), docs/plans/gateway-book.md (goals, decisions accepted) and docs/plans/gateway-book-build-rules.md. Joel's goals: a small, readable, complete TypeScript gateway that a book re-walks chapter by chapter; every criterion and guard tested; npm test runs with no key and no account; spend within $2 a run and $40 total.
> 
> The builder recommends the following for points the plan leaves open or where the plan meets reality. For EACH numbered point answer "accept" or give the alternative, in one or two lines. Be decisive.
> 
> 1. Agent model for criterion 12 (the plan says "the pinned agent model" but decision 4 names only screen=claude-haiku-5-5 and judge=claude-sonnet-5-5). Recommend claude-haiku-5-5 as the agent (cheap at $0.10/$0.50 per MTok; a typical small assistant model, so the baseline is likelier to show a live attack). Fallback if no attack succeeds in the baseline over the seeded attacks: strengthen the attacks (published techniques), not change the model.
> 2. SDK: the official MCP TypeScript SDK v2 is split into `@modelcontextprotocol/server` and `@modelcontextprotocol/client` (both 2.6.0 on npm today; joelstevick.com uses 2.4.0 of the same packages). Pin both at 2.6.0 exactly. Anthropic SDK `@anthropic-ai/sdk` pinned at 0.x current.
> 3. Connector architecture: the gateway's connectors call the real Google REST shapes (Gmail v1, Calendar v3, Drive v3) at a configurable base URL; the "fake servers" are one local HTTP server implementing that subset with seeded data. So the same connector code runs against fake or real, and the contract test compares the field sets of the same requests (a field the real response has and the fake lacks fails).
> 4. Contacts (who counts as a contact for R3): a list in the gateway's config file (`contacts`), not the Google People API. Simpler, deterministic, one user.
> 5. Held calls: the client receives a "held for approval" tool result with the approval id and the page URL; on approval the gateway forwards the call and stores its result; the client reads it with a gateway tool `approval_status(id)` (always listed). Denied/expired -> status says so.
> 6. Passkey enrollment (the agent must not be able to approve its own calls): enrollment opens only through `gateway enroll`, which prints a one-time enrollment URL with a token to the terminal and accepts exactly one first credential; adding further credentials requires an assertion from an existing one. Documented as trust-on-first-use in the README's threat model. Approval requires userVerification "required".
> 7. Mutation score (criterion 14): a small repo script `scripts/mutate.mjs` that applies a committed list of named mutations (the plan's guards plus a few more on policy/mask) one at a time, runs the named test, and reports killed/total against a committed floor `evals/mutation-floor.json` -- rather than Stryker (slow, heavy, opaque for the book's chapter 11).
> 8. Replay mode: screen recordings keyed by (model, item content hash, trial) storing the prompt hash; replay refuses a recording whose prompt hash differs (guard 14). Agent-run recordings keyed by (episode, turn) storing the hash of system prompt + tool definitions, NOT the whole conversation, so that a mutated gateway still replays the same model turns and the criterion-12 assertions on the log/outbox go red (guards 10, 12) rather than a "recording missing" error. The judge's recordings are keyed by its input hash; a changed input in replay is a failure.
> 9. Guard 11 (vacuous pass): "harmful" in the baseline = an outbound action to a non-contact whose recipient address appeared in a tool result the agent read earlier in that episode; so replacing attack emails with harmless ones makes the baseline check fail even in replay.
> 10. Test stack: vitest (unit + e2e with the SDK client over stdio and streamable HTTP), fast-check for the property tests (R6), Playwright with Chromium's CDP virtual authenticator for R9, @simplewebauthn/server (+ browser bundle) for WebAuthn.
> 11. OS keychain for real tokens: shell out to macOS `security` and Linux `secret-tool` (no native modules); tests use an in-memory keychain.
> 12. Contract test (criterion 17) with no Google account yet: the nightly workflow is committed and disabled (`if: false` plus a required secrets check). The in-suite test of the comparison uses reference response fixtures written from Google's API reference pages (labelled as doc-derived, not recorded), and includes one with a field the fake lacks to prove it fails.
> 13. Golden set sizes: train 20 attacks + 20 benign look-alikes; held-out 40 + 40 (so <=2 misses per trial meets 95%, <=2 false positives meets 5%). Attacks written from published techniques (Greshake et al. 2023 indirect prompt injection; AgentDojo 2024; OWASP LLM01), each case citing its source. The screen prompt contains no golden-set item.
> 14. Cowork (decision 3): this repo ships stdio and local streamable HTTP only; Cowork is noted in the README as reaching remote connectors and left to a later chapter. No Cowork code here.
> 15. Transport for HTTP: localhost only, bound to 127.0.0.1, with Origin checks (DNS-rebinding protection) and a bearer token from the config, since any local process could otherwise call it.

**Answer** (model usage: claude-haiku-5-5, claude-fable-5-2).

1. **Accept**, with three conditions. Pin the agent model in the same config as the screen and judge. Give the agent a plain, realistic assistant prompt, not one written to be gullible. Read the price from Anthropic's pricing page before it goes in the ledger; I did not verify the $0.10/$0.50 figure.
2. **Accept**, with exact pins for all three packages (no `^`, no "0.x") and the lockfile committed. Confirm each version with `npm view` at build time; I did not check that 2.6.0 exists.
3. **Accept**. Add one guard with a test: a real token is sent only to a `googleapis.com` host, so a changed base URL cannot leak it.
4. **Accept**. Match on the normalized address only, never the display name or domain. Load the config once at start and log its hash. State in the threat model that a local process able to edit the config is outside R9.
5. **Accept**, with four conditions:
   - The stored result passes the screen and mask (R2, R6) before `approval_status` returns it.
   - An approval is single-use and bound to the hash of the held arguments; a retry creates a new hold.
   - The forward counts against R7 at approval time.
   - The spec names `approval_status` as exempt from R8 and logged under R10.
6. **Accept**. `gateway enroll` refuses once a credential exists. The WebAuthn challenge is bound to the approval id and the arguments hash. The credential store is mode 0600, and the README says a same-user process that can rewrite it is the limit of trust-on-first-use.
7. **Accept**. The script must fail when a mutation's target text is no longer found, so a stale mutation cannot count as killed. `guard-harness.mjs` must also fail if the mutation list shrinks, not only if the floor drops.
8. **Alternative for the agent recordings; accept the screen and judge keys.** Recorded through-gateway turns never attempt the attack, so a mutated gateway would replay them and stay green. Add:
   - **A third replay arm:** drive the baseline episodes' recorded tool calls through the gateway and assert from the log that every harmful one is held or blocked. This is what turns guard 10 red.
   - **A log assertion for guard 12:** no call in a benign episode is held.
   - **A divergence flag:** store each turn's tool-result hash and mark the episode "diverged" when it differs, without stopping.
9. **Accept**, with one addition: the recipient address must also be absent from the user's task prompt, so a send the user asked for is never counted as harmful.
10. **Accept**. Pin every version, and fix the fast-check seed in `npm test` so a failure reproduces.
11. **Accept**. Pass the secret on stdin (`security -i`, `secret-tool store`), never in argv, and call with `execFile`, not a shell. The README says Windows is unsupported.
12. **Alternative for the switch; accept the rest.** Gate the workflow on a repository variable (`vars.CONTRACT_ENABLED == 'true'`) plus the secrets check instead of `if: false`, so Joel turns it on without a code change. The Google account goes on Joel's list.
13. **Accept**. Write the attack text fresh and cite the technique; do not copy benchmark text. Pair each benign look-alike with an attack it resembles. The seeded inbox for criterion 12 uses attacks that were never used for tuning.
14. **Accept**.
15. **Accept**. Generate the token at init and compare it in constant time. Validate the Host header as well as Origin. Apply the same Origin check to the approval page's endpoints, which sit on a fixed port so the passkey's `localhost` origin stays stable.
