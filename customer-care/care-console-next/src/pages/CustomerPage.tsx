// Customer 360 of Care Console 2.0: a hero band, vehicle tiles with a tabbed workspace,
// and a side column with the profile, the alerts and the CRM cases. A failed part shows inline.
import { useCallback, useEffect, useState } from 'react';
import { api, errorText, ApiError } from '../api/client';
import { isFailure, type Customer360, type Vehicle } from '../api/types';
import { Panel, PartFailure } from '../components/Panel';
import { Pill } from '../components/Pill';
import { Tabs } from '../components/Tabs';
import { fmtDateTime, fmtMi, fmtPct, fmtUsd, initials, words } from '../lib/format';
import { Link, useRouter } from '../lib/router';
import { useSession } from '../lib/session';
import { AlertsPanel } from './customer/AlertsPanel';
import { CasesPanel } from './customer/CasesPanel';
import { ChargeLimits } from './customer/ChargeLimits';
import s from './customer/Customer.module.css';
import { BatteryHealth } from './customer/BatteryHealth';
import { LiveStatus, LockPill } from './customer/LiveStatus';
import { RemoteCommands } from './customer/RemoteCommands';
import { ServicePanel } from './customer/ServicePanel';
import { useCustomer360 } from './customer/useCustomer360';

const TIER_CLASS: Record<string, string> = { PLATINUM: s.tierPlatinum, GOLD: s.tierGold, SILVER: s.tierSilver, BRONZE: s.tierBronze };

function nameOf(d: Customer360 | null, userId: string): string {
  if (d && !isFailure(d.customer) && d.customer?.name) return d.customer.name;
  if (d && !isFailure(d.crmContact) && d.crmContact?.firstName) return `${d.crmContact.firstName} ${d.crmContact.lastName || ''}`.trim();
  return userId;
}

