// Care Console 2.0 (next): start-up, session, shell (top navigation + footer) and routes.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, configureApi } from './api/client';
import type { Agent, Info } from './api/types';
import { Footer } from './components/Footer';
import { ToastProvider } from './components/Toasts';
import { TopNav } from './components/TopNav';
import { activity } from './lib/activity';
import { useRouter } from './lib/router';
import { initScenario } from './lib/scenario';
import { SessionContext, type SessionValue } from './lib/session';
import { ActivityPage } from './pages/ActivityPage';
import { CustomerPage } from './pages/CustomerPage';
import { SearchPage } from './pages/SearchPage';
import { SignInPage } from './pages/SignInPage';
import s from './App.module.css';

const LAST_CUSTOMER = 'careNext.lastCustomer';

function readLast(): { userId: string; name: string } | null {
  try {
    return JSON.parse(sessionStorage.getItem(LAST_CUSTOMER) || 'null');
  } catch {
    return null;
  }
}

export function App() {
  const { route, navigate } = useRouter();
  const [scenario] = useState(() => initScenario());
  const [info, setInfo] = useState<Info | null>(null);
  const [agent, setAgent] = useState<Agent | null>(null);
  const [booted, setBooted] = useState(false);
  const [notice, setNotice] = useState('');
  const [lastCustomer, setLast] = useState(readLast);
  const agentRef = useRef<Agent | null>(null);
  agentRef.current = agent;

  useEffect(() => {
    configureApi({
      scenario,
      onUnauthorized: () => {
        if (!agentRef.current) return;
        setAgent(null);
        setNotice('Your session ended. Sign in again.');
        navigate('signin', { replace: true });
      },
    });
    let live = true;
    (async () => {
      const [i, sess] = await Promise.allSettled([api.info(), api.session()]);
      if (!live) return;
      setInfo(i.status === 'fulfilled' ? i.value : { service: 'care-bff', version: '', environment: 'unknown' });
      setAgent(sess.status === 'fulfilled' ? sess.value.agent : null);
      setBooted(true);
    })();
    return () => {
      live = false;
    };
  }, [scenario, navigate]);

  // Route guard: no agent → sign-in; an agent on the sign-in page → search.
  useEffect(() => {
    if (!booted) return;
    if (!agent && route.path !== 'signin') navigate('signin', { replace: true });
    else if (agent && route.path === 'signin') navigate('', { replace: true });
  }, [booted, agent, route.path, navigate]);

  const setLastCustomer = useCallback((c: { userId: string; name: string }) => {
    setLast((old) => (old && old.userId === c.userId && old.name === c.name ? old : c));
    try {
      sessionStorage.setItem(LAST_CUSTOMER, JSON.stringify(c));
    } catch {
      /* best effort */
    }
  }, []);

  const signOut = useCallback(async () => {
    try {
      await api.signOut();
    } catch {
      /* the cookie may already be gone */
    }
    activity.clear();
    try {
      sessionStorage.removeItem(LAST_CUSTOMER);
    } catch {
      /* best effort */
    }
    setLast(null);
    setNotice('');
    setAgent(null);
    navigate('signin', { replace: true });
  }, [navigate]);

  const signedIn = useCallback(
    (a: Agent) => {
      setAgent(a);
      setNotice('');
      activity.add({ action: 'SIGN_IN', outcome: 'OK', detail: `${a.name} signed in.` });
      navigate('', { replace: true });
    },
    [navigate],
  );

  const session: SessionValue = useMemo(
    () => ({ info, agent, scenario, notice, signedIn, signOut, lastCustomer, setLastCustomer }),
    [info, agent, scenario, notice, signedIn, signOut, lastCustomer, setLastCustomer],
  );

  let page: JSX.Element;
  if (!booted) page = <p className={s.boot}>Loading the Care Console…</p>;
  else if (!agent) page = <SignInPage onSignedIn={signedIn} />;
  else if (route.segments[0] === 'customers' && route.segments[1]) page = <CustomerPage key={route.segments[1]} />;
  else if (route.segments[0] === 'activity') page = <ActivityPage />;
  else page = <SearchPage />;

  return (
    <SessionContext.Provider value={session}>
      <ToastProvider>
        <div className={s.app} data-qa="console-root" data-ui="next">
          {booted && agent ? (
            <>
              <TopNav />
              <main id="content" className={s.main} tabIndex={-1}>
                {page}
              </main>
              <Footer />
            </>
          ) : (
            page
          )}
        </div>
      </ToastProvider>
    </SessionContext.Provider>
  );
}
