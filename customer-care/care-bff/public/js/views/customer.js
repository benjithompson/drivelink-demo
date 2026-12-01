// Customer 360: profile, CRM contact, vehicles, the vehicle panel, alerts and CRM cases.
// A failed part shows an inline error in its card. The page never goes blank.
import { activity } from '../activity.js';
import { api } from '../api.js';
import { card, chip, field, h, isError, replace, sleep, slotError, table } from '../dom.js';
import { dateInDays, fmtDate, fmtDateTime, fmtMi, fmtNum, fmtPct, fmtUsd, tone, words } from '../format.js';

const FINAL = new Set(['SUCCEEDED', 'FAILED']);
const POLL_MS = 1000;
const POLL_MAX = 30;
const LIMITS = [50, 60, 70, 80, 90, 100];
const TIER_TONE = { PLATINUM: 'tier-platinum', GOLD: 'tier-gold', SILVER: 'tier-silver', BRONZE: 'tier-bronze' };

const errText = (err) => `${err.title ? `${err.title}: ` : ''}${err.message}${err.correlationId ? ` (correlation id ${err.correlationId})` : ''}`;

export async function renderCustomer(main, ctx) {
  const userId = decodeURIComponent(ctx.segments[1]);
  const view = {
    userId,
    data: null,
    error: null,
    selectedVin: ctx.query.get('vin') || null,
    flash: {}, // vin → {command, charge, booking}: messages that stay after a reload
    caseFlash: null,
    busy: {}, // vin → true while a command runs
    drafts: {}, // form values that stay after a reload
  };

  const fullName = () => {
    const d = view.data;
    if (d && !isError(d.customer) && d.customer?.name) return d.customer.name;
    if (d && !isError(d.crmContact) && d.crmContact?.firstName) return `${d.crmContact.firstName} ${d.crmContact.lastName || ''}`.trim();
    return userId;
  };

  const vehicles = () => (view.data && Array.isArray(view.data.vehicles) ? view.data.vehicles : []);
  const selected = () => vehicles().find((v) => v.vin === view.selectedVin) || vehicles()[0] || null;
  const centers = () => (view.data && Array.isArray(view.data.serviceCenters) ? view.data.serviceCenters : []);

  const logEntry = (entry) => activity.add({ customerId: userId, customerName: fullName(), ...entry });

  async function load() {
    const refresh = main.querySelector('[data-testid="customer-refresh"]');
    if (refresh) {
      refresh.disabled = true;
      refresh.textContent = 'Refreshing…';
    }
    try {
      view.data = await api.customer(userId);
      view.error = null;
      ctx.setLastCustomer({ userId, name: fullName() });
    } catch (err) {
      view.error = err;
    }
    if (ctx.isCurrent()) paint();
  }

  // ---- Paint -----------------------------------------------------------------------------------

  function paint() {
    if (!view.data) {
      replace(
        main,
        h('div', { class: 'page-head' }, h('div', {}, h('h1', { tabindex: '-1' }, view.error?.status === 404 ? 'Customer not found' : 'Customer 360'), h('p', { class: 'muted mono' }, userId))),
        view.error
          ? h(
              'div',
              { class: 'inline-error', role: 'alert', testid: 'customer-error' },
              h('strong', {}, view.error.status === 404 ? 'No customer with this id. ' : 'The Customer 360 could not load. '),
              errText(view.error),
              ' ',
              h('button', { type: 'button', class: 'btn btn--small', onclick: load, testid: 'customer-retry' }, 'Try again'),
            )
          : h('p', { class: 'loading', testid: 'customer-loading' }, 'Loading the Customer 360…'),
      );
      return;
    }
    const d = view.data;
    const v = selected();
    if (v) view.selectedVin = v.vin;
    replace(
      main,
      pageHead(d),
      view.error ? h('div', { class: 'banner banner--bad', role: 'alert' }, `Refresh failed: ${errText(view.error)}. The page shows the last data.`) : null,
      d.partial ? h('div', { class: 'banner banner--warn', role: 'status', testid: 'partial-banner' }, 'Some parts are unavailable. The page shows all data that is available. Each card names the part that failed.') : null,
      h('div', { class: 'grid grid--3' }, profileCard(d), crmCard(d), summaryCard(d)),
      vehiclesCard(d),
      v ? vehiclePanel(v) : null,
      h('div', { class: 'grid grid--2' }, alertsCard(d), casesCard(d)),
    );
  }

  function pageHead(d) {
    const c = isError(d.customer) ? null : d.customer;
    return h(
      'div',
      { class: 'page-head' },
      h(
        'div',
        {},
        h('div', { class: 'breadcrumb' }, h('a', { href: '#/search' }, 'Customer search'), ' / Customer 360'),
        h('h1', { tabindex: '-1', testid: 'customer-name' }, fullName()),
        h(
          'div',
          { class: 'page-head__meta' },
          h('span', { testid: 'customer-email' }, c?.email || (!isError(d.crmContact) && d.crmContact?.email) || '—'),
          h('span', { class: 'mono', testid: 'customer-user-id' }, userId),
          c?.role ? chip(words(c.role), c.role === 'AGENT' ? 'warn' : 'neutral', { testid: 'customer-role' }) : null,
        ),
      ),
      h('div', { class: 'head-actions' }, h('button', { type: 'button', class: 'btn', testid: 'customer-refresh', onclick: load }, 'Refresh')),
    );
  }

  const kv = (label, value, testid) => [h('dt', {}, label), h('dd', { testid }, value)];

  function profileCard(d) {
    if (isError(d.customer)) return card({ title: 'Profile', testid: 'profile-card' }, slotError(d.customer.error, 'customer-error'));
    const c = d.customer;
    const crm = isError(d.crmContact) ? null : d.crmContact;
    return card(
      { title: 'Profile', testid: 'profile-card' },
      h('dl', { class: 'kv' }, kv('Name', c.name), kv('Email', c.email), kv('Phone', crm?.phone || c.phone || '—', 'customer-phone'), kv('User id', h('span', { class: 'mono' }, c.userId)), kv('Customer since', fmtDateTime(c.createdAt))),
    );
  }

  function crmCard(d) {
    if (isError(d.crmContact)) return card({ title: 'CRM contact', testid: 'crm-card' }, slotError(d.crmContact.error, 'crm-error'));
    const c = d.crmContact;
    return card(
      { title: 'CRM contact', testid: 'crm-card' },
      h(
        'dl',
        { class: 'kv' },
        kv('Tier', chip(c.tier || '—', TIER_TONE[c.tier] || 'neutral', { testid: 'crm-tier' })),
        kv('Lifetime value', h('span', { class: 'num' }, fmtUsd(c.lifetimeValueUsd)), 'crm-ltv'),
        kv('Contact id', h('span', { class: 'mono' }, c.id), 'crm-contact-id'),
        kv('Marketing', c.marketingOptIn === undefined ? '—' : c.marketingOptIn ? 'Opted in' : 'Opted out'),
        kv('In CRM since', fmtDateTime(c.createdAt)),
      ),
    );
  }

  function summaryCard(d) {
    const count = (slot, pred = () => true) => (Array.isArray(slot) ? String(slot.filter(pred).length) : '—');
    const openRequests = vehicles().reduce((n, v) => n + (Array.isArray(v.serviceRequests) ? v.serviceRequests.filter((r) => r.status !== 'DECLINED').length : 0), 0);
    const stat = (label, value, testid) => h('div', { class: 'stat' }, h('div', { class: 'stat__value', testid }, value), h('div', { class: 'stat__label' }, label));
    return card(
      { title: 'Summary', testid: 'summary-card' },
      h(
        'div',
        { class: 'stats' },
        stat('Vehicles', count(d.vehicles), 'summary-vehicles'),
        stat('Open CRM cases', count(d.crmCases, (c) => !['CLOSED', 'RESOLVED'].includes(c.status)), 'summary-open-cases'),
        stat('Unread alerts', count(d.alerts, (a) => !a.read), 'summary-unread-alerts'),
        stat('Service requests', Array.isArray(d.vehicles) ? String(openRequests) : '—', 'summary-service-requests'),
      ),
    );
  }

  const lockChip = (s, attrs = {}) =>
    !s || isError(s) || typeof s.locked !== 'boolean' ? chip('Unknown', 'neutral', attrs) : s.locked ? chip('Locked', 'ok', attrs) : chip('Unlocked', 'warn', attrs);

  const energy = (s) => (!s || isError(s) ? '—' : typeof s.batteryPct === 'number' ? `Battery ${fmtPct(s.batteryPct)}` : typeof s.fuelPct === 'number' ? `Fuel ${fmtPct(s.fuelPct)}` : '—');

  function selectVehicle(vin) {
    view.selectedVin = vin;
    history.replaceState(null, '', `#/customers/${encodeURIComponent(userId)}?vin=${encodeURIComponent(vin)}`);
    paint();
    main.querySelector('[data-testid="vehicle-panel"] h2')?.focus();
  }

  function vehiclesCard(d) {
    if (isError(d.vehicles)) return card({ title: 'Vehicles', testid: 'vehicles-card' }, slotError(d.vehicles.error, 'vehicles-error'));
    const rows = d.vehicles.map((v) => {
      const s = v.status;
      const isSel = v.vin === view.selectedVin;
      return h(
        'tr',
        { testid: 'vehicle-row', 'data-vin': v.vin, class: isSel ? 'is-selected' : '', 'aria-selected': isSel ? 'true' : 'false' },
        h('td', {}, h('button', { type: 'button', class: 'link-button', testid: 'vehicle-select', 'aria-pressed': isSel ? 'true' : 'false', onclick: () => selectVehicle(v.vin) }, v.nickname || v.model)),
        h('td', {}, `${v.model}${v.trim ? ` · ${v.trim}` : ''}`),
        h('td', { class: 'num' }, v.year),
        h('td', {}, chip(v.powertrain, v.powertrain === 'EV' ? 'info' : 'neutral')),
        h('td', { class: 'mono', testid: 'vehicle-vin' }, v.vin),
        h('td', {}, isError(s) ? chip('Status unavailable', 'bad') : lockChip(s)),
        h('td', {}, energy(s)),
        h('td', { class: 'num' }, isError(s) ? '—' : fmtMi(s?.rangeMi)),
        h('td', {}, isError(s) ? '—' : chip(words(s?.connectivity), tone(s?.connectivity))),
      );
    });
    return card(
      { title: `Vehicles (${d.vehicles.length})`, testid: 'vehicles-card', cls: 'card--flush' },
      table({
        testid: 'vehicles-table',
        caption: 'Vehicles of the customer',
        columns: [{ label: 'Vehicle' }, { label: 'Model' }, { label: 'Year', cls: 'num' }, { label: 'Powertrain' }, { label: 'VIN' }, { label: 'Lock' }, { label: 'Energy' }, { label: 'Range', cls: 'num' }, { label: 'Connectivity' }],
        rows,
        empty: 'The customer has no vehicles.',
        emptyTestid: 'vehicles-empty',
      }),
    );
  }

  // ---- Vehicle panel ---------------------------------------------------------------------------

  function vehiclePanel(v) {
    return h(
      'section',
      { class: 'vehicle-panel', testid: 'vehicle-panel', 'data-vin': v.vin, 'aria-label': `Vehicle ${v.nickname}` },
      h(
        'header',
        { class: 'vehicle-panel__head' },
        h('h2', { tabindex: '-1' }, h('span', { testid: 'vehicle-panel-name' }, v.nickname || v.model), h('span', { class: 'muted' }, ` · ${v.model} ${v.year || ''}`)),
        h('span', { class: 'mono vehicle-panel__vin', testid: 'vehicle-panel-vin' }, v.vin),
        chip(v.powertrain, v.powertrain === 'EV' ? 'info' : 'neutral'),
      ),
      h('div', { class: 'grid grid--3' }, statusCard(v), commandsCard(v), chargeCard(v)),
      h('div', { class: 'grid grid--3' }, batteryCard(v)),
      h('div', { class: 'grid grid--2-1' }, serviceRequestsCard(v), bookingCard(v)),
    );
  }

  function statusCard(v) {
    const s = v.status;
    if (isError(s)) return card({ title: 'Live status', testid: 'status-card', headingLevel: 'h3' }, slotError(s.error, 'status-error'));
    const openDoors = Object.entries(s.doors || {})
      .filter(([, x]) => x === 'OPEN')
      .map(([k]) => k.toUpperCase());
    const charging = s.charging ? `${words(s.charging.state)}${s.charging.active && s.charging.rateKw ? ` · ${s.charging.rateKw} kW` : ''}` : null;
    return card(
      { title: 'Live status', testid: 'status-card', headingLevel: 'h3' },
      h(
        'dl',
        { class: 'kv kv--status' },
        kv('Lock', lockChip(s, { testid: 'status-locked' })),
        typeof s.batteryPct === 'number' ? kv('Battery', fmtPct(s.batteryPct), 'status-battery') : null,
        typeof s.fuelPct === 'number' ? kv('Fuel', fmtPct(s.fuelPct), 'status-fuel') : null,
        kv('Range', fmtMi(s.rangeMi), 'status-range'),
        kv('Connectivity', chip(words(s.connectivity), tone(s.connectivity), { testid: 'status-connectivity' })),
        kv('Odometer', fmtMi(s.odometerMi), 'status-odometer'),
        charging ? kv('Charging', charging, 'status-charging') : null,
        kv('Doors', openDoors.length ? chip(`Open: ${openDoors.join(', ')}`, 'warn') : 'All closed', 'status-doors'),
        kv('Engine', s.engineOn ? 'On' : 'Off', 'status-engine'),
        kv('Updated', fmtDateTime(s.updatedAt), 'status-updated'),
      ),
    );
  }

  function progressEl(vin) {
    const f = view.flash[vin]?.command;
    if (!f) return h('div', { class: 'cmd-progress is-idle', testid: 'cmd-progress', 'data-status': 'IDLE', role: 'status', 'aria-live': 'polite' }, 'No command sent in this view.');
    return h(
      'div',
      { class: `cmd-progress cmd-progress--${tone(f.status)}`, testid: 'cmd-progress', 'data-status': f.status, 'data-type': f.type, role: 'status', 'aria-live': 'polite' },
      h('div', { class: 'cmd-progress__line' }, h('strong', {}, f.type), ' ', chip(words(f.status), tone(f.status), { testid: 'cmd-status' }), f.reason ? h('span', { class: 'muted' }, ` ${words(f.reason)}`) : null),
      h('ol', { class: 'steps' }, f.steps.map((st) => h('li', { class: `steps__item steps__item--${tone(st)}` }, words(st)))),
      f.message ? h('div', { class: 'small muted', testid: 'cmd-message' }, f.message) : null,
    );
  }

  function refreshProgress(vin) {
    const el = main.querySelector(`[data-testid="vehicle-panel"][data-vin="${vin}"] [data-testid="cmd-progress"]`);
    if (el) el.replaceWith(progressEl(vin));
  }

  async function runCommand(v, type) {
    const vin = v.vin;
    view.busy[vin] = true;
    view.flash[vin] = { ...view.flash[vin], command: { type, status: 'SENDING', steps: ['SENDING'], message: 'care-bff sends the command to vehicle-service.' } };
    paint();
    const logId = logEntry({ action: `COMMAND_${type}`, outcome: 'PENDING', vin, detail: `${type} sent.` });
    let command;
    let note;
    try {
      const { data, correlationId } = await api.sendCommand(vin, type);
      command = data.command;
      note = data.caseNote;
      activity.update(logId, { correlationId });
    } catch (err) {
      view.busy[vin] = false;
      view.flash[vin].command = { type, status: 'FAILED', steps: ['SENDING', 'FAILED'], reason: err.code, message: errText(err), error: true };
      activity.update(logId, { outcome: 'FAILED', detail: `${type} failed: ${err.message}`, correlationId: err.correlationId });
      paint();
      return;
    }
    const f = view.flash[vin].command;
    f.status = command.status;
    f.steps = [command.status];
    f.commandId = command.commandId;
    f.message = `Command ${command.commandId}. ${note?.caseNumber ? `CRM case note ${note.caseNumber}.` : note?.error || ''}`;
    refreshProgress(vin);
    let polls = 0;
    let unknown = false;
    while (!FINAL.has(f.status) && polls < POLL_MAX) {
      await sleep(POLL_MS);
      polls += 1;
      try {
        const c = await api.command(vin, command.commandId);
        if (c.status !== f.status) f.steps.push(c.status);
        f.status = c.status;
        f.reason = c.reason;
      } catch (err) {
        if (err.status === 401) return;
        unknown = polls >= 5;
        if (unknown) break;
      }
      refreshProgress(vin);
    }
    view.busy[vin] = false;
    if (!FINAL.has(f.status)) {
      f.message = `${f.message} The final state is not known after ${polls} polls. The live status below is refreshed.`;
    }
    const ok = f.status === 'SUCCEEDED';
    activity.update(logId, {
      outcome: ok ? 'OK' : f.status === 'FAILED' ? 'FAILED' : 'PENDING',
      detail: `${type}: ${words(f.status)}${f.reason ? ` (${words(f.reason)})` : ''}. Command ${command.commandId}.${note?.caseNumber ? ` Case note ${note.caseNumber}.` : ''}`,
    });
    await load();
  }

  function commandsCard(v) {
    const busy = !!view.busy[v.vin];
    const f = view.flash[v.vin]?.command;
    const s = isError(v.status) ? null : v.status;
    return card(
      { title: 'Remote commands', testid: 'commands-card', headingLevel: 'h3' },
      h(
        'div',
        { class: 'btn-row' },
        h('button', { type: 'button', class: 'btn btn--primary', testid: 'cmd-lock', disabled: busy, 'aria-disabled': busy ? 'true' : null, onclick: () => runCommand(v, 'LOCK') }, 'Lock'),
        h('button', { type: 'button', class: 'btn', testid: 'cmd-unlock', disabled: busy, 'aria-disabled': busy ? 'true' : null, onclick: () => runCommand(v, 'UNLOCK') }, 'Unlock'),
        s?.connectivity === 'OFFLINE' ? chip('Vehicle offline', 'bad') : null,
      ),
      progressEl(v.vin),
      f?.error ? h('div', { class: 'inline-error', role: 'alert', testid: 'cmd-error' }, f.message) : null,
      h('p', { class: 'small muted' }, 'Agent commands need no PIN. care-bff writes a CRM case note for each command.'),
    );
  }

  function chargeCard(v) {
    const title = 'Charge limits';
    if (v.powertrain === 'ICE' || v.chargeSettings === null) return card({ title, testid: 'charge-card', headingLevel: 'h3' }, h('p', { class: 'empty', testid: 'charge-not-supported' }, 'This vehicle has no charging (ICE).'));
    if (isError(v.chargeSettings)) return card({ title, testid: 'charge-card', headingLevel: 'h3' }, slotError(v.chargeSettings.error, 'charge-error'));
    const cs = v.chargeSettings;
    const draft = view.drafts[`charge:${v.vin}`] || {};
    const flash = view.flash[v.vin]?.charge;
    const select = (key, testid) => {
      const value = draft[key] ?? cs[key];
      return h(
        'select',
        {
          class: 'input',
          testid,
          onchange: (e) => {
            view.drafts[`charge:${v.vin}`] = { ...(view.drafts[`charge:${v.vin}`] || {}), [key]: Number(e.target.value) };
          },
        },
        LIMITS.map((n) => h('option', { value: String(n), selected: n === value }, `${n} %`)),
      );
    };
    const ac = select('acTargetPct', 'charge-ac-select');
    const dc = select('dcTargetPct', 'charge-dc-select');
    const save = h('button', { type: 'submit', class: 'btn btn--primary', testid: 'charge-save' }, 'Save limits');
    const form = h(
      'form',
      {
        class: 'form',
        testid: 'charge-form',
        onsubmit: async (e) => {
          e.preventDefault();
          const body = { acTargetPct: Number(ac.value), dcTargetPct: Number(dc.value) };
          save.disabled = true;
          save.textContent = 'Saving…';
          try {
            const { data, correlationId } = await api.updateChargeSettings(v.vin, body);
            const n = data.caseNote;
            view.flash[v.vin] = { ...view.flash[v.vin], charge: { ok: true, text: `Saved: AC ${data.chargeSettings.acTargetPct} %, DC ${data.chargeSettings.dcTargetPct} %. ${n?.caseNumber ? `CRM case note ${n.caseNumber}.` : n?.error || ''}` } };
            delete view.drafts[`charge:${v.vin}`];
            logEntry({ action: 'CHARGE_LIMITS', outcome: 'OK', vin: v.vin, detail: `AC ${cs.acTargetPct} % → ${body.acTargetPct} %, DC ${cs.dcTargetPct} % → ${body.dcTargetPct} %.`, correlationId });
            await load();
          } catch (err) {
            view.flash[v.vin] = { ...view.flash[v.vin], charge: { ok: false, text: errText(err) } };
            logEntry({ action: 'CHARGE_LIMITS', outcome: 'FAILED', vin: v.vin, detail: err.message, correlationId: err.correlationId });
            paint();
          }
        },
      },
      h('div', { class: 'form-row' }, field('AC limit', ac), field('DC limit', dc)),
      h('div', { class: 'btn-row' }, save, h('span', { class: 'small muted', testid: 'charge-current' }, `Saved now: AC ${cs.acTargetPct} % · DC ${cs.dcTargetPct} %`)),
      flash ? h('div', { class: flash.ok ? 'form-ok' : 'inline-error', role: flash.ok ? 'status' : 'alert', testid: flash.ok ? 'charge-result' : 'charge-error' }, flash.text) : null,
    );
    return card({ title, testid: 'charge-card', headingLevel: 'h3' }, form, h('p', { class: 'small muted' }, `Off-peak mode: ${words(cs.offPeakMode)} · ${cs.schedules?.length || 0} schedule(s).`));
  }

  // battery-insights-service belongs to the Vehicle Data team and is in development. care-bff checks its values;
  // a rejected answer arrives here as an error slot, so the card never shows a value that is not possible.
  function batteryCard(v) {
    const at = { title: 'Battery health', testid: 'battery-card', headingLevel: 'h3' };
    const b = v.batteryInsights;
    if (v.powertrain === 'ICE' || !b) return card(at, h('p', { class: 'empty', testid: 'battery-not-supported' }, 'This vehicle has no traction battery (ICE).'));
    if (isError(b)) return card(at, slotError(b.error, 'battery-error'));
    if (b.status === 'COMPUTING') return card(at, h('p', { class: 'empty', testid: 'battery-computing' }, 'Calculating battery health. Try again later.'));
    return card(
      at,
      h(
        'dl',
        { class: 'kv' },
        kv('Health', fmtPct(b.stateOfHealthPct), 'battery-health'),
        kv('Full-charge range', fmtMi(b.fullChargeRangeMi), 'battery-range'),
        kv('Confidence', chip(words(b.rangeConfidence), b.rangeConfidence === 'LOW' ? 'warn' : 'neutral', { testid: 'battery-confidence' })),
        kv('Degradation', `${b.degradationPctPerYear} % per year`, 'battery-degradation'),
        kv('Calculated', b.stale ? [fmtDateTime(b.computedAt), ' ', chip('Out of date', 'warn', { testid: 'battery-stale' })] : fmtDateTime(b.computedAt), 'battery-computed'),
      ),
      h('p', { class: 'muted' }, 'From battery-insights-service (Vehicle Data team).'),
    );
  }

  function serviceRequestsCard(v) {
    const title = 'Service requests';
    if (isError(v.serviceRequests)) return card({ title, testid: 'service-requests-card', headingLevel: 'h3' }, slotError(v.serviceRequests.error, 'service-requests-error'));
    const dealer = (id) => centers().find((c) => c.id === id)?.name || id;
    const list = [...v.serviceRequests].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    const rows = list.map((r) =>
      h(
        'tr',
        { testid: 'service-request-row', 'data-request-id': r.requestId, 'data-status': r.status },
        h('td', { class: 'mono' }, r.requestId),
        h('td', {}, chip(words(r.status), tone(r.status), { testid: 'service-request-status' })),
        h('td', { class: 'nowrap' }, dealer(r.serviceCenterId)),
        h('td', { class: 'nowrap' }, fmtDate(r.preferredDate)),
        h('td', { class: 'mono' }, r.dmsAppointmentId || '—'),
        h('td', {}, words(r.channel)),
        h('td', { class: 'nowrap', title: fmtDateTime(r.createdAt) }, fmtDate(r.createdAt)),
      ),
    );
    return card(
      { title: `${title} (${list.length})`, testid: 'service-requests-card', headingLevel: 'h3', cls: 'card--flush' },
      table({
        testid: 'service-requests-table',
        caption: 'Service requests of the vehicle',
        columns: [{ label: 'Request' }, { label: 'Status' }, { label: 'Dealer' }, { label: 'Date' }, { label: 'DMS appt.' }, { label: 'Channel' }, { label: 'Created' }],
        rows,
        empty: 'No service requests for this vehicle.',
        emptyTestid: 'service-requests-empty',
      }),
    );
  }

  function bookingCard(v) {
    const key = `book:${v.vin}`;
    const draft = view.drafts[key] || {};
    const keep = (k) => (e) => {
      view.drafts[key] = { ...(view.drafts[key] || {}), [k]: e.target.value };
    };
    const list = centers();
    const centersError = isError(view.data.serviceCenters) ? view.data.serviceCenters.error : null;
    const dealerSel = h(
      'select',
      { class: 'input', testid: 'book-dealer', required: true, disabled: !list.length, onchange: keep('serviceCenterId') },
      h('option', { value: '' }, list.length ? 'Select a dealer' : 'No dealers available'),
      list.map((c) => h('option', { value: c.id, selected: draft.serviceCenterId === c.id }, `${c.name} (${c.id})`)),
    );
    const date = h('input', { type: 'date', class: 'input', testid: 'book-date', required: true, min: dateInDays(0), value: draft.preferredDate || dateInDays(7), oninput: keep('preferredDate') });
    const notes = h('textarea', { class: 'input', testid: 'book-notes', rows: '2', maxlength: '500', placeholder: 'Concern, for example "Rattle in the rear door"', oninput: keep('notes') });
    notes.value = draft.notes || '';
    const submit = h('button', { type: 'submit', class: 'btn btn--primary', testid: 'book-submit', disabled: !list.length }, 'Book service');
    const flash = view.flash[v.vin]?.booking;
    const local = h('div', { class: 'inline-error', role: 'alert', testid: 'book-validation', hidden: true });
    return card(
      { title: 'Book service', testid: 'book-card', headingLevel: 'h3' },
      centersError ? slotError(centersError, 'service-centers-error') : null,
      h(
        'form',
        {
          class: 'form',
          testid: 'book-form',
          onsubmit: async (e) => {
            e.preventDefault();
            local.hidden = true;
            if (!dealerSel.value || !date.value) {
              local.textContent = 'Select a dealer and a date.';
              local.hidden = false;
              return;
            }
            const body = { serviceCenterId: dealerSel.value, preferredDate: date.value };
            if (notes.value.trim()) body.notes = notes.value.trim();
            submit.disabled = true;
            submit.textContent = 'Booking…';
            const dealerName = list.find((c) => c.id === body.serviceCenterId)?.name || body.serviceCenterId;
            try {
              const { data, correlationId } = await api.bookService(v.vin, body);
              view.flash[v.vin] = { ...view.flash[v.vin], booking: { ok: data.status !== 'DECLINED', status: data.status, text: `Service request ${data.requestId}: ${words(data.status)}. ${dealerName}, ${fmtDate(body.preferredDate)}.` } };
              delete view.drafts[key];
              logEntry({ action: 'BOOK_SERVICE', outcome: data.status === 'DECLINED' ? 'FAILED' : 'OK', vin: v.vin, detail: `${data.requestId} ${data.status} at ${dealerName} on ${body.preferredDate}.`, correlationId });
              await load();
            } catch (err) {
              view.flash[v.vin] = { ...view.flash[v.vin], booking: { ok: false, text: errText(err) } };
              logEntry({ action: 'BOOK_SERVICE', outcome: 'FAILED', vin: v.vin, detail: err.message, correlationId: err.correlationId });
              paint();
            }
          },
        },
        field('Dealer', dealerSel),
        field('Preferred date', date),
        field('Notes', notes, { hint: 'Optional. Up to 500 characters.' }),
        local,
        h('div', { class: 'btn-row' }, submit),
        flash
          ? h('div', { class: flash.ok ? 'form-ok' : 'inline-error', role: flash.ok ? 'status' : 'alert', testid: flash.ok ? 'book-result' : 'book-error' }, flash.status ? chip(words(flash.status), tone(flash.status), { testid: 'book-result-status' }) : null, ' ', flash.text)
          : null,
      ),
    );
  }

  // ---- Alerts and CRM cases --------------------------------------------------------------------

  function alertsCard(d) {
    if (isError(d.alerts)) return card({ title: 'Alerts', testid: 'alerts-card' }, slotError(d.alerts.error, 'alerts-error'));
    const nick = (vin) => vehicles().find((v) => v.vin === vin)?.nickname || vin || '—';
    const rows = d.alerts.map((a) =>
      h(
        'tr',
        { testid: 'alert-row', 'data-alert-id': a.id, 'data-type': a.type, class: a.read ? '' : 'is-unread' },
        h('td', {}, chip(words(a.severity), tone(a.severity))),
        h('td', { class: 'wide' }, h('div', { class: 'strong', testid: 'alert-title' }, a.title), h('div', { class: 'small muted' }, a.body)),
        h('td', {}, nick(a.vin)),
        h('td', { class: 'nowrap' }, fmtDateTime(a.createdAt)),
        h('td', {}, a.read ? 'Read' : chip('Unread', 'info')),
      ),
    );
    return card(
      { title: `Alerts (${d.alerts.length})`, testid: 'alerts-card', cls: 'card--flush' },
      table({ testid: 'alerts-table', caption: 'Alerts of the customer', columns: [{ label: 'Severity' }, { label: 'Alert' }, { label: 'Vehicle' }, { label: 'Created' }, { label: 'Read' }], rows, empty: 'No alerts.', emptyTestid: 'alerts-empty' }),
    );
  }

  function casesCard(d) {
    const parts = [];
    if (isError(d.crmCases)) parts.push(slotError(d.crmCases.error, 'cases-error'));
    else {
      const list = [...d.crmCases].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
      parts.push(
        table({
          testid: 'cases-table',
          caption: 'CRM cases of the customer',
          columns: [{ label: 'Case' }, { label: 'Subject' }, { label: 'Status' }, { label: 'Created' }],
          rows: list.map((c) =>
            h(
              'tr',
              { testid: 'case-row', 'data-case-number': c.caseNumber },
              h('td', { class: 'mono' }, c.caseNumber),
              h('td', { testid: 'case-subject', class: 'wide' }, c.subject),
              h('td', {}, chip(words(c.status), tone(c.status), { testid: 'case-status' })),
              h('td', { class: 'nowrap' }, fmtDateTime(c.createdAt)),
            ),
          ),
          empty: 'No CRM cases.',
          emptyTestid: 'cases-empty',
        }),
      );
    }
    parts.push(caseForm(d));
    return card({ title: `CRM cases${Array.isArray(d.crmCases) ? ` (${d.crmCases.length})` : ''}`, testid: 'cases-card', cls: 'card--flush' }, parts);
  }

  function caseForm() {
    const key = 'case';
    const draft = view.drafts[key] || {};
    const keep = (k) => (e) => {
      view.drafts[key] = { ...(view.drafts[key] || {}), [k]: e.target.value };
    };
    const subject = h('input', { type: 'text', class: 'input', testid: 'case-subject-input', required: true, maxlength: '200', value: draft.subject || '', oninput: keep('subject') });
    const description = h('textarea', { class: 'input', testid: 'case-description-input', rows: '3', maxlength: '4000', oninput: keep('description') });
    description.value = draft.description || '';
    const vinSel = h(
      'select',
      { class: 'input', testid: 'case-vin-select', onchange: keep('vin') },
      h('option', { value: '' }, 'No vehicle'),
      vehicles().map((v) => h('option', { value: v.vin, selected: draft.vin === v.vin }, `${v.nickname} (${v.vin})`)),
    );
    const submit = h('button', { type: 'submit', class: 'btn btn--primary', testid: 'case-submit' }, 'Log case');
    const local = h('div', { class: 'inline-error', role: 'alert', testid: 'case-validation', hidden: true });
    const flash = view.caseFlash;
    return h(
      'form',
      {
        class: 'form form--inset',
        testid: 'case-form',
        onsubmit: async (e) => {
          e.preventDefault();
          local.hidden = true;
          if (!subject.value.trim()) {
            local.textContent = 'Type a subject.';
            local.hidden = false;
            subject.focus();
            return;
          }
          const body = { subject: subject.value.trim(), description: description.value.trim() };
          if (vinSel.value) body.vin = vinSel.value;
          submit.disabled = true;
          submit.textContent = 'Logging…';
          try {
            const { data, correlationId } = await api.logCase(userId, body);
            view.caseFlash = { ok: true, text: `Case ${data.caseNumber} logged: ${data.subject}.` };
            delete view.drafts[key];
            logEntry({ action: 'LOG_CASE', outcome: 'OK', vin: body.vin, detail: `${data.caseNumber}: ${data.subject}`, correlationId });
            await load();
          } catch (err) {
            view.caseFlash = { ok: false, text: errText(err) };
            logEntry({ action: 'LOG_CASE', outcome: 'FAILED', vin: body.vin, detail: err.message, correlationId: err.correlationId });
            paint();
          }
        },
      },
      h('h3', { class: 'form__title' }, 'Log a case'),
      h('div', { class: 'form-row' }, field('Subject', subject), field('Vehicle', vinSel)),
      field('Description', description),
      local,
      h('div', { class: 'btn-row' }, submit),
      flash ? h('div', { class: flash.ok ? 'form-ok' : 'inline-error', role: flash.ok ? 'status' : 'alert', testid: flash.ok ? 'case-result' : 'case-error' }, flash.text) : null,
    );
  }

  paint();
  await load();
}
