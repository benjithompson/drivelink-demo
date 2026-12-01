import type { ReactNode } from 'react';
import type { Vehicle } from '../../api/types';
import { isFailure } from '../../api/types';
import { Empty, PartFailure } from '../../components/Panel';
import { Pill } from '../../components/Pill';
import { fmtDateTime, fmtMi, fmtPct, words } from '../../lib/format';
import s from './Customer.module.css';

/**
 * Battery health of one EV, from battery-insights-service (Vehicle Data team, in development).
 * care-bff checks every value against the contract. A rejected answer arrives as a failed slot, so this
 * card never shows a value that is not possible.
 */
export function BatteryHealth({ vehicle }: { vehicle: Vehicle }) {
  const b = vehicle.batteryInsights;
  let body: ReactNode;
  if (vehicle.powertrain === 'ICE' || !b) body = <Empty qa="battery-not-supported">This vehicle has no traction battery (ICE).</Empty>;
  else if (isFailure(b)) body = <PartFailure text={b.error} qa="battery-failure" />;
  else if (b.status === 'COMPUTING') body = <Empty qa="battery-computing">Calculating battery health. Try again later.</Empty>;
  else {
    const tile = (label: string, value: ReactNode, qa: string) => (
      <div className={s.metric}>
        <dt>{label}</dt>
        <dd data-qa={qa}>{value}</dd>
      </div>
    );
    body = (
      <dl className={s.metrics}>
        {tile('Health', fmtPct(b.stateOfHealthPct), 'battery-soh')}
        {tile('Full-charge range', fmtMi(b.fullChargeRangeMi), 'battery-range')}
        {tile('Confidence', <Pill tone={b.rangeConfidence === 'LOW' ? 'caution' : 'plain'}>{words(b.rangeConfidence)}</Pill>, 'battery-confidence')}
        {tile('Degradation', `${b.degradationPctPerYear} % per year`, 'battery-degradation')}
        {tile(
          'Calculated',
          <>
            {fmtDateTime(b.computedAt)}{' '}
            {b.stale ? (
              <Pill tone="caution" data-qa="battery-stale">
                Out of date
              </Pill>
            ) : null}
          </>,
          'battery-computed',
        )}
      </dl>
    );
  }
  return (
    <section className={`${s.live} ${s.battery}`} aria-labelledby="battery-title" data-qa="battery-health">
      <h3 id="battery-title" className={s.subhead}>
        Battery health
      </h3>
      {body}
    </section>
  );
}
