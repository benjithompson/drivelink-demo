// Sign-in. Only an agent (role AGENT) can sign in; care-bff checks it and sets the session cookie.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError } from '../api/client';
import type { Agent } from '../api/types';
import { UI_LABEL, useSession } from '../lib/session';
import s from './SignInPage.module.css';

interface Props {
  onSignedIn: (agent: Agent) => void;
  signIn?: typeof api.signIn;
}

export function SignInPage({ onSignedIn, signIn = api.signIn }: Props) {
  const { info, scenario, notice } = useSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(notice);
  const [busy, setBusy] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    document.title = 'Agent sign-in · Care Console 2.0';
    emailRef.current?.focus();
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    if (!email.trim() || !password) {
      setError('Type your email and your password.');
      return;
    }
    setBusy(true);
    try {
      const { data } = await signIn(email.trim(), password);
      onSignedIn(data.agent);
    } catch (err) {
      setError(err instanceof ApiError && err.status === 403 ? 'This account is not an agent account. Only agents can use the Care Console.' : err instanceof Error ? err.message : String(err));
      setBusy(false);
      passwordRef.current?.select();
    }
  }

  return (
    <div className={s.page}>
      <aside className={s.side} aria-hidden="true">
        <div className={s.mark}>◆</div>
        <p className={s.claim}>Every driver. Every car. One view.</p>
        <p className={s.sub}>Customer 360, remote commands, charging and service for the DriveLink care team.</p>
      </aside>
      <main className={s.main} id="content">
        <div className={s.card} data-qa="login-card">
          <div className={s.brand}>
            DriveLink <span>Care Console</span>
          </div>
          <h1 className={s.title}>Agent sign-in</h1>
          <p className={s.lead}>Sign in with your DriveLink agent account.</p>
          <div className={s.meta}>
            <span className={s.env} data-qa="env-pill">
              Environment: {info?.environment || 'unknown'}
            </span>
            {scenario ? (
              <span className={s.scenario} data-qa="scenario-pill">
                Scenario: {scenario}
              </span>
            ) : null}
          </div>
          <form className={s.form} onSubmit={submit} noValidate data-qa="login-form" aria-label="Agent sign-in">
            <div>
              <label className="cn-label" htmlFor="login-email">
                Email
              </label>
              <input id="login-email" ref={emailRef} className="cn-input" type="email" name="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} data-qa="login-email-field" />
            </div>
            <div>
              <label className="cn-label" htmlFor="login-password">
                Password
              </label>
              <input id="login-password" ref={passwordRef} className="cn-input" type="password" name="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} data-qa="login-password-field" />
            </div>
            {error ? (
              <div className={s.error} role="alert" data-qa="login-error-msg">
                {error}
              </div>
            ) : null}
            <button type="submit" className={`cn-btn cn-btn--solid ${s.submit}`} disabled={busy} data-qa="login-submit-btn">
              {busy ? 'Signing in…' : 'Sign in'}
            </button>
          </form>
        </div>
        <p className={s.foot}>
          Internal tool. Access is logged. <span data-qa="build-label">{UI_LABEL}</span> ·{' '}
          <a href="/care/?ui=classic" data-qa="switch-classic">
            Switch to classic
          </a>
        </p>
      </main>
    </div>
  );
}
