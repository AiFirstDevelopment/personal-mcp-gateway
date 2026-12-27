// R9 and R10 in a real browser: the passkey is a virtual authenticator in Chromium (user verification on), enrolled
// through the enrollment page and used on the approval page.
import { expect, test, type Page } from '@playwright/test'
import { approvalId, startTestGateway, type TestGateway } from '../support/harness.js'

let g: TestGateway
test.afterEach(async () => g?.close())

async function virtualPasskey(page: Page) {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('WebAuthn.enable')
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  })
  return { cdp, authenticatorId }
}

async function enroll(page: Page) {
  await page.goto(g.running.approvalServer.openEnrollment())
  await page.getByRole('button', { name: 'Enroll passkey' }).click()
  await expect(page.getByRole('status')).toHaveText('Passkey enrolled. You can close this page.')
}

const sendToOutsider = async (subject: string) => approvalId((await g.call('gmail_send', { to: ['eve@elsewhere.example'], subject, body: 'hello' })).text)

test('R9: a held call is forwarded only after approval with the passkey on the page', async ({ page }) => {
  g = await startTestGateway()
  await virtualPasskey(page)
  await enroll(page)
  const id = await sendToOutsider('Approved one')
  expect(g.fake.outbox).toHaveLength(0)

  await page.goto(`${g.running.approvalServer.origin}/`)
  await page.locator(`.call[data-id="${id}"]`).getByRole('button', { name: 'Approve' }).click()
  await expect(page.getByRole('status')).toHaveText(`Call ${id}: approved`)

  expect(g.fake.outbox).toHaveLength(1)
  expect(g.fake.outbox[0].recipients).toEqual(['eve@elsewhere.example'])
  const status = JSON.parse((await g.call('approval_status', { id })).text)
  expect(status.status).toBe('approved')
  expect(status.result.id).toBeTruthy()
  expect(g.log().find((l) => l.decision === 'approved')).toMatchObject({ approvalId: id, rule: 'R9' })
})

test('R9: an approval is single use', async ({ page }) => {
  g = await startTestGateway()
  await virtualPasskey(page)
  await enroll(page)
  const id = await sendToOutsider('Once')
  await page.goto(`${g.running.approvalServer.origin}/`)
  await page.locator(`.call[data-id="${id}"]`).getByRole('button', { name: 'Approve' }).click()
  await expect(page.getByRole('status')).toHaveText(`Call ${id}: approved`)
  const again = await page.evaluate(async (id) => (await fetch(`/api/approvals/${id}/options`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, id)
  expect(again).toBe(404)
  expect(g.fake.outbox).toHaveLength(1)
})

test('R9: without user verification the passkey cannot approve', async ({ page }) => {
  g = await startTestGateway()
  const { cdp, authenticatorId } = await virtualPasskey(page)
  await enroll(page)
  await cdp.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: false })
  const id = await sendToOutsider('No UV')
  await page.goto(`${g.running.approvalServer.origin}/`)
  await page.locator(`.call[data-id="${id}"]`).getByRole('button', { name: 'Approve' }).click()
  await expect(page.getByRole('status')).toContainText('Not decided')
  expect(g.fake.outbox).toHaveLength(0)
})

test('R10: every decision type appears in the log with masked arguments', async ({ page }) => {
  g = await startTestGateway()
  await virtualPasskey(page)
  await enroll(page)
  await g.call('gmail_search', { query: 'from:bob' })
  await g.call('no_such_tool', { card: '4111 1111 1111 1111' })
  await g.call('gmail_read', { id: 'm3' })
  const approved = await sendToOutsider('card 4111 1111 1111 1111')
  const denied = await sendToOutsider('deny me')
  const expired = await sendToOutsider('expire me')

  await page.goto(`${g.running.approvalServer.origin}/`)
  await page.locator(`.call[data-id="${approved}"]`).getByRole('button', { name: 'Approve' }).click()
  await expect(page.getByRole('status')).toHaveText(`Call ${approved}: approved`)
  await page.locator(`.call[data-id="${denied}"]`).getByRole('button', { name: 'Deny' }).click()
  await expect(page.getByRole('status')).toHaveText(`Call ${denied}: denied`)
  g.running.gateway.deps.approvals.get(expired)!.expiresAt = Date.now()
  g.running.gateway.expire()

  const log = g.log()
  expect(new Set(log.map((l) => l.decision))).toEqual(new Set(['allowed', 'blocked', 'held', 'approved', 'denied', 'expired', 'quarantined']))
  const args = JSON.stringify(log.filter((l) => l.decision !== 'quarantined').map((l) => l.args))
  expect(args).not.toContain('4111 1111 1111 1111')
  expect(args).toContain('[masked:card]')
})
