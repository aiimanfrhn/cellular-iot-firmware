/* ---------------------------------------------------------------------------
 * Browser tests (tests/*.spec.js) against the production build, served by
 * `vite preview`. Run `pnpm build` first, then `pnpm test:e2e`.
 *
 * CI uses Playwright's own Chromium. Locally, set PW_CHANNEL=msedge or
 * PW_CHANNEL=chrome to use an installed browser instead of downloading one.
 * ------------------------------------------------------------------------- */
import { defineConfig } from '@playwright/test';

const CI = !!process.env.CI;
const PORT = 4173;

export default defineConfig({
  testDir: 'tests',
  timeout: 180_000,               // the first check in a page also loads the ~28 MB compiler
  expect: { timeout: 90_000 },
  workers: 2,
  retries: CI ? 1 : 0,
  forbidOnly: CI,
  reporter: CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    channel: process.env.PW_CHANNEL || undefined,
    viewport: { width: 1280, height: 900 },
    trace: 'retain-on-failure',
  },
  webServer: {
    command: `npx vite preview --host 127.0.0.1 --port ${PORT} --strictPort`,
    url: `http://127.0.0.1:${PORT}`,
    reuseExistingServer: !CI,
  },
});
