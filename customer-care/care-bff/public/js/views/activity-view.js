// Activity log: the agent actions of this session.
import { activity } from '../activity.js';
import { chip, h, replace, table } from '../dom.js';
import { fmtDateTime, words } from '../format.js';

const OUTCOME_TONE = { OK: 'ok', FAILED: 'bad', PENDING: 'info' };

export function renderActivity(main, ctx) {
  const paint = () => {
    if (!ctx.isCurrent()) return;
    const list = activity.list();
    const rows = list.map((e) =>
      h(
        'tr',
        { testid: 'activity-row', 'data-action': e.action, 'data-outcome': e.outcome },
        h('td', { class: 'nowrap' }, fmtDateTime(e.ts)),
        h('td', { testid: 'activity-action' }, words(e.action)),
        h('td', {}, chip(words(e.outcome), OUTCOME_TONE[e.outcome] || 'neutral', { testid: 'activity-outcome' })),
        h('td', {}, e.customerId ? h('a', { href: `#/customers/${encodeURIComponent(e.customerId)}` }, e.customerName || e.customerId) : '—'),
        h('td', { class: 'mono' }, e.vin || '—'),
        h('td', { testid: 'activity-detail' }, e.detail || ''),
        h('td', { class: 'mono muted small' }, e.correlationId || ''),
      ),
    );
    replace(
      main,
      h(
        'div',
        { class: 'page-head' },
        h('div', {}, h('h1', { tabindex: '-1' }, 'Activity log'), h('p', { class: 'muted' }, 'The actions that you did in this session. Sign-out clears the list. The audit record is in the CRM case notes and the service logs.')),
        h('div', { class: 'head-actions' }, h('button', { type: 'button', class: 'btn', testid: 'activity-clear', disabled: !list.length, onclick: () => activity.clear() }, 'Clear list')),
      ),
      h(
        'section',
        { class: 'card' },
        h(
          'div',
          { class: 'card__body card__body--flush' },
          table({
            testid: 'activity-table',
            caption: 'Agent actions in this session',
            columns: [{ label: 'Time' }, { label: 'Action' }, { label: 'Outcome' }, { label: 'Customer' }, { label: 'VIN' }, { label: 'Detail' }, { label: 'Correlation id' }],
            rows,
            empty: 'No actions yet in this session.',
            emptyTestid: 'activity-empty',
          }),
        ),
      ),
    );
  };
  paint();
  const off = activity.subscribe(() => (ctx.isCurrent() ? paint() : off()));
}
