/* Shared steps for the browser tests. */
import { expect } from '@playwright/test';

export const KEY = 'embedded-c-trainer-week1-v1';

/* Open the trainer with empty progress, past the first-visit welcome page
   (it then opens on the dashboard). */
export async function fresh(page) {
  await page.goto('/');
  await page.evaluate((key) => localStorage.setItem(key, '{}'), KEY);
  await page.reload();
}

/* Store this progress object, then reload so the page reads it. */
export async function seed(page, progress) {
  await page.evaluate(([key, value]) => localStorage.setItem(key, JSON.stringify(value)), [KEY, progress]);
  await page.reload();
}

/* Everything the trainer has saved in this browser. */
export const stored = (page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key) || '{}'), KEY);

/* Open a problem from the Problems list beside the editor. */
export async function openProblem(page, id) {
  await page.locator('#problems-button').click();
  await page.locator(`.problem-item[data-exercise="${id}"]`).click();
  await expect(page.locator('#exercise-panel')).toBeVisible();
}

/* Replace the code in a CodeMirror editor, as if the learner had typed it. */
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

/* A local 'YYYY-MM-DD', n days from today, as the trainer stores dates. */
export const dayKey = (n = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
