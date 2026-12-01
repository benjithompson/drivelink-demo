import { isFailure, type Alert, type Slot, type Vehicle } from '../../api/types';
import { Empty, Panel, PartFailure } from '../../components/Panel';
import { Pill } from '../../components/Pill';
import { fmtDateTime, toneOf, words } from '../../lib/format';
import s from './Customer.module.css';

export function AlertsPanel({ alerts, vehicles }: { alerts: Slot<Alert[]>; vehicles: Vehicle[] }) {
  const nick = (vin?: string) => vehicles.find((v) => v.vin === vin)?.nickname || vin || '—';
  return (
    <Panel title={`Alerts${Array.isArray(alerts) ? ` (${alerts.length})` : ''}`} qa="alerts-panel">
      {isFailure(alerts) ? (
        <PartFailure text={alerts.error} qa="alerts-failure" />
      ) : !alerts.length ? (
        <Empty qa="alerts-none">No alerts.</Empty>
      ) : (
        <ul className={s.cards} aria-label="Alerts of the customer">
          {alerts.map((a) => (
            <li key={a.id} className={`${s.itemCard} ${a.read ? '' : s.unread}`} data-qa="alert-item" data-alert={a.id} data-kind={a.type}>
              <div className={s.rowBetween}>
                <strong data-qa="alert-item-title">{a.title}</strong>
                <Pill tone={toneOf(a.severity)}>{words(a.severity)}</Pill>
              </div>
              {a.body ? <div className={s.small}>{a.body}</div> : null}
              <div className={s.small}>
                {nick(a.vin)} · {fmtDateTime(a.createdAt)} · {a.read ? 'Read' : <strong>Unread</strong>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
