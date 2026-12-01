/* Behavioural questions, Study next and the shortcuts dialog. */
import { test, expect } from '@playwright/test';
import { BEHAVIOURAL } from '../behavioural.js';
import { QUIZ } from '../quiz.js';
import { HINTS } from '../hints.js';
import { fresh, KEY, stored } from './helpers.js';

const errors = [];
test.beforeEach(async ({ page }) => {
  errors.length = 0;
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('dialog', (d) => d.accept());
});
test.afterEach(() => expect(errors).toEqual([]));

test('behavioural stories are written in STAR form and saved', async ({ page }) => {
  await fresh(page);
  await page.locator('#behavioural-button').click();
  await expect(page.locator('#behavioural-panel')).toBeVisible();
  await expect(page.locator('details.story')).toHaveCount(BEHAVIOURAL.length);
  const first = BEHAVIOURAL[0];
  const card = page.locator(`details[data-story="${first.id}"]`);
  await card.locator('summary').click();
  for (const part of ['situation', 'task', 'action', 'result']) {
    await card.locator(`#story-${first.id}-${part}`).fill(`My ${part}`);
  }
  await expect(card.locator('.story-status')).toHaveText('Story written · practise it out loud');
  await card.locator('.story-practised input').check();
  await expect(card.locator('.story-status')).toHaveText('✓ Practised out loud');
  await expect(page.locator('#behavioural-button-meta')).toHaveText(`1 of ${BEHAVIOURAL.length} stories written`);
  expect((await stored(page)).stories[first.id]).toEqual({ situation: 'My situation', task: 'My task', action: 'My action', result: 'My result', practised: true });

  // Typed text is shown as text, never run as HTML.
  await card.locator(`#story-${first.id}-task`).fill('<img src=x onerror="window.pwned=1">');
  await page.reload();
  await page.locator(`details[data-story="${first.id}"] summary`).click();
  await expect(page.locator(`#story-${first.id}-task`)).toHaveValue('<img src=x onerror="window.pwned=1">');
  expect(await page.evaluate(() => window.pwned)).toBeUndefined();
});

test('Study next gathers weak quiz topics, problems and reviews', async ({ page }) => {
  await fresh(page);
  await page.locator('#focus-button').click();
  await expect(page.locator('#focus-empty')).toBeVisible();

  // Three wrong answers in one topic, a problem solved with its solution open,
  // a failing problem and a due review.
  const pointers = QUIZ.filter((q) => q.topic === 'pointers').slice(0, 3);
  await page.evaluate(([key, ids, hints]) => {
    const s = JSON.parse(localStorage.getItem(key));
    const at = new Date().toISOString();
    s.quiz = Object.fromEntries(ids.map((id) => [id, { correct: false, last: false, at }]));
    s.review = { [ids[0]]: { step: 0, due: Date.now() - 1000 } };
    s.hints = { bit_ops: hints + 1 };
    s.results = { ring_buffer: { exercise: 'ring_buffer', passed: false, code: 'x', version: 1, at } };
    localStorage.setItem(key, JSON.stringify(s));
  }, [KEY, pointers.map((q) => q.id), HINTS.bit_ops.hints.length]);
  await page.reload();
  await expect(page.locator('#focus-button-meta')).toHaveText('4 things to work on');
  await expect(page.locator('#focus-empty')).toBeHidden();
  await expect(page.locator('.focus-review li')).toHaveCount(1);
  await expect(page.locator('.focus-topics li')).toContainText('Pointers and arrays');
  await expect(page.locator('.focus-topics li')).toContainText('0 of 3 right on the last try');
  await expect(page.locator('.focus-problems li')).toHaveCount(2);
  await expect(page.locator('.focus-problems')).toContainText('model solution opened');
  await expect(page.locator('.focus-problems')).toContainText('checks still failing');

  await page.locator('.focus-topics li .text-button').first().click();
  await expect(page.locator('#quiz-panel')).toBeVisible();
  await expect(page.locator('#exercise-title')).toHaveText('Pointers and arrays');
});

test('the shortcuts dialog opens with ? and closes with Escape', async ({ page }) => {
  await fresh(page);
  await page.locator('.problem-item[data-exercise="bit_ops"]').click();
  await page.keyboard.press('?');
  const dialog = page.locator('#shortcuts-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Run the checks');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  // Typing ? in the editor types it instead.
  await page.locator('#code-editor').click();
  await page.keyboard.press('?');
  await expect(dialog).toBeHidden();
  await page.locator('#shortcuts-button').click();
  await expect(dialog).toBeVisible();
  await page.locator('#shortcuts-close').click();
  await expect(dialog).toBeHidden();
});

test('the skip link moves focus to the workspace', async ({ page }) => {
  await fresh(page);
  await page.keyboard.press('Tab');
  const skip = page.locator('.skip-link');
  await expect(skip).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#workspace')).toBeFocused();
});
