// Settings of the Care Console web tests. Environment first, then the gitignored perfecto.properties
// at the repository root. Never print the security token.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** The repository root (customer-care/tests/perfecto-web/lib/../../../..). */
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');

/** Reads KEY from a properties file. Returns undefined when the file or the key is missing. */
function prop(file, key) {
  if (!existsSync(file)) return undefined;
  const line = readFileSync(file, 'utf8')
    .split(/\r?\n|\r/)
    .reverse()
    .find((l) => new RegExp(`^\\s*${key}\\s*=`).test(l));
  return line?.replace(/^[^=]*=\s*/, '').trim() || undefined;
}

const PROPS = path.join(ROOT, 'perfecto.properties');
const KEY_FILE = path.join(ROOT, 'perfecto-api-key.json');

/** The field "key" of the gitignored perfecto-api-key.json at the repository root, or undefined. */
function keyFileToken() {
  if (!existsSync(KEY_FILE)) return undefined;
  try {
    const key = JSON.parse(readFileSync(KEY_FILE, 'utf8'))?.key;
    return typeof key === 'string' && key.trim() ? key.trim() : undefined;
  } catch {
    return undefined;
  }
}
const setting = (key, fallback) => process.env[key] || prop(PROPS, key) || fallback;

/**
 *   CARE_URL                 public URL of the Care Console: <gateway>/care/   (default http://localhost:8000/care/)
 *   TEST_DATA_URL            <gateway>/qe/test-data                          (default http://localhost:8000/qe/test-data)
 *   TEST_DATA_KEY            key of test-data-service                         (default dev-test-data-key)
 *   PERFECTO                 "off" = local Chrome; any other value = Perfecto  (default on)
 *   PERFECTO_CLOUD           cloud name, for example "demo"                   (default demo)
 *   PERFECTO_SECURITY_TOKEN  required on Perfecto; else perfecto.properties, else the field "key" of
 *                            perfecto-api-key.json (both gitignored, at the repository root)
 *   PERFECTO_PLATFORM, PERFECTO_PLATFORM_VERSION, PERFECTO_BROWSER, PERFECTO_BROWSER_VERSION,
 *   PERFECTO_RESOLUTION, PERFECTO_LOCATION    browser selection (default Chrome latest on Windows 11)
 *   PERFECTO_JOB_NAME, PERFECTO_JOB_NUMBER    Smart Reporting job (default: GitHub run, else none)
 *   HEADLESS                 "false" shows the local Chrome window             (default true)
 */
export function loadSettings() {
  const perfecto = (setting('PERFECTO', 'on') || 'on').toLowerCase() !== 'off';
  let cloud = setting('PERFECTO_CLOUD', 'demo');
  cloud = cloud.replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/\.perfectomobile\.com$/, '');
  const careUrl = setting('CARE_URL', 'http://localhost:8000/care/');
  const s = {
    careUrl: careUrl.endsWith('/') ? careUrl : `${careUrl}/`,
    testDataUrl: setting('TEST_DATA_URL', 'http://localhost:8000/qe/test-data').replace(/\/+$/, ''),
    testDataKey: setting('TEST_DATA_KEY', 'dev-test-data-key'),
    perfecto,
    cloud,
    token: setting('PERFECTO_SECURITY_TOKEN') || keyFileToken(),
    platformName: setting('PERFECTO_PLATFORM', 'Windows'),
    platformVersion: setting('PERFECTO_PLATFORM_VERSION', '11'),
    browserName: setting('PERFECTO_BROWSER', 'Chrome'),
    browserVersion: setting('PERFECTO_BROWSER_VERSION', 'latest'),
    resolution: setting('PERFECTO_RESOLUTION', '1920x1080'),
    location: setting('PERFECTO_LOCATION', 'US East'),
    jobName: setting('PERFECTO_JOB_NAME', process.env.GITHUB_WORKFLOW ? `${process.env.GITHUB_WORKFLOW}` : undefined),
    jobNumber: setting('PERFECTO_JOB_NUMBER', process.env.GITHUB_RUN_NUMBER),
    branch: process.env.GITHUB_REF_NAME,
    headless: (process.env.HEADLESS || 'true') !== 'false',
  };
  if (perfecto && !s.token) {
    throw new Error('Set PERFECTO_SECURITY_TOKEN in the environment, in perfecto.properties or as "key" in perfecto-api-key.json (both gitignored), or set PERFECTO=off for local Chrome.');
  }
  return s;
}

/** Replaces the token in a text, so that an error message never shows it. */
export function mask(text, token) {
  return token ? String(text).split(token).join('<PERFECTO_SECURITY_TOKEN>') : String(text);
}
