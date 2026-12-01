// Runtime settings of the console: window.__CARE_CONFIG__, set by /care/next/config.js before the app starts.
// cookie (default): the API is care-bff on the same origin (/care/api/). The session is the HttpOnly cookie.
// token: the API is on another origin, for example the Care API virtual service in the demo with no gateway.
//        The browser does not send the cookie there, so the console sends "Authorization: Bearer <token>".

export type AuthMode = 'cookie' | 'token';

export interface CareConfig {
  apiBase: string;
  auth: AuthMode;
  /** true when the API is on another origin (the console calls the Care API directly). */
  direct: boolean;
}

declare global {
  interface Window {
    __CARE_CONFIG__?: { apiBase?: string; auth?: string };
  }
}

export function readConfig(raw: { apiBase?: string; auth?: string } | undefined, fallbackBase: string): CareConfig {
  let apiBase = (raw?.apiBase || '').trim() || fallbackBase;
  if (!apiBase.endsWith('/')) apiBase += '/';
  const auth: AuthMode = raw?.auth === 'token' ? 'token' : 'cookie';
  return { apiBase, auth, direct: /^https?:\/\//i.test(apiBase) };
}
