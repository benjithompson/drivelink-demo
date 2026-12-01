import type { ReactNode } from 'react';
import type { Slot, VehicleStatus } from '../../api/types';
import { isFailure } from '../../api/types';
import { PartFailure } from '../../components/Panel';
import { Pill } from '../../components/Pill';
import { fmtDateTime, fmtMi, fmtPct, toneOf, words } from '../../lib/format';
import s from './Customer.module.css';

/** "Locked", "Unlocked" or "Unknown": the same words as classic. */
export function lockWord(st: Slot<VehicleStatus> | null | undefined): 'Locked' | 'Unlocked' | 'Unknown' {
  if (!st || isFailure(st) || typeof st.locked !== 'boolean') return 'Unknown';
  return st.locked ? 'Locked' : 'Unlocked';
}

export function LockPill({ status, qa }: { status: Slot<VehicleStatus> | null | undefined; qa?: string }) {
  const w = lockWord(status);
  return (
    <Pill tone={w === 'Locked' ? 'good' : w === 'Unlocked' ? 'caution' : 'plain'} data-qa={qa}>
      {w}
    </Pill>
  );
}

export function LiveStatus({ status }: { status: Slot<VehicleStatus> | null }) {
  if (isFailure(status)) return <PartFailure text={status.error} qa="live-status-failure" />;
  if (!status) return <PartFailure text="Vehicle status unavailable" qa="live-status-failure" />;
  const open = Object.entries(status.doors || {})
    .filter(([, v]) => v === 'OPEN')
    .map(([k]) => k.toUpperCase());
  const charging = status.charging ? `${words(status.charging.state)}${status.charging.active && status.charging.rateKw ? ` · ${status.charging.rateKw} kW` : ''}` : null;
  const tile = (label: string, value: ReactNode, qa: string) => (
    <div className={s.metric}>
      <dt>{label}</dt>
      <dd data-qa={qa}>{value}</dd>
    </div>
  );
  return (
    <section className={s.live} aria-labelledby="live-status-title" data-qa="live-status">
      <h3 id="live-status-title" className={s.subhead}>
        Live status
      </h3>
      <div className={s.lockHero} data-qa="lock-hero">
        <span className={s.lockIcon} aria-hidden="true">
          {lockWord(status) === 'Unlocked' ? '🔓' : '🔒'}
        </span>
        <div>
          <div className={s.metricLabel}>Lock</div>
          <LockPill status={status} qa="lock-state" />
        </div>
      </div>
      <dl className={s.metrics}>
        {typeof status.batteryPct === 'number' ? tile('Battery', fmtPct(status.batteryPct), 'live-battery') : null}
        {typeof status.fuelPct === 'number' ? tile('Fuel', fmtPct(status.fuelPct), 'live-fuel') : null}
        {tile('Range', fmtMi(status.rangeMi), 'live-range')}
        {tile('Connectivity', <Pill tone={toneOf(status.connectivity)}>{words(status.connectivity)}</Pill>, 'live-connectivity')}
        {tile('Odometer', fmtMi(status.odometerMi), 'live-odometer')}
        {charging ? tile('Charging', charging, 'live-charging') : null}
        {tile('Doors', open.length ? <Pill tone="caution">Open: {open.join(', ')}</Pill> : 'All closed', 'live-doors')}
        {tile('Engine', status.engineOn ? 'On' : 'Off', 'live-engine')}
        {tile('Updated', fmtDateTime(status.updatedAt), 'live-updated')}
      </dl>
    </section>
  );
}
