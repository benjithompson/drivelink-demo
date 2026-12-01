// Page helpers for the Care Console. All locators use data-testid (see customer-care/care-bff/README.md).
import { By, error, Key, until } from 'selenium-webdriver';

export const tid = (id, extra = '') => By.css(`[data-testid="${id}"]${extra}`);

export class CareConsole {
  constructor(driver, careUrl) {
    this.driver = driver;
    this.careUrl = careUrl;
  }

  /** URL of the console with an optional query (for example scenario=) and a hash route. */
  url(hash = '', query = '') {
    const u = new URL(this.careUrl);
    u.search = query;
    u.hash = hash;
    return u.toString();
  }

  open(hash = '', query = '') {
    return this.driver.get(this.url(hash, query));
  }

  async visible(locator, timeout = 20_000) {
    const el = await this.driver.wait(until.elementLocated(locator), timeout, `Not found: ${locator}`);
    await this.driver.wait(until.elementIsVisible(el), timeout, `Not visible: ${locator}`);
    return el;
  }

  /** Waits until fn() returns a truthy value. Re-reads the DOM each time; a re-render is not an error. */
  async until(fn, timeout, message) {
    return this.driver.wait(
      async () => {
        try {
          return await fn();
        } catch (err) {
          if (err instanceof error.StaleElementReferenceError || err instanceof error.NoSuchElementError) return false;
          throw err;
        }
      },
      timeout,
      message,
    );
  }

  /** Waits until the text of the element is `expected` (string) or matches it (RegExp). Returns the text. */
  async text(locator, expected, timeout = 20_000) {
    let last = '';
    await this.until(
      async () => {
        last = (await this.driver.findElement(locator).getText()).trim();
        return expected instanceof RegExp ? expected.test(last) : last === expected;
      },
      timeout,
      `${locator}: expected ${expected}`,
    ).catch((err) => {
      err.message = `${err.message}; last text "${last}"`;
      throw err;
    });
    return last;
  }

  async click(locator, timeout = 20_000) {
    const el = await this.visible(locator, timeout);
    await this.driver.wait(until.elementIsEnabled(el), timeout, `Not enabled: ${locator}`);
    await this.driver.executeScript('arguments[0].scrollIntoView({block: "center"})', el);
    await el.click();
  }

  async type(locator, value) {
    const el = await this.visible(locator);
    await el.clear();
    await el.sendKeys(value);
    return el;
  }

  async signIn(email, password) {
    await this.type(tid('signin-email'), email);
    await this.type(tid('signin-password'), password);
    await this.click(tid('signin-submit'));
    await this.visible(tid('agent-name'));
  }

  async search(q) {
    await this.click(tid('nav-search'));
    await this.visible(tid('search-hint')); // the empty search page is on the screen; no re-render is pending
    const input = await this.type(tid('search-input'), q);
    await input.sendKeys(Key.ENTER);
    await this.text(tid('search-summary'), new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'));
  }

  /** Selects an <option> by value and fires the change event (a real click on the option). */
  async select(locator, value) {
    const sel = await this.visible(locator);
    await sel.findElement(By.css(`option[value="${value}"]`)).click();
  }
}
