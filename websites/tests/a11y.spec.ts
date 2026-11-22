// sites/directory/tests/a11y.spec.ts
import { test, expect, type Page } from '@playwright/test';

// Use Axe-core with Playwright
import { injectAxe, getViolations } from 'axe-playwright';

const baseURL = 'http://localhost:3000'; // Update if dev server runs on another port

// Helper to run axe against a page
async function runAxe(page: Page) {
  await injectAxe(page);
  return getViolations(page);
}

test.describe('Accessibility', () => {
  test.setTimeout(120_000);

  test('Home page should be accessible', async ({ page }) => {
    await page.goto(`${baseURL}`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
    await expect(page.locator('main h1')).toBeVisible();
    const result = await runAxe(page);
    expect(result).toHaveLength(0);
  });

  test('Login page should be accessible', async ({ page }) => {
    await page.goto(`${baseURL}/login`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
    await expect(page.locator('main h1')).toBeVisible();
    const result = await runAxe(page);
    expect(result).toHaveLength(0);
  });

  test('Business not-found fallback should be accessible', async ({ page }) => {
    // Deterministic without a live Supabase project; real business fixtures belong in integration CI.
    const businessId = 'test-id';
    await page.goto(`${baseURL}/business/${businessId}`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
    await expect(page.locator('main h1')).toBeVisible();
    const result = await runAxe(page);
    expect(result).toHaveLength(0);
  });
});
