// A/B routing of the Care Console during the framework migration.
//   classic: Care Console 1.x, served by care-bff at /care/ (public/).
//   next:    Care Console 2.0, served by the care-console-next container at /care/next/ (the gateway routes it).
// The assignment is sticky: the cookie care_ui (path /care, 30 days) holds "classic" or "next".

export const UI_COOKIE = 'care_ui';
export const UI_COOKIE_MAX_AGE = 30 * 24 * 3600;
export const CLASSIC_PATH = '/care/';
export const NEXT_PATH = '/care/next/';

export const UI_VERSIONS = [
  { id: 'classic', label: 'Care Console 1.x (classic)', path: CLASSIC_PATH, servedBy: 'care-bff' },
  { id: 'next', label: 'Care Console 2.0 (next)', path: NEXT_PATH, servedBy: 'care-console-next' },
];

const UI_IDS = new Set(UI_VERSIONS.map((v) => v.id));
const isUi = (v) => typeof v === 'string' && UI_IDS.has(v);

/**
 * Decides what GET /care/ does. Pure function, so that the tests can check every rule.
 *   query   URLSearchParams of the request
 *   cookie  value of care_ui, or undefined
 *   nextPercent  CARE_NEXT_PERCENT (0-100)
 *   random  () => number in [0, 1)
 * Returns {setCookie?: "classic"|"next", redirect?: "<path>?<query>", ui, reason}.
 * Rules, in this order:
 *   1. ?ui=next or ?ui=classic sets the cookie and redirects to that version (without the ui parameter).
 *   2. A care_ui=next cookie redirects to /care/next/. A care_ui=classic cookie serves classic.
 *   3. No cookie: a new visitor goes to next with the probability CARE_NEXT_PERCENT. The cookie keeps the result.
 *      With CARE_NEXT_PERCENT=0 care-bff sets no cookie and serves classic.
 */
export function decideUi({ query, cookie, nextPercent = 0, random = Math.random }) {
  const params = new URLSearchParams(query);
  const asked = params.get('ui');
  params.delete('ui');
  const rest = params.toString();
  const to = (ui) => `${ui === 'next' ? NEXT_PATH : CLASSIC_PATH}${rest ? `?${rest}` : ''}`;
  if (isUi(asked)) return { setCookie: asked, redirect: to(asked), ui: asked, reason: 'query' };
  if (isUi(cookie)) return cookie === 'next' ? { redirect: to('next'), ui: 'next', reason: 'cookie' } : { ui: 'classic', reason: 'cookie' };
  if (nextPercent > 0) {
    const ui = random() * 100 < nextPercent ? 'next' : 'classic';
    return ui === 'next' ? { setCookie: ui, redirect: to(ui), ui, reason: 'assigned' } : { setCookie: ui, ui, reason: 'assigned' };
  }
  return { ui: 'classic', reason: 'default' };
}

/**
 * Adds the A/B hook for GET /care/ (and /care/index.html). The static files plugin serves classic when
 * the hook does not redirect. /care/next/ never reaches care-bff through the gateway: an explicit URL wins.
 */
export function registerUiRouting(app, config, { log, random = Math.random } = {}) {
  app.addHook('onRequest', async (request, reply) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') return undefined;
    const [path, query = ''] = request.url.split('?');
    if (path !== CLASSIC_PATH && path !== `${CLASSIC_PATH}index.html`) return undefined;
    const d = decideUi({ query, cookie: request.cookies?.[UI_COOKIE], nextPercent: config.nextPercent, random });
    reply.header('vary', 'Cookie');
    if (d.setCookie) {
      reply.setCookie(UI_COOKIE, d.setCookie, { path: '/care', sameSite: 'lax', secure: config.cookieSecure, maxAge: UI_COOKIE_MAX_AGE });
    }
    if (d.reason !== 'default') log?.({ level: 'info', correlationId: request.id, msg: 'ui assignment', ui: d.ui, reason: d.reason });
    if (!d.redirect) return undefined;
    reply.header('cache-control', 'no-store');
    return reply.redirect(d.redirect, 302);
  });
}

/** The uiVersions block of GET /care/api/info. */
export function uiInfo(config, cookie) {
  return {
    uiVersions: UI_VERSIONS.map((v) => ({ ...v, default: v.id === 'classic' })),
    nextPercent: config.nextPercent,
    assignedUi: isUi(cookie) ? cookie : null,
  };
}
