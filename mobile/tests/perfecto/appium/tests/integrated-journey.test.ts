import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import {
  mask, openLocalSession, openSession, perfectoSettings, Report, ROOT, uploadApk, type PerfectoSettings,
} from '../perfecto.ts';
import { gatewaySettings, PublicApi, TestDataClient, type GatewaySettings, type PackCar } from '../test-data.ts';

/**
 * Integrated journey: the app, the gateway, vehicle-service and the TSP stand-in agree.
 *
 * Before: a fresh `ev-owner` data pack (test-data-service). The app gets the gateway URL through
 * DemoConfigActivity extras. Then: sign-in with the pack customer, Home shows the pack car's
 * nickname, Unlock with the pack PIN, the public API shows locked=false, Lock again (locked=true).
 * After: the pack is deleted, also after a failure.
 *
 * Perfecto (default): PERFECTO_SECURITY_TOKEN etc. as in perfecto.ts; GATEWAY_URL must be a public URL.
 * Local: set APPIUM_URL (for example http://127.0.0.1:4723) for a local Appium server and emulator;
 * then DEVICE_GATEWAY_URL is the gateway as the emulator reaches it (http://10.0.2.2:8000).
 */

const PKG = 'com.drivelink.demo';
const CONFIG_ACTIVITY = '.DemoConfigActivity';
const SCREEN_TIMEOUT = 60_000;
const COMMAND_TIMEOUT = 75_000;

const appiumUrl = process.env.APPIUM_URL;
const local = Boolean(appiumUrl);

let gw: GatewaySettings;
let tds: TestDataClient;
let packId: string | undefined;
let car: PackCar;
let s: PerfectoSettings | undefined;
let driver: WebdriverIO.Browser | undefined;
let report: Report | undefined;
const failures: string[] = [];

/** Masks the Perfecto token, the test data key and the pack password in a message. */
function clean(text: string): string {
  let out = s ? mask(text, s.token) : text;
  for (const secret of [gw?.testDataKey, car?.password]) {
    if (secret) out = out.split(secret).join('<secret>');
  }
  return out;
}

/** An element by its Compose test tag (the app exposes test tags as resource IDs). */
const byTag = (tag: string) => driver!.$(`android=new UiSelector().resourceId("${tag}")`);

async function waitForTag(tag: string, timeout = SCREEN_TIMEOUT) {
  const el = byTag(tag);
  await el.waitForDisplayed({ timeout, timeoutMsg: `"${tag}" did not show in ${timeout / 1000} s` });
  return el;
}

const tap = async (tag: string) => (await waitForTag(tag)).click();

/** The text and content descriptions of the node with [tag] and of its children, without duplicates. */
async function textOf(tag: string): Promise<string> {
  const values = await driver!
    .$$(`//*[@resource-id="${tag}"]/descendant-or-self::*`)
    .map(async (n) => [await n.getText(), await n.getAttribute('content-desc')]);
  const parts = values.flat().filter((v): v is string => typeof v === 'string' && v !== '' && v !== 'null');
  return [...new Set(parts)].join(' ').replace(/\s+/g, ' ').trim();
}

async function waitForText(tag: string, accept: (text: string) => boolean, timeout: number, what: string) {
  let seen = '';
  await driver!
    .waitUntil(async () => accept((seen = await textOf(tag).catch(() => ''))), { timeout, interval: 1_000, timeoutMsg: what })
    .catch((e: Error) => {
      throw new Error(`${e.message}; "${tag}" shows "${seen}"`);
    });
  return seen;
}

/**
 * Starts DemoConfigActivity with string and boolean extras. First the UiAutomator2 extension
 * `mobile: startActivity` (am start-activity with typed extras). When the server refuses it, the
 * Perfecto command `mobile:activity:open` with am-style `arguments` (not verified on Perfecto).
 */
