import { CONFIG } from '../api/client';
import { UI_LABEL, useSession } from '../lib/session';
import s from './Footer.module.css';

/** The footer with the version label of the migration. "Switch to classic" sets care_ui=classic.
 * With a direct Care API (no gateway) there is no classic console, so the footer names the API instead. */
export function Footer() {
  const { info } = useSession();
  return (
    <footer className={s.foot} data-qa="app-footer">
      <span className={s.label} data-qa="build-label">
        {UI_LABEL}
      </span>
      <span className={s.sep} aria-hidden="true">
        ·
      </span>
      {CONFIG.direct ? (
        <span data-qa="api-direct">Care API: direct, {info?.environment || 'another origin'}</span>
      ) : (
        <span>care-bff {info?.version || ''}</span>
      )}
      <span className={s.sep} aria-hidden="true">
        ·
      </span>
      <span>Internal tool. Access is logged.</span>
      {!CONFIG.direct && (
        <a className={s.switch} href="/care/?ui=classic" data-qa="switch-classic">
          Switch to classic
        </a>
      )}
    </footer>
  );
}
