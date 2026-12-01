// Perfecto Smart Reporting through the WebDriver session: the same "mobile:test:start" / "mobile:test:end"
// commands that the Reportium SDK sends. Only on Perfecto; a reporting failure never fails a test.

export class SmartReporting {
  constructor(driver, enabled) {
    this.driver = driver;
    this.enabled = enabled;
  }

  async #exec(command, params) {
    if (!this.enabled) return;
    try {
      await this.driver.executeScript(command, params);
    } catch (err) {
      console.warn(`Smart Reporting: ${command} failed: ${err.message.split('\n')[0]}`);
    }
  }

  testStart(name, tags = []) {
    return this.#exec('mobile:test:start', { name, tags });
  }

  step(name) {
    return this.#exec('mobile:step:start', { name });
  }

  testEnd(passed, failureDescription) {
    return this.#exec('mobile:test:end', passed ? { success: true } : { success: false, failureDescription: String(failureDescription || 'Test failed').slice(0, 1000) });
  }
}
