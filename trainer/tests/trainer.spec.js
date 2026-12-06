/* End-to-end tests of the main paths through the trainer: solving a problem,
   compiler errors, hints and model answers, Smart review, the mock test, the
   sandbox, themes and backups. Each test starts from empty progress. */
import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { HINTS } from '../hints.js';
import { QUIZ } from '../quiz.js';
import { PROBLEMS } from '../problems.js';
import { fresh, seed, KEY, stored, openProblem, setCode, runChecks, dayKey } from './helpers.js';

const errors = [];
test.beforeEach(async ({ page }) => {
  errors.length = 0;
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('dialog', (d) => d.accept());
});
test.afterEach(() => expect(errors).toEqual([]));

test('a first visit opens the welcome page, later visits the dashboard', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#welcome-panel')).toBeVisible();
  await page.locator('.welcome-path[data-path="problems"]').click();
  await expect(page.locator('#exercise-panel')).toBeVisible();
  await fresh(page);
  await expect(page.locator('#dashboard-panel')).toBeVisible();
  await expect(page.locator('.path-card')).toHaveCount(new Set(PROBLEMS.map((p) => p.topic)).size);
});

test('solve a problem: the starter fails, the model solution passes', async ({ page }) => {
  await fresh(page);
  await openProblem(page, 'bit_ops');
  await expect(page.locator('#progress-count')).toHaveText(`0 / ${PROBLEMS.length}`);
  await runChecks(page);
  await expect(page.locator('#result-title')).toHaveText('Some checks failed');
  await setCode(page, HINTS.bit_ops.solution);
  await runChecks(page);
  await expect(page.locator('#result-title')).toHaveText('All checks passed');
  await expect(page.locator('#progress-count')).toHaveText(`1 / ${PROBLEMS.length}`);
  await expect(page.locator('.problem-item[data-exercise="bit_ops"] .problem-state')).toHaveText('Solved');
  // The draft survives a reload.
  await page.reload();
  await expect(page.locator('#progress-count')).toHaveText(`1 / ${PROBLEMS.length}`);
});

test('compiler errors are marked in the editor and link to their line', async ({ page }) => {
  await fresh(page);
  await openProblem(page, 'bit_ops');
  await page.locator('#code-editor').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('\nint broken(void) { return x; ');
  await runChecks(page, { keyboard: true });
  await expect(page.locator('#result-title')).toHaveText('Compilation failed');
  const marks = page.locator('#exercise-panel .cm-gutterElement.cm-line-error');
  await expect(marks).toHaveCount(1);
  const link = page.locator('#result-output .diag-link').first();
  const line = (await link.textContent()).split(':')[1];
  await link.click();
  await expect(page.locator('#exercise-panel .cm-activeLineGutter')).toHaveText(line);
  await page.keyboard.type(' ');
  await expect(marks).toHaveCount(0);
});

test('hints, the model solution and follow-up answers', async ({ page }) => {
  await fresh(page);
  await openProblem(page, 'ring_buffer');
  for (let i = 1; i <= HINTS.ring_buffer.hints.length; i++) {
    await page.locator('#hint-button').click();
    await expect(page.locator('#hint-list li')).toHaveCount(i);
  }
  await page.locator('#solution-button').click();
  await expect(page.locator('#solution-code')).toHaveText(HINTS.ring_buffer.solution);
  const answer = page.locator('#followups details').first();
  await expect(answer.locator('div')).toBeHidden();
  await answer.locator('summary').click();
  await expect(answer.locator('div')).toBeVisible();
});

test('a missed quiz question comes back in Smart review', async ({ page }) => {
  await fresh(page);
  await page.locator('#quiz-button').click();
  await page.locator('.quiz-topic[data-quiz="c_compiler"]').click();
  await page.locator('#guide-start').click();
  const first = QUIZ.find((q) => q.topic === 'c_compiler');
  const wrong = first.answer === 0 ? 1 : 0;
  await page.locator('#quiz-options .quiz-option').nth(wrong).click();
  await page.locator('#quiz-check').click();
  await expect(page.locator('#quiz-verdict')).toContainText('Not quite');
  const item = (await stored(page)).srs[`q:${first.id}`];
  expect(item.box).toBe(0);
  expect(item.due).toBe(dayKey(1));

  // Make it due today, then answer it right: it moves up a box.
  const s = await stored(page);
  s.srs[`q:${first.id}`].due = dayKey(0);
  await seed(page, { ...s, view: 'dashboard' });
  await expect(page.locator('#review-badge')).toHaveText('1');
  await page.locator('#review-button').click();
  await page.locator('#review-start-questions').click();
  await page.keyboard.press(String(first.answer + 1));
  await page.keyboard.press('Enter');
  await expect(page.locator('#quiz-verdict')).toHaveText('✓ Correct');
  expect((await stored(page)).srs[`q:${first.id}`].box).toBe(1);
});

