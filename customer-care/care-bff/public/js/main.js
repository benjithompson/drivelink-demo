// Care Console: start-up, shell (top bar + left nav) and hash router.
import { activity } from './activity.js';
import { api, configureApi, initScenario } from './api.js';
import { h, replace } from './dom.js';
import { renderActivity } from './views/activity-view.js';
import { renderCustomer } from './views/customer.js';
import { renderSearch } from './views/search.js';
import { renderSignIn } from './views/signin.js';

const root = document.getElementById('app');
const LAST_CUSTOMER = 'care.lastCustomer';

const state = {
  agent: null,
  environment: '',
  version: '',
  scenario: initScenario(),
  notice: '',
  renderSeq: 0,
};

function lastCustomer() {
  try {
    return JSON.parse(sessionStorage.getItem(LAST_CUSTOMER) || 'null');
  } catch {
    return null;
  }
}

/** Remembers the open customer for the left nav. */
export function setLastCustomer(c) {
  try {
    sessionStorage.setItem(LAST_CUSTOMER, JSON.stringify(c));
  } catch {
    /* best effort */
  }
  paintNav();
}

export function navigate(hash) {
  if (location.hash === hash) route();
  else location.hash = hash;
}

function parseHash() {
  const raw = location.hash.replace(/^#/, '') || '/search';
  const [path, qs = ''] = raw.split('?');
  return { path, segments: path.split('/').filter(Boolean), query: new URLSearchParams(qs) };
}

// ---- Shell -------------------------------------------------------------------------------------

let shell = null;

function envTone(env) {
  return /prod/i.test(env) ? 'bad' : /stag|uat|perf/i.test(env) ? 'warn' : 'info';
}

function initials(name = '') {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join('');
}

function buildShell() {
  const main = h('main', { id: 'main', class: 'main', tabindex: '-1', testid: 'main' });
  const nav = h('nav', { class: 'sidenav', 'aria-label': 'Main' });
  const skip = h(
    'a',
    {
      class: 'skip-link',
      href: '#main',
      onclick: (e) => {
        e.preventDefault();
        main.focus();
      },
    },
    'Skip to content',
  );
  const top = h(
    'header',
    { class: 'topbar' },
    skip,
    h('div', { class: 'brand' }, h('span', { class: 'brand__logo', 'aria-hidden': 'true' }, 'DL'), h('span', { class: 'brand__name' }, 'DriveLink'), h('span', { class: 'brand__product' }, 'Care Console')),
    h('span', { class: `env-badge env-badge--${envTone(state.environment)}`, testid: 'env-badge', title: 'Environment' }, h('span', { class: 'sr-only' }, 'Environment: '), state.environment || 'unknown'),
    state.scenario ? h('span', { class: 'scenario-badge', testid: 'scenario-badge', title: 'The console sends this X-Scenario header on each call' }, `Scenario: ${state.scenario}`) : null,
    h('div', { class: 'topbar__spacer' }),
    h(
      'div',
      { class: 'agent', testid: 'agent-badge' },
      h('span', { class: 'agent__avatar', 'aria-hidden': 'true' }, initials(state.agent.name)),
      h('span', { class: 'agent__text' }, h('span', { class: 'agent__name', testid: 'agent-name' }, state.agent.name), h('span', { class: 'agent__role' }, 'Agent')),
    ),
    h('button', { type: 'button', class: 'btn btn--ghost-dark', testid: 'signout-button', onclick: signOut }, 'Sign out'),
  );
  const el = h('div', { class: 'shell' }, top, nav, main);
  return { el, main, nav };
}

function paintNav() {
  if (!shell) return;
  const { path } = parseHash();
  const last = lastCustomer();
  const count = activity.list().length;
  const item = (href, testid, label, active, extra) =>
    h('li', {}, h('a', { href, testid, class: `sidenav__link${active ? ' is-active' : ''}`, 'aria-current': active ? 'page' : null }, h('span', { class: 'sidenav__label' }, label), extra));
  replace(
    shell.nav,
    h('div', { class: 'sidenav__section' }, 'Work'),
    h(
      'ul',
      { class: 'sidenav__list' },
      item('#/search', 'nav-search', 'Customer search', path.startsWith('/search')),
      last ? item(`#/customers/${encodeURIComponent(last.userId)}`, 'nav-customer', `Customer 360: ${last.name}`, path.startsWith('/customers')) : null,
      item('#/activity', 'nav-activity', 'Activity log', path.startsWith('/activity'), h('span', { class: 'count', testid: 'activity-count', 'aria-label': `${count} actions` }, String(count))),
    ),
    h(
      'div',
      { class: 'sidenav__foot' },
      h('div', { class: 'ui-version', testid: 'ui-version' }, 'Care Console 1.x (classic)'),
      h('div', {}, `care-bff ${state.version || ''}`),
      h('a', { class: 'sidenav__try', href: '?ui=next', testid: 'ui-try-next' }, 'Try Care Console 2.0'),
    ),
  );
}

async function signOut() {
  try {
    await api.signOut();
  } catch {
    /* the cookie may already be gone */
  }
  activity.clear();
  try {
    sessionStorage.removeItem(LAST_CUSTOMER);
  } catch {
    /* best effort */
  }
  state.agent = null;
  shell = null;
  navigate('#/signin');
}

// ---- Router ------------------------------------------------------------------------------------

let lastPath = null;

async function route() {
  const seq = ++state.renderSeq;
  const r = parseHash();
  root.setAttribute('aria-busy', 'false');
  if (!state.agent && r.path !== '/signin') {
    navigate('#/signin');
    return;
  }
  if (r.path === '/signin') {
    if (state.agent) {
      navigate('#/search');
      return;
    }
    shell = null;
    lastPath = r.path;
    renderSignIn(root, {
      state,
      onSignedIn: (agent) => {
        state.agent = agent;
        state.notice = '';
        activity.add({ action: 'SIGN_IN', outcome: 'OK', detail: `${agent.name} signed in.` });
        navigate('#/search');
      },
    });
    return;
  }
  if (!shell) {
    shell = buildShell();
    replace(root, shell.el);
  }
  paintNav();
  const ctx = { ...r, state, navigate, isCurrent: () => seq === state.renderSeq, setLastCustomer };
  const pathChanged = lastPath !== r.path;
  lastPath = r.path;
  if (r.segments[0] === 'customers' && r.segments[1]) await renderCustomer(shell.main, ctx);
  else if (r.segments[0] === 'activity') renderActivity(shell.main, ctx);
  else await renderSearch(shell.main, ctx);
  if (pathChanged && seq === state.renderSeq) {
    const h1 = shell.main.querySelector('h1');
    (h1 || shell.main).focus({ preventScroll: true });
  }
  document.title = `${shell.main.querySelector('h1')?.textContent || 'Care Console'} · Care Console`;
}

activity.subscribe(() => paintNav());
window.addEventListener('hashchange', route);

async function boot() {
  configureApi({
    scenario: state.scenario,
    onUnauthorized: () => {
      if (!state.agent) return;
      state.agent = null;
      state.notice = 'Your session ended. Sign in again.';
      shell = null;
      navigate('#/signin');
    },
  });
  try {
    const info = await api.info();
    state.environment = info.environment;
    state.version = info.version;
  } catch {
    state.environment = 'unknown';
  }
  try {
    const s = await api.session();
    state.agent = s.agent;
  } catch {
    state.agent = null;
  }
  await route();
}

boot();
