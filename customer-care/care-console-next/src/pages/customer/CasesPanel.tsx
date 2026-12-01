import { useState, type FormEvent } from 'react';
import { api, errorText } from '../../api/client';
import { isFailure, type CrmCase, type Slot, type Vehicle } from '../../api/types';
import { Empty, Panel, PartFailure } from '../../components/Panel';
import { Pill } from '../../components/Pill';
import { useToast } from '../../components/Toasts';
import { activity } from '../../lib/activity';
import { fmtDateTime, toneOf, words } from '../../lib/format';
import s from './Customer.module.css';

interface Props {
  cases: Slot<CrmCase[]>;
  vehicles: Vehicle[];
  customerId: string;
  customerName: string;
  onLogged: () => Promise<void> | void;
  logCase?: typeof api.logCase;
}

/** CRM cases and the "Log a case" form (inline, as in classic: the same labels). */
export function CasesPanel({ cases, vehicles, customerId, customerName, onLogged, logCase = api.logCase }: Props) {
  const { notify } = useToast();
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [vin, setVin] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [invalid, setInvalid] = useState('');

  async function submit(e: FormEvent) {
    e.preventDefault();
    setInvalid('');
    if (!subject.trim()) {
      setInvalid('Type a subject.');
      return;
    }
    const body: { subject: string; description: string; vin?: string } = { subject: subject.trim(), description: description.trim() };
    if (vin) body.vin = vin;
    setBusy(true);
    try {
      const { data, correlationId } = await logCase(customerId, body);
      const text = `Case ${data.caseNumber} logged: ${data.subject}.`;
      setResult({ ok: true, text });
      setSubject('');
      setDescription('');
      setVin('');
      activity.add({ action: 'LOG_CASE', outcome: 'OK', vin: body.vin, customerId, customerName, detail: `${data.caseNumber}: ${data.subject}`, correlationId });
      notify('success', text);
      await onLogged();
    } catch (err) {
      setResult({ ok: false, text: errorText(err) });
      activity.add({ action: 'LOG_CASE', outcome: 'FAILED', vin: body.vin, customerId, customerName, detail: err instanceof Error ? err.message : String(err) });
      notify('error', `Case not logged: ${errorText(err)}`);
    } finally {
      setBusy(false);
    }
  }

  const list = Array.isArray(cases) ? [...cases].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))) : [];
  return (
    <Panel title={`CRM cases${Array.isArray(cases) ? ` (${cases.length})` : ''}`} qa="crm-cases-panel">
      <form className={s.caseForm} onSubmit={submit} noValidate data-qa="new-case-form" aria-labelledby="log-case-title">
        <h3 id="log-case-title" className={s.subhead}>
          Log a case
        </h3>
        <div>
          <label className="cn-label" htmlFor="new-case-subject">
            Subject
          </label>
          <input id="new-case-subject" className="cn-input" type="text" maxLength={200} value={subject} onChange={(e) => setSubject(e.target.value)} data-qa="new-case-subject" />
        </div>
        <div>
          <label className="cn-label" htmlFor="new-case-vehicle">
            Vehicle
          </label>
          <select id="new-case-vehicle" className="cn-input" value={vin} onChange={(e) => setVin(e.target.value)} data-qa="new-case-vehicle">
            <option value="">No vehicle</option>
            {vehicles.map((v) => (
              <option key={v.vin} value={v.vin}>
                {v.nickname} ({v.vin})
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="cn-label" htmlFor="new-case-description">
            Description
          </label>
          <textarea id="new-case-description" className="cn-input" rows={3} maxLength={4000} value={description} onChange={(e) => setDescription(e.target.value)} data-qa="new-case-details" />
        </div>
        {invalid ? (
          <div className={s.inlineError} role="alert" data-qa="new-case-invalid">
            {invalid}
          </div>
        ) : null}
        <button type="submit" className="cn-btn cn-btn--solid" disabled={busy} data-qa="new-case-submit">
          {busy ? 'Logging…' : 'Log case'}
        </button>
        {result ? (
          <div className={result.ok ? s.inlineOk : s.inlineError} role={result.ok ? 'status' : 'alert'} data-qa={result.ok ? 'new-case-done' : 'new-case-error'}>
            {result.text}
          </div>
        ) : null}
      </form>
      {isFailure(cases) ? (
        <PartFailure text={cases.error} qa="crm-cases-failure" />
      ) : !list.length ? (
        <Empty qa="crm-cases-none">No CRM cases.</Empty>
      ) : (
        <ul className={s.cards} aria-label="CRM cases of the customer">
          {list.map((c) => (
            <li key={c.caseNumber} className={s.itemCard} data-qa="case-item" data-case={c.caseNumber}>
              <div className={s.rowBetween}>
                <strong data-qa="case-item-subject">{c.subject}</strong>
                <Pill tone={toneOf(c.status)} data-qa="case-item-state">
                  {words(c.status)}
                </Pill>
              </div>
              <div className={s.small}>
                <span className="mono">{c.caseNumber}</span> · {fmtDateTime(c.createdAt)}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
