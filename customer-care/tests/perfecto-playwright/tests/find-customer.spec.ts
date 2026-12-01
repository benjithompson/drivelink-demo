import { test, expect } from '../fixtures';

// Baseline data of every environment (ARCHITECTURE.md section 9): the same as the Perfecto AI scenario care-01.
const AGENT = { email: 'agent@drivelink.test', password: 'care-demo', name: 'Casey Morgan' };
const CUSTOMER = { name: 'Alex Rivera', email: 'alex.rivera@drivelink.test', vin: 'DLEV26AURA0000101', model: 'Aurora' };

test('agent signs in, finds the customer by email and opens the Customer 360', async ({ page, step }) => {
  await step('Open the Care Console on the sign-in page', async () => {
    await page.goto('');
    const signOut = page.getByRole('button', { name: 'Sign out' });
    if (await signOut.isVisible()) await signOut.click();
    await expect(page.getByRole('heading', { name: 'Agent sign-in' })).toBeVisible();
  });

  await step('Sign in as the agent', async () => {
    await page.getByLabel('Email').fill(AGENT.email);
    await page.getByLabel('Password').fill(AGENT.password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('button', { name: 'Search' })).toBeVisible();
    await expect(page.getByText(AGENT.name).first()).toBeVisible();
  });

  await step('Search the customer by email', async () => {
    await page.getByRole('searchbox').fill(CUSTOMER.email);
    await page.getByRole('button', { name: 'Search' }).click();
    // Classic shows a table, next shows a list. Both have the accessible name "Search results".
    const results = page
      .getByRole('table', { name: 'Search results' })
      .or(page.getByRole('list', { name: 'Search results' }));
    await expect(results).toContainText(CUSTOMER.email);
    await expect(results.getByRole('link', { name: CUSTOMER.name })).toHaveCount(1);
  });

  await step('Open the Customer 360', async () => {
    await page.getByRole('link', { name: CUSTOMER.name }).click();
    await expect(page.getByRole('heading', { name: CUSTOMER.name, level: 1 })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(CUSTOMER.vin).first()).toBeVisible();
    await expect(page.getByText(CUSTOMER.model).first()).toBeVisible();
  });

  await step('Sign out', async () => {
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByRole('heading', { name: 'Agent sign-in' })).toBeVisible();
  });
});