export function CustomerPage({ load = api.customer }: { load?: typeof api.customer }) {
  const { route, navigate } = useRouter();
  const { setLastCustomer } = useSession();
  const userId = route.segments[1] || '';
  const { data, error, loading, reload } = useCustomer360(userId, load);
  const name = nameOf(data, userId);
  const vehicles: Vehicle[] = data && Array.isArray(data.vehicles) ? data.vehicles : [];
  const wanted = route.query.get('vin');
  const selected = vehicles.find((v) => v.vin === wanted) || vehicles[0] || null;
  const [tab, setTab] = useState('status');

  useEffect(() => {
    if (data) setLastCustomer({ userId, name });
    document.title = `${name} · Customer 360 · Care Console 2.0`;
  }, [data, userId, name, setLastCustomer]);

  const refresh = useCallback(() => reload(), [reload]);

  const select = (vin: string) => navigate(`customers/${encodeURIComponent(userId)}?vin=${encodeURIComponent(vin)}`, { replace: true });

  if (!data) {
    const notFound = error instanceof ApiError && error.status === 404;
    return (
      <div className={s.page}>
        <div className={s.crumbs}>
          <Link to="">Search</Link> › Customer 360
        </div>
        <h1 className={s.loadingTitle}>{notFound ? 'Customer not found' : 'Customer 360'}</h1>
        {error ? (
          <div className={s.inlineError} role="alert" data-qa="c360-load-error">
            <strong>{notFound ? 'No customer with this id. ' : 'The Customer 360 could not load. '}</strong>
            {errorText(error)}{' '}
            <button type="button" className="cn-btn" onClick={refresh} data-qa="c360-retry-btn">
              Try again
            </button>
          </div>
        ) : (
          <div className={s.skeleton} data-qa="c360-loading" aria-busy="true">
            Loading the Customer 360…
          </div>
        )}
      </div>
    );
  }

  const c = isFailure(data.customer) ? null : data.customer;
  const crm = isFailure(data.crmContact) ? null : data.crmContact;
  const count = <T,>(slot: T[] | unknown, pred: (x: T) => boolean = () => true) => (Array.isArray(slot) ? String((slot as T[]).filter(pred).length) : '—');
  const openRequests = vehicles.reduce((n, v) => n + (Array.isArray(v.serviceRequests) ? v.serviceRequests.filter((r) => r.status !== 'DECLINED').length : 0), 0);

  return (
    <div className={s.page} data-qa="c360-page">
      <div className={s.crumbs}>
        <Link to="">Search</Link> › Customer 360
      </div>

      <section className={s.hero} aria-labelledby="c360-name" data-qa="c360-hero">
        <span className={s.heroAvatar} aria-hidden="true">
          {initials(name)}
        </span>
        <div className={s.heroMain}>
          <h1 id="c360-name" tabIndex={-1} data-qa="c360-title">
            {name}
          </h1>
          <div className={s.heroMeta}>
            <span data-qa="c360-mail">{c?.email || crm?.email || '—'}</span>
            <span className="mono" data-qa="c360-uid">
              {userId}
            </span>
            {c?.role ? <Pill tone={c.role === 'AGENT' ? 'caution' : 'plain'}>{words(c.role)}</Pill> : null}
          </div>
        </div>
        <dl className={s.heroFacts}>
          <div>
            <dt>CRM tier</dt>
            <dd>{crm ? <span className={`${s.tier} ${TIER_CLASS[crm.tier || ''] || ''}`} data-qa="tier-badge">{crm.tier || '—'}</span> : '—'}</dd>
          </div>
          <div>
            <dt>Lifetime value</dt>
            <dd data-qa="ltv-value">{crm ? fmtUsd(crm.lifetimeValueUsd) : '—'}</dd>
          </div>
          <div>
            <dt>Vehicles</dt>
            <dd data-qa="kpi-vehicles">{count(data.vehicles)}</dd>
          </div>
          <div>
            <dt>Open CRM cases</dt>
            <dd data-qa="kpi-open-cases">{count<{ status: string }>(data.crmCases, (x) => !['CLOSED', 'RESOLVED'].includes(x.status))}</dd>
          </div>
          <div>
            <dt>Unread alerts</dt>
            <dd data-qa="kpi-unread-alerts">{count<{ read?: boolean }>(data.alerts, (a) => !a.read)}</dd>
          </div>
          <div>
            <dt>Service requests</dt>
            <dd data-qa="kpi-service-requests">{Array.isArray(data.vehicles) ? String(openRequests) : '—'}</dd>
          </div>
        </dl>
        <button type="button" className={`cn-btn ${s.refresh}`} onClick={refresh} disabled={loading} data-qa="c360-refresh-btn">
          {loading ? 'Refreshing…' : 'Refresh'}
        </button>
      </section>

      {error ? (
        <div className={s.banner} role="alert" data-qa="c360-refresh-error">
          Refresh failed: {errorText(error)}. The page shows the last data.
        </div>
      ) : null}
      {data.partial ? (
        <div className={s.bannerWarn} role="status" data-qa="degraded-notice">
          Some parts are unavailable. The page shows all data that is available. Each panel names the part that failed.
        </div>
      ) : null}

      <div className={s.layout}>
        <div className={s.mainCol}>
          <Panel title={`Vehicles${Array.isArray(data.vehicles) ? ` (${vehicles.length})` : ''}`} qa="fleet-panel">
            {isFailure(data.vehicles) ? (
              <PartFailure text={data.vehicles.error} qa="fleet-failure" />
            ) : !vehicles.length ? (
              <p className={s.muted} data-qa="fleet-none">
                The customer has no vehicles.
              </p>
            ) : (
              <div className={s.tiles} role="group" aria-label="Select a vehicle">
                {vehicles.map((v) => {
                  const st = isFailure(v.status) ? null : v.status;
                  const on = selected?.vin === v.vin;
                  return (
                    <button
                      key={v.vin}
                      type="button"
                      className={`${s.tile} ${on ? s.tileOn : ''}`}
                      aria-pressed={on}
                      onClick={() => select(v.vin)}
                      data-qa="vehicle-tile"
                      data-vehicle-vin={v.vin}
                    >
                      <span className={s.tileTop}>
                        <span className={s.tileName}>{v.nickname || v.model}</span>
                        <Pill tone={v.powertrain === 'EV' ? 'info' : 'plain'}>{v.powertrain}</Pill>
                      </span>
                      <span className={s.tileModel}>
                        {v.model} {v.year || ''}
                        {v.trim ? ` · ${v.trim}` : ''}
                      </span>
                      <span className="mono" data-qa="vehicle-tile-vin">
                        {v.vin}
                      </span>
                      <span className={s.tileFoot}>
                        {isFailure(v.status) ? <Pill tone="danger">Status unavailable</Pill> : <LockPill status={v.status} />}
                        <span>{st ? (typeof st.batteryPct === 'number' ? `Battery ${fmtPct(st.batteryPct)}` : typeof st.fuelPct === 'number' ? `Fuel ${fmtPct(st.fuelPct)}` : '') : ''}</span>
                        <span>{st ? fmtMi(st.rangeMi) : ''}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </Panel>

          {selected ? (
            <section className={s.workspace} aria-labelledby="workspace-title" data-qa="vehicle-workspace" data-vehicle-vin={selected.vin}>
              <div className={s.workspaceHead}>
                <h2 id="workspace-title" data-qa="workspace-title">
                  {selected.nickname || selected.model}
                  <span className={s.muted}>
                    {' '}
                    · {selected.model} {selected.year || ''}
                  </span>
                </h2>
                <span className="mono" data-qa="workspace-vin">
                  {selected.vin}
                </span>
              </div>
              <Tabs
                label="Vehicle sections"
                active={tab}
                onChange={setTab}
                tabs={[
                  { id: 'status', label: 'Status and commands', qa: 'tab-status' },
                  { id: 'charging', label: 'Charging', qa: 'tab-charging' },
                  { id: 'service', label: 'Service', qa: 'tab-service' },
                ]}
              >
                {tab === 'status' ? (
                  <>
                    <div className={s.split}>
                      <LiveStatus status={selected.status} />
                      <RemoteCommands key={selected.vin} vehicle={selected} customerId={userId} customerName={name} onFinished={refresh} />
                    </div>
                    <BatteryHealth vehicle={selected} />
                  </>
                ) : null}
                {tab === 'charging' ? <ChargeLimits key={selected.vin} vehicle={selected} customerId={userId} customerName={name} onSaved={refresh} /> : null}
                {tab === 'service' ? <ServicePanel key={selected.vin} vehicle={selected} centers={data.serviceCenters} customerId={userId} customerName={name} onBooked={refresh} /> : null}
              </Tabs>
            </section>
          ) : null}
        </div>

        <div className={s.sideCol}>
          <Panel title="Profile and CRM" qa="profile-panel">
            {isFailure(data.customer) ? <PartFailure text={data.customer.error} qa="profile-failure" /> : null}
            {isFailure(data.crmContact) ? <PartFailure text={data.crmContact.error} qa="crm-failure" /> : null}
            <dl className={s.facts}>
              <dt>Phone</dt>
              <dd data-qa="profile-phone">{crm?.phone || c?.phone || '—'}</dd>
              <dt>Customer since</dt>
              <dd>{fmtDateTime(c?.createdAt)}</dd>
              <dt>CRM contact</dt>
              <dd className="mono" data-qa="crm-id">
                {crm?.id || '—'}
              </dd>
              <dt>Marketing</dt>
              <dd>{!crm || crm.marketingOptIn === undefined ? '—' : crm.marketingOptIn ? 'Opted in' : 'Opted out'}</dd>
              <dt>In CRM since</dt>
              <dd>{fmtDateTime(crm?.createdAt)}</dd>
            </dl>
          </Panel>
          <AlertsPanel alerts={data.alerts} vehicles={vehicles} />
          <CasesPanel cases={data.crmCases} vehicles={vehicles} customerId={userId} customerName={name} onLogged={refresh} />
        </div>
      </div>
    </div>
  );
}
