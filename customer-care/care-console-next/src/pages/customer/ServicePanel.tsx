import { useCallback, useState, type FormEvent } from 'react';
import { api, errorText } from '../../api/client';
import { isFailure, type ServiceCenter, type Slot, type Vehicle } from '../../api/types';
import { Modal } from '../../components/Modal';
import { Empty, PartFailure } from '../../components/Panel';
import { Pill } from '../../components/Pill';
import { useToast } from '../../components/Toasts';
import { activity } from '../../lib/activity';
import { dateInDays, fmtDate, fmtDateTime, toneOf, words } from '../../lib/format';
import s from './Customer.module.css';

interface Props {
  vehicle: Vehicle;
  centers: Slot<ServiceCenter[]>;
  customerId: string;
  customerName: string;
  onBooked: () => Promise<void> | void;
  book?: typeof api.bookService;
}

/** Service requests of the car and the "Book service" dialog. */
export function ServicePanel({ vehicle, centers, customerId, customerName, onBooked, book = api.bookService }: Props) {
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<{ status: string; text: string } | null>(null);
  const list = Array.isArray(centers) ? centers : [];
  const close = useCallback(() => setOpen(false), []);
  const dealer = (id: string) => list.find((c) => c.id === id)?.name || id;
  const sr = vehicle.serviceRequests;

  return (
    <section aria-labelledby="service-requests-title" data-qa="service-section">
      <div className={s.rowBetween}>
        <h3 id="service-requests-title" className={s.subhead}>
          Service requests{Array.isArray(sr) ? ` (${sr.length})` : ''}
        </h3>
        <button type="button" className="cn-btn cn-btn--solid" onClick={() => setOpen(true)} disabled={!list.length} data-qa="open-booking-btn">
          Book service
        </button>
      </div>
      {isFailure(centers) ? <PartFailure text={centers.error} qa="dealers-failure" /> : null}
      {result ? (
        <div className={result.status === 'DECLINED' || result.status === 'ERROR' ? s.inlineError : s.inlineOk} role="status" data-qa="booking-outcome">
          {result.status !== 'ERROR' ? (
            <Pill tone={toneOf(result.status)} data-qa="booking-outcome-state">
              {words(result.status)}
            </Pill>
          ) : null}{' '}
          {result.text}
        </div>
      ) : null}
      {isFailure(sr) ? (
        <PartFailure text={sr.error} qa="service-requests-failure" />
      ) : !sr.length ? (
        <Empty qa="service-requests-none">No service requests for this vehicle.</Empty>
      ) : (
        <ul className={s.cards} aria-label="Service requests of the vehicle">
          {[...sr]
            .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
            .map((r) => (
              <li key={r.requestId} className={s.itemCard} data-qa="service-request-card" data-request={r.requestId} data-state={r.status}>
                <div className={s.rowBetween}>
                  <strong>{dealer(r.serviceCenterId)}</strong>
                  <Pill tone={toneOf(r.status)} data-qa="service-request-state">
                    {words(r.status)}
                  </Pill>
                </div>
                <div className={s.small}>
                  {fmtDate(r.preferredDate)} · <span className="mono">{r.requestId}</span>
                  {r.dmsAppointmentId ? ` · DMS ${r.dmsAppointmentId}` : ''} · {words(r.channel)} · created {fmtDateTime(r.createdAt)}
                </div>
              </li>
            ))}
        </ul>
      )}
      {open ? (
        <BookServiceDialog
          vehicle={vehicle}
          centers={list}
          onClose={close}
          book={book}
          onDone={async (status, text, detail, correlationId) => {
            setResult({ status, text });
            activity.add({ action: 'BOOK_SERVICE', outcome: status === 'DECLINED' ? 'FAILED' : 'OK', vin: vehicle.vin, customerId, customerName, detail, correlationId });
            setOpen(false);
            await onBooked();
          }}
          onFailed={(text) => activity.add({ action: 'BOOK_SERVICE', outcome: 'FAILED', vin: vehicle.vin, customerId, customerName, detail: text })}
        />
      ) : null}
    </section>
  );
}

interface DialogProps {
  vehicle: Vehicle;
  centers: ServiceCenter[];
  onClose: () => void;
  book: typeof api.bookService;
  onDone: (status: string, text: string, detail: string, correlationId: string) => Promise<void>;
  onFailed: (text: string) => void;
}

export function BookServiceDialog({ vehicle, centers, onClose, book, onDone, onFailed }: DialogProps) {
  const { notify } = useToast();
  const [dealer, setDealer] = useState('');
  const [date, setDate] = useState(dateInDays(7));
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    if (!dealer || !date) {
      setError('Select a dealer and a date.');
      return;
    }
    const body: { serviceCenterId: string; preferredDate: string; notes?: string } = { serviceCenterId: dealer, preferredDate: date };
    if (notes.trim()) body.notes = notes.trim();
    const name = centers.find((c) => c.id === dealer)?.name || dealer;
    setBusy(true);
    try {
      const { data, correlationId } = await book(vehicle.vin, body);
      const text = `Service request ${data.requestId}: ${words(data.status)}. ${name}, ${fmtDate(date)}.`;
      notify(data.status === 'DECLINED' ? 'error' : 'success', text);
      await onDone(data.status, text, `${data.requestId} ${data.status} at ${name} on ${date}.`, correlationId);
    } catch (err) {
      setError(errorText(err));
      onFailed(err instanceof Error ? err.message : String(err));
      notify('error', `Booking failed: ${errorText(err)}`);
      setBusy(false);
    }
  }

  return (
    <Modal title={`Book service for ${vehicle.nickname || vehicle.model}`} qa="booking-dialog" onClose={onClose}>
      <form className={s.dialogForm} onSubmit={submit} noValidate data-qa="booking-form">
        <div>
          <label className="cn-label" htmlFor="booking-dealer">
            Dealer
          </label>
          <select id="booking-dealer" className="cn-input" value={dealer} onChange={(e) => setDealer(e.target.value)} required data-qa="booking-dealer-field">
            <option value="">Select a dealer</option>
            {centers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.id})
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="cn-label" htmlFor="booking-date">
            Preferred date
          </label>
          <input id="booking-date" className="cn-input" type="date" min={dateInDays(0)} value={date} onChange={(e) => setDate(e.target.value)} required data-qa="booking-date-field" />
        </div>
        <div>
          <label className="cn-label" htmlFor="booking-notes">
            Notes
          </label>
          <textarea id="booking-notes" className="cn-input" rows={3} maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder='Concern, for example "Rattle in the rear door"' data-qa="booking-notes-field" />
          <div className={s.small}>Optional. Up to 500 characters.</div>
        </div>
        {error ? (
          <div className={s.inlineError} role="alert" data-qa="booking-error-msg">
            {error}
          </div>
        ) : null}
        <div className={s.dialogActions}>
          <button type="button" className="cn-btn" onClick={onClose} data-qa="booking-cancel-btn">
            Cancel
          </button>
          <button type="submit" className="cn-btn cn-btn--solid" disabled={busy} data-qa="booking-confirm-btn">
            {busy ? 'Booking…' : 'Confirm booking'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
