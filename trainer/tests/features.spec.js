/* STAR stories, the mistake notebook, flashcards, the progress report and
   the skip link. */
import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { BEHAVIOURAL } from '../behavioural.js';
import { QUIZ } from '../quiz.js';
import { PROBLEMS } from '../problems.js';
import { EXAMPLES } from '../examples.js';
import { fresh, seed, stored } from './helpers.js';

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

test('the mistake notebook collects wrong answers and failing problems', async ({ page }) => {
  await fresh(page);
  const at = new Date().toISOString();
  const [wrong, right] = QUIZ;
  await seed(page, {
    view: 'dashboard',
    quiz: { [wrong.id]: { correct: false, last: false, at }, [right.id]: { correct: true, last: true, at } },
    results: { ring_buffer: { exercise: 'ring_buffer', passed: false, code: 'x', version: 1, at } },
  });
  await expect(page.locator('#mistakes-count')).toHaveText('2');
  await page.locator('#mistakes-button').click();
  await expect(page.locator('.mistake')).toHaveCount(2);
  const quizCard = page.locator(`.mistake[data-key="q:${wrong.id}"]`);
  await expect(quizCard.locator('.mistake-answer')).toContainText('Right answer');
  await quizCard.locator('textarea').fill('Mixed up the two rules');
  expect((await stored(page)).mistakeNotes[`q:${wrong.id}`].note).toBe('Mixed up the two rules');

  await page.locator('.mistakes-filter [data-filter="problem"]').click();
  await expect(page.locator('.mistake')).toHaveCount(1);
  await page.locator('.mistakes-filter [data-filter="all"]').click();

  await page.locator(`.mistake[data-key="p:ring_buffer"] .text-button`, { hasText: 'Mark as understood' }).click();
  await expect(page.locator('#mistakes-count')).toHaveText('1');

  await page.locator('#mistakes-practise').click();
  await expect(page.locator('#quiz-panel')).toBeVisible();
  await expect(page.locator('#quiz-position')).toContainText('1 of 1');
});

test('flashcards: turn a card, rate it, and it is scheduled', async ({ page }) => {
  await fresh(page);
  await page.locator('#cards-button').click();
  await page.locator('#cards-start-due').click();
  await expect(page.locator('#cards-card')).toBeVisible();
  await expect(page.locator('#cards-back')).toBeHidden();
  await expect(page.locator('#cards-position')).toContainText('Card 1 of 20');
  await page.keyboard.press(' ');
  await expect(page.locator('#cards-back')).toBeVisible();
  await page.keyboard.press('2');
  await expect(page.locator('#cards-position')).toContainText('Card 2 of 20');
  const cards = Object.values((await stored(page)).cards);
  expect(cards).toHaveLength(1);
  expect(cards[0].box).toBe(1);
});

test('the progress report draws its charts and exports a CSV', async ({ page }) => {
  await fresh(page);
  await page.locator('#report-button').click();
  await expect(page.locator('#report-panel')).toBeVisible();
  await expect(page.locator('.report-tile')).toHaveCount(6);
  await expect(page.locator('.compare-tile')).toHaveCount(4);
  await expect(page.locator('.chart-card')).toHaveCount(9);
  await expect(page.locator('.heat-cells .cell').first()).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#report-csv').click()]);
  const lines = (await readFile(await download.path(), 'utf8')).trim().split(/\r?\n/);
  expect(lines[0]).toContain('id,title,topic,difficulty,status');
  expect(lines).toHaveLength(PROBLEMS.length + 1);
});

test('the skip link moves focus to the content', async ({ page }) => {
  await fresh(page);
  await page.keyboard.press('Tab');
  const skip = page.locator('.skip-link');
  await expect(skip).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#main-content')).toBeFocused();
});

test('the sidebar collapses to icons, keeps its labels for screen readers, and stays collapsed', async ({ page }) => {
  await fresh(page);
  const toggle = page.locator('#nav-collapse');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await toggle.click();
  await expect(page.locator('html')).toHaveAttribute('data-nav', 'collapsed');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('button', { name: 'Progress report', exact: true })).toBeVisible();
  expect((await page.locator('.sidenav').boundingBox()).width).toBeLessThan(100);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-nav', 'collapsed');
  await page.locator('#nav-collapse').click();
  await expect(page.locator('html')).not.toHaveAttribute('data-nav', 'collapsed');
});

test('the study guide lists its sections and jumps to them', async ({ page }) => {
  await fresh(page);
  await page.locator('#quiz-button').click();
  await page.locator('.quiz-topic[data-quiz="c_compiler"]').click();
  const links = page.locator('#guide-toc .guide-toc-link');
  // one link per section, plus one for the worked examples
  await expect(links).toHaveCount(await page.locator('#guide-sections .guide-section').count() + 1);
  await links.nth(2).click();
  await expect(page.locator('#guide-s3')).toBeInViewport();
});

test('study guides show worked examples that run in the sandbox', async ({ page }) => {
  await fresh(page);
  await page.locator('#quiz-button').click();
  await page.locator('.quiz-topic[data-quiz="pointers"]').click();
  const examples = page.locator('#guide-examples .example');
  await expect(examples).toHaveCount(EXAMPLES.pointers.length);
  await expect(page.locator('#guide-toc .guide-toc-link').last()).toHaveText('Examples you can run');
  const first = EXAMPLES.pointers[0];
  await expect(examples.first().locator('.example-code')).toContainText(first.code.split(/\r?\n/).find((l) => l.includes('main')).trim());
  await examples.first().locator('.text-button', { hasText: 'Open in sandbox' }).click();
  await expect(page.locator('#sandbox-panel')).toBeVisible();
  await expect(page.locator('#sandbox-output')).toHaveText(first.prints);
});
