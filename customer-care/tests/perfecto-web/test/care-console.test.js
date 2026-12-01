// Functional tests of the Care Console (ARCHITECTURE.md section 9: new `agent` + `ev-owner` pack per run).
// The tests run in order in one browser session. Each test is one Smart Reporting test on Perfecto.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { By } from 'selenium-webdriver';
import { CareConsole, tid } from '../lib/console-page.js';
import { loadSettings, mask } from '../lib/config.js';
import { openBrowser } from '../lib/driver.js';
import { SmartReporting } from '../lib/reporting.js';
import { evOwnerOf, packUsers, TestDataClient } from '../lib/test-data-client.js';

const ARTIFACTS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'artifacts');

describe('Care Console', function () {
  const s = loadSettings();
  const tdm = new TestDataClient({ baseUrl: s.testDataUrl, key: s.testDataKey });
  const packs = [];
  let driver;
  let page;
  let report;
  let agent;
  let customer;
  let shownName;

  before(async function () {
    this.timeout(180_000);
    const label = `care-console-web ${new Date().toISOString()}`;
    const [agentPack, evPack] = await Promise.all([tdm.createPack('agent', { label }), tdm.createPack('ev-owner', { label })]);
    packs.push(agentPack, evPack);
    agent = packUsers(agentPack)[0];
    assert.ok(agent?.email && agent?.password, `Pack ${agentPack.packId}: no agent credentials in the manifest.`);
    customer = await evOwnerOf(tdm, evPack);
    console.log(`    data packs: agent ${agentPack.packId}, ev-owner ${evPack.packId} (VIN ${customer.vin})`);
    driver = await openBrowser(s);
    page = new CareConsole(driver, s.careUrl);
    report = new SmartReporting(driver, s.perfecto);
  });

  after(async function () {
    this.timeout(120_000);
    if (driver) await driver.quit().catch(() => {});
    // Teardown of every pack, also after a failure.
    const results = await Promise.allSettled(packs.map((p) => tdm.deletePack(p.packId)));
    results.forEach((r, i) => {
      if (r.status === 'rejected') console.warn(`    teardown of ${packs[i].packId} failed: ${r.reason.message}`);
    });
  });

  beforeEach(async function () {
    await report?.testStart(this.currentTest.title, ['care-console']);
  });

  afterEach(async function () {
    const t = this.currentTest;
    const passed = t.state === 'passed';
    await report?.testEnd(passed, t.err ? mask(t.err.message, s.token) : undefined);
    if (!passed && driver && !s.perfecto) {
      mkdirSync(ARTIFACTS, { recursive: true });
      const file = path.join(ARTIFACTS, `${t.title.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.png`);
      writeFileSync(file, await driver.takeScreenshot(), 'base64');
      console.log(`    screenshot: ${file}`);
    }
  });

  it('agent signs in', async () => {
    await page.open('#/signin', 'scenario='); // "scenario=" clears an old scenario of this browser session
    await page.visible(tid('env-badge'));
    await page.signIn(agent.email, agent.password);
    const name = await page.text(tid('agent-name'), /\S/);
    if (agent.name) assert.equal(name, agent.name);
    await page.visible(tid('search-input'));
  });

  it('searches the customer by email', async () => {
    await page.search(customer.email);
    const row = await page.visible(By.css(`[data-testid="search-result-row"]${customer.userId ? `[data-user-id="${customer.userId}"]` : ''}`));
    assert.equal(await row.findElement(tid('search-result-email')).getText(), customer.email);
    shownName = (await row.findElement(tid('search-result-link')).getText()).trim();
    if (customer.name) assert.equal(shownName, customer.name);
    customer.userId = customer.userId || (await row.getAttribute('data-user-id'));
  });

  it('searches the customer by VIN', async () => {
    await page.search(customer.vin);
    const row = await page.visible(By.css(`[data-testid="search-result-row"][data-user-id="${customer.userId}"]`));
    assert.equal(await row.findElement(tid('search-result-vin')).getText(), customer.vin);
    await page.click(By.css(`[data-testid="search-result-row"][data-user-id="${customer.userId}"] [data-testid="search-result-link"]`));
  });

  it('Customer 360 shows the name, the CRM tier and the VIN', async () => {
    await page.text(tid('customer-name'), shownName || customer.name);
    const tier = await page.text(tid('crm-tier'), /^[A-Z]+$/);
    if (customer.tier) assert.equal(tier, customer.tier);
    await page.visible(By.css(`[data-testid="vehicle-row"][data-vin="${customer.vin}"]`));
    await page.text(tid('vehicle-panel-vin'), customer.vin);
  });

  it('Unlock makes the car Unlocked, then Lock makes it Locked', async () => {
    await page.click(tid('cmd-unlock'));
    await page.text(tid('cmd-status'), /Succeeded|Failed/, 60_000);
    await page.text(tid('status-locked'), 'Unlocked', 30_000);
    await page.click(tid('cmd-lock'), 30_000);
    await page.text(tid('cmd-status'), /Succeeded|Failed/, 60_000);
    await page.text(tid('status-locked'), 'Locked', 30_000);
    assert.equal(await (await driver.findElement(tid('cmd-progress'))).getAttribute('data-status'), 'SUCCEEDED');
  });

  it('changes the AC charge limit to 70 % and keeps it after a reload', async () => {
    await page.select(tid('charge-ac-select'), '70');
    await page.click(tid('charge-save'));
    await page.text(tid('charge-result'), /AC 70 %/);
    await driver.navigate().refresh();
    await page.text(tid('vehicle-panel-vin'), customer.vin);
    await page.until(async () => (await driver.findElement(tid('charge-ac-select')).getAttribute('value')) === '70', 20_000, 'AC limit is not 70 after reload');
    await page.text(tid('charge-current'), /AC 70 %/);
  });

  it('books a service and sees CONFIRMED', async () => {
    const dealer = await page.visible(By.css('[data-testid="book-dealer"] option:not([value=""])'));
    await page.select(tid('book-dealer'), await dealer.getAttribute('value'));
    await page.type(tid('book-notes'), `Web test ${packs[1].packId}: rattle in the rear door.`);
    await page.click(tid('book-submit'));
    await page.text(tid('book-result-status'), 'Confirmed', 60_000);
    const requestId = (await page.text(tid('book-result'), /srq-|Service request/)).match(/Service request (\S+):/)?.[1];
    const row = requestId ? By.css(`[data-testid="service-request-row"][data-request-id="${requestId}"]`) : By.css('[data-testid="service-request-row"][data-status="CONFIRMED"]');
    const el = await page.visible(row);
    assert.equal(await el.getAttribute('data-status'), 'CONFIRMED');
  });

  it('logs a CRM case and sees it in the list', async () => {
    const subject = `Web test ${packs[1].packId} ${Date.now()}`;
    await page.type(tid('case-subject-input'), subject);
    await page.type(tid('case-description-input'), 'Logged by the Care Console web tests.');
    await page.click(tid('case-submit'));
    await page.text(tid('case-result'), /logged/);
    await page.until(
      async () => {
        for (const cell of await driver.findElements(tid('case-subject'))) if ((await cell.getText()).trim() === subject) return true;
        return false;
      },
      20_000,
      `No CRM case "${subject}" in the list`,
    );
  });

  it('shows "CRM unavailable" inline when the CRM fails (scenario crm-unavailable)', async () => {
    await page.open(`#/customers/${encodeURIComponent(customer.userId)}`, 'scenario=crm-unavailable');
    await page.text(tid('crm-error'), /CRM unavailable/, 30_000);
    await page.visible(tid('partial-banner'));
    await page.text(tid('customer-name'), shownName || customer.name);
    await page.visible(By.css(`[data-testid="vehicle-row"][data-vin="${customer.vin}"]`));
    await page.open(`#/customers/${encodeURIComponent(customer.userId)}`, 'scenario=');
    await page.text(tid('crm-tier'), /^[A-Z]+$/);
  });

  it('lists the agent actions in the activity log', async () => {
    await page.click(tid('nav-activity'));
    await page.visible(tid('activity-table'));
    const actions = await Promise.all((await driver.findElements(tid('activity-row'))).map((r) => r.getAttribute('data-action')));
    for (const a of ['SIGN_IN', 'COMMAND_UNLOCK', 'COMMAND_LOCK', 'CHARGE_LIMITS', 'BOOK_SERVICE', 'LOG_CASE']) assert.ok(actions.includes(a), `${a} not in ${actions.join(', ')}`);
  });
});
