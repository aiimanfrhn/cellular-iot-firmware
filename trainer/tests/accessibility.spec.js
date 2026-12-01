/* Automated accessibility checks (axe-core, WCAG 2.1 A and AA) on each view,
   in the light and the dark theme. Automated checks catch only part of what
   matters, such as contrast, names and roles; keyboard use is tested too. */
import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { fresh } from './helpers.js';

const VIEWS = {
  problem: async (page) => page.locator('.problem-item[data-exercise="bit_ops"]').click(),
  quiz: async (page) => { await page.locator('#quiz-button').click(); await page.locator('#guide-start').click(); },
  guide: async (page) => page.locator('#quiz-button').click(),
  notes: async (page) => page.locator('#notes-button').click(),
  plan: async (page) => page.locator('#plan-button').click(),
  mock: async (page) => page.locator('#mock-button').click(),
  sandbox: async (page) => page.locator('#sandbox-button').click(),
  welcome: async (page) => page.locator('#welcome-button').click(),
  behavioural: async (page) => { await page.locator('#behavioural-button').click(); await page.locator('details.story summary').first().click(); },
  focus: async (page) => page.locator('#focus-button').click(),
  shortcuts: async (page) => page.locator('#shortcuts-button').click(),
};

for (const theme of ['light', 'dark']) {
  for (const [name, open] of Object.entries(VIEWS)) {
    test(`${name} view has no axe violations (${theme})`, async ({ page }) => {
      await fresh(page);
      await page.evaluate((t) => localStorage.setItem('embedded-c-trainer-theme', t), theme);
      await page.reload();
      await open(page);
      const { violations } = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      const report = violations.map((v) => `${v.id} (${v.impact}): ${v.help}\n  ${v.nodes.slice(0, 5).map((n) => n.target.join(' ')).join('\n  ')}`);
      expect(report, report.join('\n')).toEqual([]);
    });
  }
}

test('the quiz can be answered with the keyboard alone', async ({ page }) => {
  await fresh(page);
  await page.locator('#quiz-button').click();
  await page.locator('#guide-start').focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('2');
  await expect(page.locator('#quiz-options .quiz-option').nth(1)).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Enter');
  await expect(page.locator('#quiz-feedback')).toBeVisible();
});

test('the editor can be left with the keyboard', async ({ page }) => {
  await fresh(page);
  await page.locator('.problem-item[data-exercise="bit_ops"]').click();
  await page.locator('#code-editor').click();
  // Tab indents inside the editor; Escape then Tab moves focus on, as CodeMirror documents.
  await page.keyboard.press('Escape');
  await page.keyboard.press('Tab');
  const focused = await page.evaluate(() => document.activeElement.id || document.activeElement.className);
  expect(focused).not.toBe('code-editor');
});
