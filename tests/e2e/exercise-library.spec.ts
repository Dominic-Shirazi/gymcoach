import { test, expect } from '@playwright/test';

// The exercise library page: browse, then add an exercise to the catalog.

// Dedicated client IP so the UI signup has its own register rate limit bucket.
test.use({ extraHTTPHeaders: { 'x-forwarded-for': '10.111.60.17' } });

test('browses the library and adds a stretch to the catalog', async ({ page }) => {
  await page.goto('/signup');
  await page.getByLabel('Name').fill('Library E2E');
  await page.getByLabel('Email').fill(`e2e-library-${Date.now()}@test.dev`);
  await page.getByLabel('Password').fill('supersecret');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL('/');

  await page.goto('/exercises');
  await page.getByRole('link', { name: 'Browse the library' }).click();
  await expect(page.getByRole('heading', { name: 'Exercise library' })).toBeVisible();
  await page.getByLabel('Search the library by name').fill('90/90 hamstring');
  const card = page.getByRole('listitem').filter({ hasText: '90/90 Hamstring' }).first();
  await card.getByRole('button', { name: 'Add' }).click();
  await expect(card.getByText('In your catalog')).toBeVisible();

  await page.goto('/exercises');
  await expect(page.getByText('90/90 Hamstring')).toBeVisible();
});
