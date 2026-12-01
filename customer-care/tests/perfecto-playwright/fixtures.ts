import { test as base, chromium, type Browser, type Page } from '@playwright/test';
import { mask, onPerfecto, perfectoSession, type PerfectoSession } from './perfecto';

/** Sends a Smart Reporting command. A reporting failure gives a warning; it does not fail the test. */
async function report(page: Page, command: string, params: object): Promise<void> {
  try {
    await page.evaluate(`perfecto:report:${command}`, JSON.stringify(params));
  } catch (e) {
    console.warn(`Smart Reporting ${command} failed: ${e instanceof Error ? e.message.split('\n')[0] : e}`);
  }
}

type Fixtures = { step: (name: string, body: () => Promise<void>) => Promise<void> };
type WorkerFixtures = { perfecto: PerfectoSession | undefined };

/**
 * On Perfecto: one remote Chrome for each worker (Perfecto docs: "Set up Playwright with Perfecto"),
 * and one Smart Reporting test for each Playwright test ("Integrate Playwright with Perfecto Smart Reporting").
 * With PERFECTO=off: the normal local Chromium of Playwright.
 */
export const test = base.extend<Fixtures, WorkerFixtures>({
  perfecto: [async ({}, use) => use(onPerfecto ? perfectoSession() : undefined), { scope: 'worker' }],

  browser: [
    async ({ perfecto, playwright }, use) => {
      if (!perfecto) {
        const local: Browser = await playwright.chromium.launch();
        await use(local);
        await local.close();
        return;
      }
      let remote: Browser;
      try {
        remote = await chromium.connect(perfecto.endpoint, { timeout: 180_000 });
      } catch (e) {
        // The error text can hold the endpoint, and the endpoint holds the token.
        throw new Error(mask(e instanceof Error ? e.message : String(e), perfecto.token));
      }
      try {
        await use(remote);
      } finally {
        await remote.close();
      }
    },
    { scope: 'worker', timeout: 240_000 },
  ],

  page: async ({ page, perfecto }, use, testInfo) => {
    if (perfecto) {
      await report(page, 'testStart', {
        name: `${testInfo.title} (${testInfo.project.name})`,
        tags: ['care-console', 'playwright', testInfo.project.name],
        jobName: perfecto.job.name,
        jobNumber: perfecto.job.number,
        projectName: 'DriveLink Care Console',
        projectVersion: testInfo.project.name,
      });
    }
    await use(page);
    if (perfecto) {
      const success = testInfo.status === testInfo.expectedStatus;
      await report(page, 'testEnd', {
        success,
        ...(success ? {} : { failureDescription: (testInfo.error?.message || 'failed').split('\n')[0].slice(0, 500) }),
      });
    }
  },

  /** A Playwright step that is also a Smart Reporting step on Perfecto. */
  step: async ({ page, perfecto }, use) => {
    await use(async (name, body) => {
      await base.step(name, async () => {
        if (perfecto) await report(page, 'stepStart', { name });
        await body();
        if (perfecto) await report(page, 'stepEnd', { message: name });
      });
    });
  },
});

export { expect } from '@playwright/test';
