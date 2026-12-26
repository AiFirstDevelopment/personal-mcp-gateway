import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'tests/browser',
  timeout: 60_000,
  workers: 1,
  use: { browserName: 'chromium', headless: true },
})
