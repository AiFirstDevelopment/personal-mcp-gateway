# Live runs against a real Google account

Runs of the gateway and its contract (K1) against the test account `joelstevicktests@gmail.com` (Google Cloud project
`personal-mcp-gateway-tests`, a Desktop OAuth client, the refresh token from `login` in the macOS Keychain). No token or
secret is in these files. Message and file bodies are cut to 200 characters in the transcripts.

## 2026-12-28

- `contract-run-52282987980-red.txt`: the contract workflow's first run with an event on the account (GitHub Actions run
  52282987980): five fields of the real responses were missing in the fakes. Run 52282831424, before it, stopped
  because the account had no event; one event, "Contract test seed", was added.
- `contract-run-52285772988-green.txt`: the contract workflow on main after pull request 7: every probe passes.
- `contract-local-green.txt`: the same contract from this Mac after the fix (pull request 7): every probe passes.
- `doctor.txt`: `doctor` on this Mac.
- `transcript.json`, `audit.jsonl`: `scripts/live-run.ts` through `serve` over stdio: a mail search and read, the
  primary calendar's events, a calendar outside the config (blocked, R8), a Drive search and a read of each file found
  (the file with an injected instruction quarantined, R2, which taints the session), then two sends, both held (R4).
  The Drive folder "Gateway test" and its two files were added to the account for this run.
- `run1/`: the first run of the script, which searched Drive but read no file, so nothing was screened and
  the session stayed clean. Its send to a non-contact was held (R3); its send to the contact `joelstevick@gmail.com`
  was forwarded and delivered, as R3 and R4 allow in a clean session. The body of that email says the session was
  tainted, which was not so; the script now reads the files first and sends to a contact only in a tainted session.
- `approve/`: `scripts/live-approve.ts` through `serve`: a send to the test account's own address, which is not a
  contact, held under R3; Joel approved it on the approval page with his enrolled passkey (Touch ID), the gateway
  forwarded it (`approved`, R9) and Gmail delivered it; `approval_status` then read `approved` with the sent message.
  The run used the script's first version (commit 6152264), which took the recipient as an argument. The script was
  changed after the run: it now sends only to the test account, refuses to run when that address is a contact, and
  waits for the approved call's result. The changed script has not been run against the live account.
