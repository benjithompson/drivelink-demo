// A/B routing of GET /care/ between Care Console 1.x (classic) and Care Console 2.0 (next).
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { decideUi, UI_COOKIE, UI_COOKIE_MAX_AGE } from '../src/ui-routing.js';

const SECRET = 'test-jwt-secret';

async function appWith(env = {}, opts = {}) {
  const lines = [];
  const app = await buildApp(loadConfig({ JWT_SECRET: SECRET, ENV_NAME: 'test-env', ...env }), { log: (f) => lines.push(f), ...opts });
  return { app, lines };
}

const uiCookie = (res) => res.cookies.find((c) => c.name === UI_COOKIE);

describe('A/B routing (decideUi)', () => {
  test('?ui=next sets the cookie and redirects to /care/next/, other parameters stay', () => {
    assert.deepEqual(decideUi({ query: 'ui=next&scenario=crm-unavailable' }), { setCookie: 'next', redirect: '/care/next/?scenario=crm-unavailable', ui: 'next', reason: 'query' });
  });

  test('?ui=classic sets the cookie and redirects to /care/ without the ui parameter', () => {
    assert.deepEqual(decideUi({ query: 'ui=classic', cookie: 'next' }), { setCookie: 'classic', redirect: '/care/', ui: 'classic', reason: 'query' });
  });

  test('an unknown ui value is ignored', () => {
    assert.deepEqual(decideUi({ query: 'ui=beta' }), { ui: 'classic', reason: 'default' });
  });

  test('a next cookie redirects, a classic cookie serves classic', () => {
    assert.equal(decideUi({ query: '', cookie: 'next' }).redirect, '/care/next/');
    assert.deepEqual(decideUi({ query: '', cookie: 'classic', nextPercent: 100 }), { ui: 'classic', reason: 'cookie' });
  });

  test('CARE_NEXT_PERCENT assigns a new visitor with that probability and sets the cookie', () => {
    assert.deepEqual(decideUi({ query: '', nextPercent: 30, random: () => 0.29 }), { setCookie: 'next', redirect: '/care/next/', ui: 'next', reason: 'assigned' });
    assert.deepEqual(decideUi({ query: '', nextPercent: 30, random: () => 0.3 }), { setCookie: 'classic', ui: 'classic', reason: 'assigned' });
  });

  test('CARE_NEXT_PERCENT=0 never assigns and sets no cookie', () => {
    assert.deepEqual(decideUi({ query: '', nextPercent: 0, random: () => 0 }), { ui: 'classic', reason: 'default' });
  });

  test('CARE_NEXT_PERCENT is clamped to 0-100; a bad value gives 0', () => {
    assert.equal(loadConfig({}).nextPercent, 0);
    assert.equal(loadConfig({ CARE_NEXT_PERCENT: '25' }).nextPercent, 25);
    assert.equal(loadConfig({ CARE_NEXT_PERCENT: '250' }).nextPercent, 100);
    assert.equal(loadConfig({ CARE_NEXT_PERCENT: 'lots' }).nextPercent, 0);
  });
});

