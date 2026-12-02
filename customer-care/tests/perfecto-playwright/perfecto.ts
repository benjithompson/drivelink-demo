import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

/** The repo root (customer-care/tests/perfecto-playwright/../../..). The gitignored settings files are there. */
export const ROOT = path.resolve(__dirname, '../../..');

/** Reads KEY from a properties file. Returns undefined when the file or the key is missing. */
function prop(file: string, key: string): string | undefined {
  if (!existsSync(file)) return undefined;
  const line = readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .reverse()
    .find((l) => new RegExp(`^\\s*${key}\\s*=`).test(l));
  return line?.replace(/^[^=]*=\s*/, '').trim() || undefined;
}

/** A setting: the environment first, then perfecto.properties at the repo root. */
function setting(key: string): string | undefined {
  return process.env[key] || prop(path.join(ROOT, 'perfecto.properties'), key);
}

/** The security token: the environment, perfecto.properties, then "key" in perfecto-api-key.json. Never log it. */
function token(): string | undefined {
  const fromProps = setting('PERFECTO_SECURITY_TOKEN');
  if (fromProps) return fromProps;
  const json = path.join(ROOT, 'perfecto-api-key.json');
  if (!existsSync(json)) return undefined;
  try {
    return JSON.parse(readFileSync(json, 'utf8')).key || undefined;
  } catch {
    return undefined;
  }
}

/** PERFECTO=off (or "local") runs local Chromium. Any other value, or no value, runs on Perfecto. */
export const onPerfecto = !['off', 'local'].includes((process.env.PERFECTO || 'on').toLowerCase());

/**
 * The Care Console 1.x (classic) URL. Care Console 2.0 (next) is this URL + "next/".
 * CARE_URL wins. Else: on Perfecto, PUBLIC_URL + /care/ (the browser is in the Perfecto cloud, so it needs the
 * public URL of the environment); locally, GATEWAY_URL + /care/.
 */
export function careUrl(): string {
  const base = onPerfecto ? process.env.PUBLIC_URL : process.env.GATEWAY_URL;
  if (!process.env.CARE_URL && onPerfecto && !base) {
    throw new Error('A Perfecto browser needs the public URL of the environment. Set CARE_URL or PUBLIC_URL (platform/bin/env expose).');
  }
  const url = process.env.CARE_URL || `${(base || 'http://localhost:18080').replace(/\/+$/, '')}/care/`;
  return url.endsWith('/') ? url : `${url}/`;
}

export interface PerfectoSession {
  endpoint: string;
  token: string;
  job: { name: string; number: string; branch: string };
}

/**
 * The WebSocket endpoint of a Perfecto desktop browser. Perfecto docs: "Set up Playwright with Perfecto".
 * The capabilities go in the query string as URL-encoded JSON, so the endpoint holds the token.
 */
export function perfectoSession(): PerfectoSession {
  const securityToken = token();
  if (!securityToken) {
    throw new Error('Set PERFECTO_SECURITY_TOKEN (environment or perfecto.properties), or "key" in perfecto-api-key.json. Or run with PERFECTO=off.');
  }
  const cloud = (setting('PERFECTO_CLOUD') || 'demo').replace(/\.perfectomobile\.com.*$/, '');
  const job = {
    name: process.env.PERFECTO_JOB_NAME || 'care-console-playwright',
    number: process.env.PERFECTO_JOB_NUMBER || process.env.GITHUB_RUN_NUMBER || '0',
    branch: process.env.GITHUB_REF_NAME || 'local',
  };
  const caps = {
    securityToken,
    platformName: process.env.PERFECTO_PLATFORM || 'Windows',
    platformVersion: process.env.PERFECTO_PLATFORM_VERSION || '11',
    browserName: process.env.PERFECTO_BROWSER || 'Chrome',
    browserVersion: process.env.PERFECTO_BROWSER_VERSION || 'latest',
    resolution: process.env.PERFECTO_RESOLUTION || '1920x1080',
    location: process.env.PERFECTO_LOCATION || 'US East',
    'report.jobName': job.name,
    'report.jobNumber': Number(job.number),
    'report.jobBranch': job.branch,
  };
  return {
    endpoint: `wss://${cloud}.perfectomobile.com/websocket?${encodeURIComponent(JSON.stringify(caps))}`,
    token: securityToken,
    job,
  };
}

/** Replaces the token (plain and URL-encoded) in a message, so an error never shows it. */
export function mask(text: string, secret: string): string {
  if (!secret) return text;
  return text.split(encodeURIComponent(secret)).join('<PERFECTO_SECURITY_TOKEN>').split(secret).join('<PERFECTO_SECURITY_TOKEN>');
}