async function configureApp(extras: Array<['s' | 'z', string, string]>): Promise<string> {
  try {
    await driver!.execute('mobile: startActivity', { component: `${PKG}/${CONFIG_ACTIVITY}`, extras, wait: true });
    return 'mobile: startActivity';
  } catch (first) {
    if (local) throw first;
    const args = extras.map(([type, key, value]) => `--e${type} ${key} ${value}`).join(' ');
    await driver!.execute('mobile:activity:open', { package: PKG, activity: CONFIG_ACTIVITY, arguments: args });
    return 'mobile:activity:open';
  }
}

/** Opens the app on its launcher activity. */
async function openApp() {
  if (local) await driver!.execute('mobile: activateApp', { appId: PKG });
  else await driver!.execute('mobile:application:open', { identifier: PKG, timeout: 30 });
}

const typePin = async (pin: string) => {
  for (const digit of pin) await tap(`pin_key_${digit}`);
};

/** Taps the lock tile, enters the pack PIN and waits for the final command state. Returns the stage text. */
async function sendLockTile(): Promise<string> {
  await tap('tile_lock');
  await waitForTag('screen_pin');
  await typePin(car.pin);
  await waitForTag('command_progress', SCREEN_TIMEOUT);
  // A final card has a dismiss button (and Retry after a failure). "Done" shows for 2.5 s only.
  await driver!.waitUntil(
    async () => (await byTag('command_dismiss').isExisting()) || (await byTag('command_retry').isExisting()),
    { timeout: COMMAND_TIMEOUT, interval: 500, timeoutMsg: `the command did not finish in ${COMMAND_TIMEOUT / 1000} s` },
  );
  return (await byTag('command_stage').getText()).trim();
}

/** The lock state through the public API, as the pack customer. Retries briefly: the status reload is not instant. */
async function apiLocked(expected: boolean): Promise<void> {
  const api = new PublicApi(gw.gatewayUrl);
  await api.signIn(car.email, car.password);
  let locked: boolean | undefined;
  for (let i = 0; i < 10; i++) {
    locked = (await api.status(car.vin)).locked;
    if (locked === expected) return;
    await new Promise((r) => setTimeout(r, 1_000));
  }
  assert.equal(locked, expected, `GET /v1/vehicles/${car.vin}/status: locked`);
}

/** Runs one test as one Smart Reporting step, and records a failure for the test end. */
async function step(name: string, body: () => Promise<void>) {
  assert.ok(driver, 'no Appium session');
  await report!.stepStart(name);
  try {
    await body();
    await report!.stepEnd(`${name}: passed`);
  } catch (e) {
    const message = clean(e instanceof Error ? e.message : String(e));
    failures.push(`${name}: ${message}`);
    await report!.stepEnd(`${name}: failed`);
    throw new Error(message, { cause: e });
  }
}