describe('A/B routing (HTTP)', () => {
  let a;
  before(async () => {
    a = await appWith();
  });
  after(async () => {
    await a.app.close();
  });

  test('GET /care/ without a cookie serves classic and sets no cookie (default 0 %)', async () => {
    const res = await a.app.inject('/care/');
    assert.equal(res.statusCode, 200);
    assert.match(res.body, /Care Console/);
    assert.equal(uiCookie(res), undefined);
    assert.equal(res.headers.vary, 'Cookie');
  });

  test('GET /care/?ui=next sets care_ui=next (path /care, 30 days) and redirects to /care/next/', async () => {
    const res = await a.app.inject('/care/?ui=next');
    assert.equal(res.statusCode, 302);
    assert.equal(res.headers.location, '/care/next/');
    assert.equal(res.headers['cache-control'], 'no-store');
    const c = uiCookie(res);
    assert.equal(c.value, 'next');
    assert.equal(c.path, '/care');
    assert.equal(c.maxAge, UI_COOKIE_MAX_AGE);
    assert.equal(c.sameSite, 'Lax');
  });

  test('GET /care/ with care_ui=next redirects to /care/next/ and keeps the query', async () => {
    const res = await a.app.inject({ url: '/care/?scenario=crm-unavailable', headers: { cookie: `${UI_COOKIE}=next` } });
    assert.equal(res.statusCode, 302);
    assert.equal(res.headers.location, '/care/next/?scenario=crm-unavailable');
    assert.equal(uiCookie(res), undefined);
  });

  test('GET /care/?ui=classic with care_ui=next sets classic and redirects to /care/', async () => {
    const res = await a.app.inject({ url: '/care/?ui=classic', headers: { cookie: `${UI_COOKIE}=next` } });
    assert.equal(res.statusCode, 302);
    assert.equal(res.headers.location, '/care/');
    assert.equal(uiCookie(res).value, 'classic');
  });

  test('GET /care/ with care_ui=classic serves classic', async () => {
    const res = await a.app.inject({ url: '/care/', headers: { cookie: `${UI_COOKIE}=classic` } });
    assert.equal(res.statusCode, 200);
    assert.match(res.body, /Care Console/);
  });

  test('the cookie does not change the API or the other static files', async () => {
    const css = await a.app.inject({ url: '/care/app.css', headers: { cookie: `${UI_COOKIE}=next` } });
    assert.equal(css.statusCode, 200);
    const info = await a.app.inject({ url: '/care/api/info', headers: { cookie: `${UI_COOKIE}=next` } });
    assert.equal(info.statusCode, 200);
  });

  test('GET /care/next/ is not served by care-bff (the gateway routes it to care-console-next)', async () => {
    const res = await a.app.inject({ url: '/care/next/', headers: { cookie: `${UI_COOKIE}=classic` } });
    assert.equal(res.statusCode, 404);
  });

  test('GET /care/api/info returns uiVersions and the assignment', async () => {
    const res = await a.app.inject({ url: '/care/api/info', headers: { cookie: `${UI_COOKIE}=next` } });
    const body = res.json();
    assert.deepEqual(
      body.uiVersions.map((v) => [v.id, v.label, v.path, v.default]),
      [
        ['classic', 'Care Console 1.x (classic)', '/care/', true],
        ['next', 'Care Console 2.0 (next)', '/care/next/', false],
      ],
    );
    assert.equal(body.nextPercent, 0);
    assert.equal(body.assignedUi, 'next');
    assert.equal(body.environment, 'test-env');
  });
});

describe('A/B routing with CARE_NEXT_PERCENT', () => {
  test('100 % sends a new visitor to next and makes the choice sticky', async () => {
    const { app, lines } = await appWith({ CARE_NEXT_PERCENT: '100' });
    try {
      const res = await app.inject('/care/');
      assert.equal(res.statusCode, 302);
      assert.equal(res.headers.location, '/care/next/');
      assert.equal(uiCookie(res).value, 'next');
      assert.ok(lines.some((l) => l.msg === 'ui assignment' && l.ui === 'next' && l.reason === 'assigned'));
      const back = await app.inject({ url: '/care/', headers: { cookie: `${UI_COOKIE}=classic` } });
      assert.equal(back.statusCode, 200, 'a classic cookie wins over the percentage');
    } finally {
      await app.close();
    }
  });

  test('a visitor not picked gets care_ui=classic, so the next visit does not roll again', async () => {
    const { app } = await appWith({ CARE_NEXT_PERCENT: '10' }, { random: () => 0.5 });
    try {
      const res = await app.inject('/care/');
      assert.equal(res.statusCode, 200);
      assert.equal(uiCookie(res).value, 'classic');
      const info = await app.inject('/care/api/info');
      assert.equal(info.json().nextPercent, 10);
    } finally {
      await app.close();
    }
  });
});
