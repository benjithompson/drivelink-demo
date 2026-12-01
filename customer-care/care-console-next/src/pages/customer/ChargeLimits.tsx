import { useState, type FormEvent } from 'react';
import { api, errorText } from '../../api/client';
import { isFailure, type Vehicle } from '../../api/types';
import { Empty, PartFailure } from '../../components/Panel';
import { useToast } from '../../components/Toasts';
import { activity } from '../../lib/activity';
import { words } from '../../lib/format';
import s from './Customer.module.css';

export const LIMITS = [50, 60, 70, 80, 90, 100];

interface Props {
  vehicle: Vehicle;
  customerId: string;
  customerName: string;
  onSaved: () => Promise<void> | void;
  save?: typeof api.updateChargeSettings;
}

/** One limit as a group of radio buttons ("AC limit", "DC limit"). Classic uses a select. */
function LimitGroup({ name, label, value, onChange, qa }: { name: string; label: string; value: number; onChange: (n: number) => void; qa: string }) {
  return (
    <fieldset className={s.limitGroup} data-qa={qa}>
      <legend>{label}</legend>
      <div className={s.segments}>
        {LIMITS.map((n) => (
          <label key={n} className={`${s.segment} ${n === value ? s.segmentOn : ''}`}>
            <input type="radio" name={name} value={n} checked={n === value} onChange={() => onChange(n)} />
            {n} %
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function ChargeLimits({ vehicle, customerId, customerName, onSaved, save = api.updateChargeSettings }: Props) {
  const { notify } = useToast();
  const cs = vehicle.chargeSettings;
  const [draft, setDraft] = useState<{ ac?: number; dc?: number }>({});
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  if (vehicle.powertrain === 'ICE' || cs === null)
    return (
      <Empty qa="charging-unsupported">
        This vehicle has no charging (ICE).
      </Empty>
    );
  if (isFailure(cs)) return <PartFailure text={cs.error} qa="charging-failure" />;

  const ac = draft.ac ?? cs.acTargetPct;
  const dc = draft.dc ?? cs.dcTargetPct;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (isFailure(cs) || !cs) return;
    setBusy(true);
    const body = { acTargetPct: ac, dcTargetPct: dc };
    try {
      const { data, correlationId } = await save(vehicle.vin, body);
      const n = data.caseNote;
      const text = `Saved: AC ${data.chargeSettings.acTargetPct} %, DC ${data.chargeSettings.dcTargetPct} %. ${n?.caseNumber ? `CRM case note ${n.caseNumber}.` : n?.error || ''}`.trim();
      setResult({ ok: true, text });
      setDraft({});
      activity.add({ action: 'CHARGE_LIMITS', outcome: 'OK', vin: vehicle.vin, customerId, customerName, detail: `AC ${cs.acTargetPct} % → ${ac} %, DC ${cs.dcTargetPct} % → ${dc} %.`, correlationId });
      notify('success', `Charge limits saved: AC ${data.chargeSettings.acTargetPct} %, DC ${data.chargeSettings.dcTargetPct} %.`);
      await onSaved();
    } catch (err) {
      setResult({ ok: false, text: errorText(err) });
      activity.add({ action: 'CHARGE_LIMITS', outcome: 'FAILED', vin: vehicle.vin, customerId, customerName, detail: err instanceof Error ? err.message : String(err) });
      notify('error', `Charge limits not saved: ${errorText(err)}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="charge-limits-title" data-qa="charging-editor">
      <h3 id="charge-limits-title" className={s.subhead}>
        Charge limits
      </h3>
      <form onSubmit={submit} className={s.limitsForm} data-qa="charging-form">
        <LimitGroup name={`ac-${vehicle.vin}`} label="AC limit" value={ac} onChange={(n) => setDraft((d) => ({ ...d, ac: n }))} qa="ac-limit-group" />
        <LimitGroup name={`dc-${vehicle.vin}`} label="DC limit" value={dc} onChange={(n) => setDraft((d) => ({ ...d, dc: n }))} qa="dc-limit-group" />
        <div className={s.row}>
          <button type="submit" className="cn-btn cn-btn--solid" disabled={busy} data-qa="charging-save-btn">
            {busy ? 'Saving…' : 'Save limits'}
          </button>
          <span className={s.muted} data-qa="charging-saved-now">
            Saved now: AC {cs.acTargetPct} % · DC {cs.dcTargetPct} %
          </span>
        </div>
        {result ? (
          <div className={result.ok ? s.inlineOk : s.inlineError} role={result.ok ? 'status' : 'alert'} data-qa={result.ok ? 'charging-saved-msg' : 'charging-error-msg'}>
            {result.text}
          </div>
        ) : null}
      </form>
      <p className={s.small}>
        Off-peak mode: {words(cs.offPeakMode)} · {cs.schedules?.length || 0} schedule(s).
      </p>
    </section>
  );
}
