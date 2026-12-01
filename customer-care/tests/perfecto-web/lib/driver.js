// WebDriver session: a Perfecto desktop browser, or local Chrome (PERFECTO=off, Selenium Manager finds the driver).
import { Builder } from 'selenium-webdriver';
import chrome from 'selenium-webdriver/chrome.js';
import { mask } from './config.js';

export const SCRIPT_NAME = 'Care Console web tests';

/** The capabilities of a Perfecto desktop session (Chrome latest on Windows 11 by default). */
export function perfectoCapabilities(s) {
  const options = {
    securityToken: s.token,
    platformName: s.platformName,
    platformVersion: s.platformVersion,
    browserName: s.browserName,
    browserVersion: s.browserVersion,
    resolution: s.resolution,
    location: s.location,
    scriptName: SCRIPT_NAME,
    'report.tags': 'customer-care,care-console,selenium',
  };
  if (s.jobName) options['report.jobName'] = s.jobName;
  if (s.jobNumber && /^\d+$/.test(String(s.jobNumber))) options['report.jobNumber'] = Number(s.jobNumber);
  if (s.branch) options['report.jobBranch'] = s.branch;
  return { browserName: s.browserName, 'perfecto:options': options };
}

export async function openBrowser(s) {
  if (s.perfecto) {
    const url = `https://${s.cloud}.perfectomobile.com/nexperience/perfectomobile/wd/hub`;
    try {
      const driver = await new Builder().usingServer(url).withCapabilities(perfectoCapabilities(s)).build();
      await driver.manage().setTimeouts({ implicit: 0, pageLoad: 60_000, script: 30_000 });
      return driver;
    } catch (err) {
      throw new Error(`Perfecto session failed: ${mask(err.message, s.token)}`);
    }
  }
  const options = new chrome.Options().addArguments('--window-size=1440,1000', '--lang=en-US');
  if (s.headless) options.addArguments('--headless=new');
  // An old chromedriver on the PATH must not win: Selenium Manager gets the driver that fits the installed Chrome.
  // CHROMEDRIVER_PATH selects a driver explicitly.
  process.env.SE_SKIP_DRIVER_IN_PATH ??= 'true';
  const builder = new Builder().forBrowser('chrome').setChromeOptions(options);
  if (process.env.CHROMEDRIVER_PATH) builder.setChromeService(new chrome.ServiceBuilder(process.env.CHROMEDRIVER_PATH));
  const driver = await builder.build();
  await driver.manage().setTimeouts({ implicit: 0, pageLoad: 30_000, script: 30_000 });
  return driver;
}