describe('DriveLink integrated journey through the gateway', { timeout: 20 * 60_000 }, () => {
  before(async () => {
    gw = gatewaySettings();
    tds = new TestDataClient(gw);
    const created = await tds.createPack('ev-owner', `mobile-appium-integrated/${process.env.GITHUB_RUN_NUMBER ?? 'local'}`);
    packId = created.packId;
    if (!created.ready) throw new Error(clean(created.error ?? 'The data pack is not ready.'));
    const ev = (await tds.cars(packId!)).find((c) => c.powertrain === 'EV');
    assert.ok(ev, `data pack ${packId} has no EV`);
    car = ev;
    console.log(`Data pack ${packId}: VIN ${car.vin}, nickname "${car.nickname}"`);

    if (appiumUrl) {
      const apk = path.resolve(ROOT, process.env.APK_PATH || 'mobile/android/app/build/outputs/apk/debug/app-debug.apk');
      if (!existsSync(apk)) throw new Error(`APK not found: ${apk}. Run ./gradlew :app:assembleDebug in mobile/android.`);
      driver = await openLocalSession(appiumUrl, apk);
    } else {
      s = perfectoSettings();
      if (s.upload) await uploadApk(s);
      driver = await openSession(s, 'drivelink-appium-integrated');
    }
    report = new Report(driver, !local);
    await report.testStart('DriveLink integrated journey (gateway, data pack)', ['drivelink', 'appium', 'integrated', 'gateway']);
  }, { timeout: 8 * 60_000 });

  after(async () => {
    try {
      if (driver) {
        try {
          if (!local) await driver.execute('mobile:application:uninstall', { identifier: PKG });
          await report?.testEnd(failures.length === 0, failures.join('\n'));
        } finally {
          await driver.deleteSession();
        }
      }
    } finally {
      if (packId) console.log(`Teardown: DELETE pack ${packId}: HTTP ${await tds.deletePack(packId)}`);
    }
  });

  test('installs the app and points it at the gateway', { timeout: 6 * 60_000 }, () =>
    step('Install and configure the app', async () => {
      if (!local) {
        // A device without the app answers "Cannot find identifier". That is the state we want.
        await driver!.execute('mobile:application:uninstall', { identifier: PKG }).catch(() => undefined);
        await driver!.execute('mobile:application:install', { file: s!.locator, instrument: 'noinstrument', dataReset: 'reset' });
      }
      const how = await configureApp([
        ['s', 'gatewayUrl', gw.deviceGatewayUrl],
        ['z', 'clearScenario', 'true'],
        ['z', 'signOut', 'true'],
      ]);
      console.log(`DemoConfigActivity started with ${how}`);
      await openApp();
      await waitForTag('screen_login');
    }));

  test('signs in with the pack customer and shows the pack car', { timeout: 4 * 60_000 }, () =>
    step('Sign in and see the pack car on Home', async () => {
      const email = await waitForTag('login_email');
      await email.clearValue();
      await email.setValue(car.email);
      const password = await waitForTag('login_password');
      await password.clearValue();
      await password.setValue(car.password);
      await tap('login_submit');

      await waitForTag('screen_pin_setup');
      await typePin(car.pin); // create
      await typePin(car.pin); // confirm

      await waitForTag('screen_home');
      // The nickname comes from GET /v1/vehicles. A wrong endpoint shows another car or none.
      await waitForText('vehicle_nickname', (t) => t === car.nickname, SCREEN_TIMEOUT, `Home did not show the nickname "${car.nickname}"`);
      await waitForTag('stat_level');
    }));

  test('unlocks the car with the pack PIN', { timeout: 3 * 60_000 }, () =>
    step('Unlock', async () => {
      const tile = await waitForText('tile_lock', (t) => /\b(Locked|Unlocked)\b/.test(t), SCREEN_TIMEOUT, 'the lock tile shows no lock state');
      if (/\bUnlocked\b/.test(tile)) {
        // A new ev-owner pack starts locked. Lock first when it does not, so the journey always unlocks.
        assert.equal(await sendLockTile(), 'Done', 'lock result before the unlock');
        await waitForText('tile_lock', (t) => /\bLocked\b/.test(t), SCREEN_TIMEOUT, 'the lock tile does not show Locked');
      }
      assert.equal(await sendLockTile(), 'Done', 'unlock result');
      await waitForText('tile_lock', (t) => /\bUnlocked\b/.test(t), SCREEN_TIMEOUT, 'the lock tile does not show Unlocked');
    }));

  test('the public API shows the car unlocked', { timeout: 2 * 60_000 }, () =>
    step('Check the vehicle status over the public API', () => apiLocked(false)));

  test('locks the car again', { timeout: 3 * 60_000 }, () =>
    step('Lock', async () => {
      assert.equal(await sendLockTile(), 'Done', 'lock result');
      await waitForText('tile_lock', (t) => /\bLocked\b/.test(t), SCREEN_TIMEOUT, 'the lock tile does not show Locked');
      await apiLocked(true);
    }));
});
