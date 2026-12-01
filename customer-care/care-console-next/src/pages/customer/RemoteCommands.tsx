import { isFailure, type Vehicle } from '../../api/types';
import { useToast } from '../../components/Toasts';
import { Pill } from '../../components/Pill';
import { toneOf, words } from '../../lib/format';
import s from './Customer.module.css';
import { useRemoteCommand, type CommandDeps } from './useRemoteCommand';

const TRACK = ['SENDING', 'QUEUED', 'PENDING'];

interface Props extends CommandDeps {
  vehicle: Vehicle;
  customerId: string;
  customerName: string;
  onFinished: () => Promise<void> | void;
}

/** Lock and Unlock with a progress tracker. The buttons have the same labels as classic. */
export function RemoteCommands({ vehicle, customerId, customerName, onFinished, ...deps }: Props) {
  const { notify } = useToast();
  const { progress, busy, run } = useRemoteCommand({ vin: vehicle.vin, customerId, customerName, onFinished, notify, ...deps });
  const st = isFailure(vehicle.status) ? null : vehicle.status;
  const finalStep = progress && (progress.status === 'SUCCEEDED' || progress.status === 'FAILED') ? progress.status : 'SUCCEEDED';
  const steps = [...TRACK, finalStep];
  const reached = new Set(progress?.steps || []);
  return (
    <section className={s.commands} aria-labelledby="remote-commands-title" data-qa="remote-commands">
      <h3 id="remote-commands-title" className={s.subhead}>
        Remote commands
      </h3>
      <div className={s.cmdButtons}>
        <button type="button" className={`cn-btn ${s.cmdBtn}`} disabled={busy} onClick={() => void run('UNLOCK')} data-qa="unlock-action">
          Unlock
        </button>
        <button type="button" className={`cn-btn cn-btn--solid ${s.cmdBtn}`} disabled={busy} onClick={() => void run('LOCK')} data-qa="lock-action">
          Lock
        </button>
        {st?.connectivity === 'OFFLINE' ? <Pill tone="danger">Vehicle offline</Pill> : null}
      </div>
      <div className={s.tracker} role="status" aria-live="polite" aria-label="Command progress" data-qa="command-tracker" data-state={progress?.status || 'IDLE'} data-command={progress?.type || ''}>
        {progress ? (
          <>
            <div className={s.trackerHead}>
              <strong>{words(progress.type)}</strong>
              <Pill tone={toneOf(progress.status)} data-qa="command-state">
                {words(progress.status)}
              </Pill>
              {progress.reason ? <span className={s.muted}>{words(progress.reason)}</span> : null}
            </div>
            <ol className={s.track} aria-label="Command steps">
              {steps.map((step) => (
                <li key={step} className={`${s.trackStep} ${reached.has(step) ? s[`track_${toneOf(step)}`] || s.track_on : ''}`}>
                  {words(step)}
                </li>
              ))}
            </ol>
            {progress.message ? (
              <p className={s.small} data-qa="command-note">
                {progress.message}
              </p>
            ) : null}
            {progress.failed ? (
              <div className={s.inlineError} role="alert" data-qa="command-failure">
                {progress.message}
              </div>
            ) : null}
          </>
        ) : (
          <p className={s.muted}>No command sent yet.</p>
        )}
      </div>
      <p className={s.small}>Agent commands need no PIN. care-bff writes a CRM case note for each command.</p>
    </section>
  );
}
