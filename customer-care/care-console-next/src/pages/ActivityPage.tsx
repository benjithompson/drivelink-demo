// Activity log: a timeline of the agent actions of this browser tab.
import { useEffect } from 'react';
import { Pill } from '../components/Pill';
import { ACTION_LABEL, activity, useActivity } from '../lib/activity';
import { fmtDateTime, words } from '../lib/format';
import { Link } from '../lib/router';
import s from './ActivityPage.module.css';

const OUTCOME_TONE = { OK: 'good', FAILED: 'danger', PENDING: 'info' } as const;

export function ActivityPage() {
  const list = useActivity();
  useEffect(() => {
    document.title = 'Activity log · Care Console 2.0';
  }, []);
  return (
    <div className={s.page}>
      <div className={s.head}>
        <div>
          <h1 tabIndex={-1}>Activity log</h1>
          <p>The actions that you did in this session. Sign-out clears the list. The audit record is in the CRM case notes and the service logs.</p>
        </div>
        <button type="button" className="cn-btn" disabled={!list.length} onClick={() => activity.clear()} data-qa="timeline-clear-btn">
          Clear list
        </button>
      </div>
      {!list.length ? (
        <p className={s.empty} data-qa="timeline-empty">
          No actions yet in this session.
        </p>
      ) : (
        <ol className={s.timeline} aria-label="Agent actions in this session" data-qa="timeline">
          {list.map((e) => (
            <li key={e.id} className={s.entry} data-qa="timeline-entry" data-act={e.action} data-result={e.outcome}>
              <span className={`${s.dot} ${s[OUTCOME_TONE[e.outcome] || 'info']}`} aria-hidden="true" />
              <div className={s.card}>
                <div className={s.top}>
                  <strong data-qa="timeline-entry-action">{ACTION_LABEL[e.action] || words(e.action)}</strong>
                  <Pill tone={OUTCOME_TONE[e.outcome] || 'plain'} data-qa="timeline-entry-result">
                    {words(e.outcome)}
                  </Pill>
                  <time className={s.time} dateTime={e.ts}>
                    {fmtDateTime(e.ts)}
                  </time>
                </div>
                <div data-qa="timeline-entry-detail">{e.detail}</div>
                <div className={s.meta}>
                  {e.customerId ? <Link to={`customers/${encodeURIComponent(e.customerId)}`}>{e.customerName || e.customerId}</Link> : null}
                  {e.vin ? <span className="mono">{e.vin}</span> : null}
                  {e.correlationId ? <span className="mono">{e.correlationId}</span> : null}
                </div>
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
