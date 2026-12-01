// Customer search: by name, email or VIN.
import { api } from '../api.js';
import { chip, h, replace, table } from '../dom.js';
import { fmtDateTime, words } from '../format.js';

const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/i;

export async function renderSearch(main, ctx) {
  const q = (ctx.query.get('q') || '').trim();
  const input = h('input', {
    type: 'search',
    class: 'input input--search',
    name: 'q',
    value: q,
    placeholder: 'Name, email or VIN',
    'aria-label': 'Search customers by name, email or VIN',
    autocomplete: 'off',
    spellcheck: 'false',
    testid: 'search-input',
  });
  const results = h('div', { class: 'search__results', 'aria-live': 'polite', testid: 'search-results-region' });
  const form = h(
    'form',
    {
      class: 'search__form',
      role: 'search',
      testid: 'search-form',
      onsubmit: (e) => {
        e.preventDefault();
        const value = input.value.trim();
        if (!value) return;
        ctx.navigate(`#/search?q=${encodeURIComponent(value)}`);
      },
    },
    input,
    h('button', { type: 'submit', class: 'btn btn--primary', testid: 'search-submit' }, 'Search'),
  );

  replace(
    main,
    h('div', { class: 'page-head' }, h('div', {}, h('h1', { tabindex: '-1' }, 'Customer search'), h('p', { class: 'muted' }, 'Find a customer by name, by email or by the VIN of a car.'))),
    h('section', { class: 'card' }, h('div', { class: 'card__body' }, form, results)),
  );
  if (!ctx.query.has('q')) input.focus();

  if (!q) {
    replace(results, h('p', { class: 'empty', testid: 'search-hint' }, 'Type a name, an email or a 17-character VIN, then select Search.'));
    return;
  }
  replace(results, h('p', { class: 'loading', testid: 'search-loading' }, 'Searching…'));
  let data;
  try {
    data = await api.search(q);
  } catch (err) {
    if (!ctx.isCurrent()) return;
    replace(results, h('div', { class: 'inline-error', role: 'alert', testid: 'search-error' }, h('strong', {}, 'Search failed: '), err.message));
    return;
  }
  if (!ctx.isCurrent()) return;
  const isVin = data.matchType === 'VIN' || VIN_RE.test(q);
  const rows = data.customers.map((c) => {
    const href = `#/customers/${encodeURIComponent(c.userId)}${c.matchedVin ? `?vin=${encodeURIComponent(c.matchedVin)}` : ''}`;
    return h(
      'tr',
      { testid: 'search-result-row', 'data-user-id': c.userId },
      h('td', {}, h('a', { href, testid: 'search-result-link', class: 'link-strong' }, c.name || c.userId)),
      h('td', { testid: 'search-result-email' }, c.email),
      h('td', { class: 'mono' }, c.userId),
      h('td', {}, chip(words(c.role), c.role === 'AGENT' ? 'warn' : 'neutral')),
      h('td', { class: 'mono' }, c.crmContactId || '—'),
      isVin ? h('td', { class: 'mono', testid: 'search-result-vin' }, c.matchedVin || '—') : null,
      h('td', {}, fmtDateTime(c.createdAt)),
    );
  });
  replace(
    results,
    h('p', { class: 'result-meta', testid: 'search-summary' }, `${rows.length} ${rows.length === 1 ? 'customer' : 'customers'} for `, h('strong', {}, q), ` (match by ${words(data.matchType).toLowerCase()})`),
    table({
      testid: 'search-results',
      caption: 'Search results',
      columns: [{ label: 'Name' }, { label: 'Email' }, { label: 'User id' }, { label: 'Role' }, { label: 'CRM contact' }, isVin ? { label: 'Matched VIN' } : null, { label: 'Created' }].filter(Boolean),
      rows,
      empty: `No customer matches “${q}”.`,
      emptyTestid: 'search-empty',
    }),
  );
}
