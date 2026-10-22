// sites/directory/tests/a11y.spec.ts
import { test, expect } from '@playwright/test';

// Use Axe-core with Playwright
import { injectAxe, getViolations } from 'axe-playwright';

const baseURL = 'http://localhost:3000'; // Update if dev server runs on another port

// Helper to run axe against a page
async function runAxe(page: any) {
  await injectAxe(page);
  return getViolations(page);
}

test.describe('Accessibility', () => {
  test.setTimeout(120_000);

  test('Home page should be accessible', async ({ page }) => {
    await page.goto(`${baseURL}`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    const result = await runAxe(page);
    expect(result).toHaveLength(0);
  });

  test('Business not-found fallback should be accessible', async ({ page }) => {
    // Deterministic without a live Supabase project; real business fixtures belong in integration CI.
    const businessId = 'test-id';
    await page.goto(`${baseURL}/business/${businessId}`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    const result = await runAxe(page);
    expect(result).toHaveLength(0);
  });
});
