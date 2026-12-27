// The approval page and the enrollment page. Plain HTML and script, served from the gateway itself, with no outside
// requests.
const style = `
  body { font: 16px/1.5 system-ui, sans-serif; max-width: 46rem; margin: 2rem auto; padding: 0 1rem; color: #111; background: #fff; }
  h1 { font-size: 1.4rem; }
  .call { border: 1px solid #999; border-radius: 6px; padding: 0.8rem 1rem; margin: 0 0 1rem; }
  .call h2 { font-size: 1.05rem; margin: 0 0 0.3rem; font-family: ui-monospace, monospace; }
  .reason { color: #444; margin: 0 0 0.5rem; }
  pre { background: #f3f3f3; padding: 0.6rem; overflow-x: auto; font-size: 0.9rem; }
  button { font: inherit; padding: 0.35rem 1rem; margin-right: 0.5rem; border-radius: 4px; border: 1px solid #333; background: #fff; cursor: pointer; }
  button.approve { background: #1f5fbf; color: #fff; border-color: #1f5fbf; }
  #status { min-height: 1.5rem; font-weight: 600; }
`

export function approvalPage(): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Gateway approvals</title><style>${style}</style></head>
<body>
<h1>Held calls</h1>
<p>Each call below waits for your decision. Approving or denying asks for your passkey.</p>
<p id="status" role="status"></p>
<div id="calls"></div>
<script src="/webauthn.js"></script>
<script src="/approval.js"></script>
</body></html>`
}

export function approvalScript(): string {
  return `
const { startAuthentication } = SimpleWebAuthnBrowser
const statusEl = document.getElementById('status')
const callsEl = document.getElementById('calls')

async function post(path, body) {
  const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || res.statusText)
  return data
}

async function decide(id, action) {
  statusEl.textContent = 'Waiting for your passkey...'
  try {
    const optionsJSON = await post('/api/approvals/' + id + '/options')
    const response = await startAuthentication({ optionsJSON })
    const result = await post('/api/approvals/' + id + '/' + action, { response })
    statusEl.textContent = 'Call ' + id + ': ' + result.status
  } catch (e) {
    statusEl.textContent = 'Not decided: ' + e.message
  }
  load()
}

async function load() {
  const { pending, enrolled } = await (await fetch('/api/pending')).json()
  callsEl.replaceChildren()
  if (!enrolled) {
    const p = document.createElement('p')
    p.textContent = 'No passkey is enrolled. Run personal-mcp-gateway enroll first.'
    callsEl.append(p)
  }
  if (!pending.length) {
    const p = document.createElement('p')
    p.textContent = 'Nothing is waiting.'
    callsEl.append(p)
  }
  for (const c of pending) {
    const div = document.createElement('div')
    div.className = 'call'
    div.dataset.id = c.id
    const h = document.createElement('h2'); h.textContent = c.tool
    const r = document.createElement('p'); r.className = 'reason'; r.textContent = c.rule + ': ' + c.reason + ' (expires ' + c.expiresAt + ')'
    const pre = document.createElement('pre'); pre.textContent = JSON.stringify(c.args, null, 2)
    const a = document.createElement('button'); a.className = 'approve'; a.textContent = 'Approve'; a.onclick = () => decide(c.id, 'approve')
    const d = document.createElement('button'); d.className = 'deny'; d.textContent = 'Deny'; d.onclick = () => decide(c.id, 'deny')
    div.append(h, r, pre, a, d)
    callsEl.append(div)
  }
}
load()
setInterval(load, 5000)
`
}

export function enrollPage(): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Enroll a passkey</title><style>${style}</style></head>
<body>
<h1>Enroll your passkey</h1>
<p>The gateway approves held calls only with this passkey. Press the button and confirm with Touch ID or your security key.</p>
<button id="enroll" class="approve">Enroll passkey</button>
<p id="status" role="status"></p>
<script src="/webauthn.js"></script>
<script src="/enroll.js"></script>
</body></html>`
}

export function enrollScript(): string {
  return `
const { startRegistration } = SimpleWebAuthnBrowser
const statusEl = document.getElementById('status')
document.getElementById('enroll').onclick = async () => {
  statusEl.textContent = 'Waiting for your passkey...'
  try {
    const token = new URLSearchParams(location.search).get('token')
    const post = async (path, body) => {
      const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || res.statusText)
      return data
    }
    const optionsJSON = await post('/api/enroll/options', { token })
    const response = await startRegistration({ optionsJSON })
    await post('/api/enroll/verify', { response })
    statusEl.textContent = 'Passkey enrolled. You can close this page.'
  } catch (e) {
    statusEl.textContent = 'Not enrolled: ' + e.message
  }
}
`
}
