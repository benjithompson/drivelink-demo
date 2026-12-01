import { afterEach, describe, expect, it, vi } from 'vitest';
import { readConfig } from './config';

describe('readConfig', () => {
  it('defaults to care-bff on the same origin with the cookie', () => {
    expect(readConfig(undefined, '/care/api/')).toEqual({ apiBase: '/care/api/', auth: 'cookie', direct: false });
  });

  it('reads a direct API with a token and adds the slash', () => {
    expect(readConfig({ apiBase: 'https://vs.example.test/care/api', auth: 'token' }, '/care/api/')).toEqual({
      apiBase: 'https://vs.example.test/care/api/',
      auth: 'token',
      direct: true,
    });
  });
});

describe('client in token mode', () => {
  afterEach(() => {
    delete window.__CARE_CONFIG__;
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('keeps the sign-in token and sends it as a bearer header, never a cookie', async () => {
    window.__CARE_CONFIG__ = { apiBase: 'https://vs.example.test/care/api/', auth: 'token' };
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ agent: { userId: 'usr-9001' }, expiresAt: '', token: 'tok-1' }))
      .mockResolvedValueOnce(json({ customers: [] }))
      .mockResolvedValueOnce(json({ code: 'TOKEN_EXPIRED' }, 401))
      .mockResolvedValueOnce(json({ customers: [] }));
    vi.stubGlobal('fetch', fetchMock);
    const { api } = await import('./client');

    await api.signIn('agent@drivelink.test', 'care-demo');
    await api.search('alex');
    const [url, init] = fetchMock.mock.calls[1];
    expect(url).toBe('https://vs.example.test/care/api/customers?q=alex');
    expect(init.credentials).toBe('omit');
    expect(init.headers.authorization).toBe('Bearer tok-1');

    await expect(api.search('alex')).rejects.toMatchObject({ status: 401 });
    await api.search('alex').catch(() => {});
    expect(fetchMock.mock.calls[3][1].headers.authorization).toBeUndefined();
  });
});
