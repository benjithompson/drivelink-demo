// Small DOM helpers. Text always goes in as text nodes, never as HTML.

/**
 * Makes an element. attrs: "class", "on<event>" (function), "testid" (data-testid), boolean or string attributes.
 * Children: strings, numbers, nodes, arrays; null, undefined and false are skipped.
 */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'testid') el.setAttribute('data-testid', v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, String(v));
  }
  append(el, children);
  return el;
}

export function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

/** Replaces all children of el. */
export function replace(el, ...children) {
  el.replaceChildren();
  return append(el, children);
}

/** A status chip. tone: ok, warn, bad, info, neutral. */
export const chip = (text, tone = 'neutral', attrs = {}) => h('span', { class: `chip chip--${tone}`, ...attrs }, text);

/** True when a Customer 360 slot holds {"error": "..."} instead of data. */
export const isError = (slot) => !!slot && typeof slot === 'object' && !Array.isArray(slot) && typeof slot.error === 'string';

/** Inline error of a failed part. The page never goes blank. */
export const slotError = (text, testid) => h('div', { class: 'inline-error', role: 'alert', testid }, h('strong', {}, 'Unavailable: '), text);

/** A card with a header (title + optional actions) and a body. */
export function card({ title, testid, actions, cls = '', headingLevel = 'h2' }, ...body) {
  return h(
    'section',
    { class: `card ${cls}`, testid, 'aria-label': title },
    h('header', { class: 'card__head' }, h(headingLevel, { class: 'card__title' }, title), actions ? h('div', { class: 'card__actions' }, actions) : null),
    h('div', { class: 'card__body' }, body),
  );
}

/** A dense table. columns: [{label, cls}], rows: array of <tr>. */
export function table({ columns, rows, testid, caption, empty, emptyTestid }) {
  if (!rows.length && empty) return h('p', { class: 'empty', testid: emptyTestid }, empty);
  return h(
    'div',
    { class: 'table-wrap' },
    h(
      'table',
      { class: 'data-table', testid },
      caption ? h('caption', { class: 'sr-only' }, caption) : null,
      h('thead', {}, h('tr', {}, columns.map((c) => h('th', { scope: 'col', class: c.cls }, c.label)))),
      h('tbody', {}, rows),
    ),
  );
}

/** A labelled form field. */
export function field(label, control, { hint, id } = {}) {
  const cid = id || control.id || `f-${Math.random().toString(36).slice(2, 9)}`;
  control.id = cid;
  return h('div', { class: 'field' }, h('label', { for: cid }, label), control, hint ? h('div', { class: 'field__hint' }, hint) : null);
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