test('mock test: hints and answers hidden, scored on submit', async ({ page }) => {
  await fresh(page);
  await page.locator('#mock-button').click();
  await page.locator('#mock-start').click();
  await expect(page.locator('#mock-questions > li')).toHaveCount(10);
  const mock = (await stored(page)).mock;
  await page.locator('#mock-questions > li').first().locator('.quiz-option').first().click();
  await page.locator('#mock-problems .next-button').first().click();
  await expect(page.locator('#mock-banner')).toBeVisible();
  await expect(page.locator('#hints')).toBeHidden();
  await expect(page.locator('#followups details')).toHaveCount(0);
  await expect(page.locator('#timer-button')).toBeHidden();
  await page.locator('#mock-banner-back').click();
  await page.locator('#mock-submit').click();
  await expect(page.locator('#mock-result')).toBeVisible();
  await expect(page.locator('#mock-score')).toHaveText(/^\d+%$/);
  const after = await stored(page);
  expect(after.mock).toBeUndefined();
  expect(after.mockHistory).toHaveLength(1);
  expect(after.mockHistory[0].problems).toEqual(mock.problems);
});

test('sandbox runs code with stdin and shares it by link', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await fresh(page);
  await page.locator('#sandbox-button').click();
  await setCode(page, '#include <stdio.h>\nint main(void) {\n    int a = 0;\n    if (scanf("%d", &a) != 1) return 1;\n    printf("twice: %d\\n", 2 * a);\n    return 0;\n}\n', '#sandbox-editor');
  await page.locator('#sandbox-stdin').fill('21');
  await page.locator('#sandbox-run').click();
  await expect(page.locator('#sandbox-output')).toHaveText('twice: 42\n');
  await expect(page.locator('#sandbox-meta')).toContainText('exited with code 0');

  await page.locator('#sandbox-share').click();
  await expect(page.locator('#sandbox-hint')).toContainText('Link copied');
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link).toContain('#sandbox=');
  const other = await context.newPage();
  await other.goto(link);
  await expect(other.locator('#sandbox-panel')).toBeVisible();
  await expect(other.locator('#sandbox-stdin')).toHaveValue('21');
  await expect(other.locator('#sandbox-panel .cm-content')).toContainText('twice: %d');
});

test('search finds a problem and opens it', async ({ page }) => {
  await fresh(page);
  await page.keyboard.press('Control+k');
  await expect(page.locator('#search-input')).toBeFocused();
  await page.keyboard.type('memmove');
  await expect(page.locator('#search-results li').first()).toContainText('memmove');
  await page.keyboard.press('Enter');
  await expect(page.locator('#exercise-title')).toContainText('memmove');
});

test('theme cycles system, light, dark and is remembered', async ({ page }) => {
  await fresh(page);
  const toggle = page.locator('#theme-toggle');
  await expect(toggle).toContainText('system');
  await toggle.click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await toggle.click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('progress exports to a file and imports back', async ({ page }) => {
  await fresh(page);
  await seed(page, { code: { bit_ops: '/* mine */' }, quiz: { [QUIZ[0].id]: { correct: true, last: true, at: new Date().toISOString() } } });
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#export-button').click()]);
  const backup = JSON.parse(await readFile(await download.path(), 'utf8'));
  expect(backup.app).toBe('embedded-c-trainer');
  expect(backup.progress.code.bit_ops).toBe('/* mine */');

  await page.evaluate((key) => localStorage.setItem(key, '{}'), KEY);
  await page.reload();
  // Importing reloads the page.
  await Promise.all([
    page.waitForEvent('load'),
    page.locator('#import-file').setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) }),
  ]);
  expect((await stored(page)).code.bit_ops).toBe('/* mine */');
  await expect(page.locator('#progress-count')).toBeVisible();
});
