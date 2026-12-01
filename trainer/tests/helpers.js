/* Shared steps for the browser tests. */
import { expect } from '@playwright/test';

export const KEY = 'embedded-c-trainer-week1-v1';

/* Open the trainer with empty progress, past the first-visit welcome page. */
export async function fresh(page) {
  await page.goto('/');
  await page.evaluate((key) => localStorage.setItem(key, '{}'), KEY);
  await page.reload();
}

/* Everything the trainer has saved in this browser. */
export const stored = (page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key) || '{}'), KEY);

/* Replace the code in an editor, as if the learner had typed it. */
export async function setCode(page, code, selector = '#code-editor') {
  await page.locator(selector).fill(code);
}

/* Run the checks once the compiler is ready and wait for the result. */
export async function runChecks(page, { keyboard = false } = {}) {
  const button = page.locator('#run-button');
  await expect(button).toBeEnabled();
  await expect(button).toContainText('Run checks');
  if (keyboard) await page.keyboard.press('Control+Enter');
  else await button.click();
  await expect(button).toContainText('Run checks');
}
