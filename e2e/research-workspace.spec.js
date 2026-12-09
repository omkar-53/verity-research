import { test, expect } from '@playwright/test';

test('a short claim is rejected before a research plan is requested', async ({ page }) => {
  await page.goto('/#new');
  await expect(page.getByRole('heading', { name: 'New investigation' })).toBeVisible();

  await page.getByLabel('What claim would you like to investigate?').fill('Short');
  await page.getByRole('button', { name: 'Review research plan' }).click();

  await expect(page.getByRole('alert')).toContainText('at least 12 characters');
});

test('the workspace opens the research library from the sidebar', async ({ page }) => {
  await page.goto('/#new');
  await page.getByRole('link', { name: 'Research library' }).click();

  await expect(page).toHaveURL(/#library$/);
  await expect(page.getByRole('heading', { name: 'Research library' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Search investigations' })).toBeVisible();
});
