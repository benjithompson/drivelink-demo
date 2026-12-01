// The top navigation bar of Care Console 2.0. Classic has a left navigation; next has this bar.
import type { ReactNode } from 'react';
import { useActivity } from '../lib/activity';
import { initials } from '../lib/format';
import { Link, useRouter } from '../lib/router';
import { useSession } from '../lib/session';
import s from './TopNav.module.css';

const envTone = (env = '') => (/prod/i.test(env) ? s.envDanger : /stag|uat|perf/i.test(env) ? s.envCaution : s.envInfo);

export function TopNav() {
  const { route } = useRouter();
  const { info, agent, scenario, signOut, lastCustomer } = useSession();
  const count = useActivity().length;
  const at = (p: string) => (p === '' ? route.path === '' : route.path.startsWith(p));
  const item = (to: string, label: string, qa: string, active: boolean, extra?: ReactNode) => (
    <li>
      <Link to={to} className={`${s.link} ${active ? s.active : ''}`} aria-current={active ? 'page' : undefined} data-qa={qa}>
        {label}
        {extra}
      </Link>
    </li>
  );
  return (
    <header className={s.bar} data-qa="top-bar">
      <a className={s.skip} href="#content">
        Skip to content
      </a>
      <div className={s.inner}>
        <Link to="" className={s.brand} aria-label="DriveLink Care Console, customer search" data-qa="brand-home">
          <span className={s.mark} aria-hidden="true">
            ◆
          </span>
          <span className={s.word}>
            DriveLink <span className={s.product}>Care Console</span>
          </span>
        </Link>
        <nav aria-label="Main" className={s.nav}>
          <ul>
            {item('', 'Search', 'topnav-find', at(''))}
            {lastCustomer ? item(`customers/${encodeURIComponent(lastCustomer.userId)}`, lastCustomer.name, 'topnav-current-customer', at('customers')) : null}
            {item(
              'activity',
              'Activity log',
              'topnav-activity',
              at('activity'),
              <span className={s.count} data-qa="topnav-activity-count" aria-label={`${count} actions`}>
                {count}
              </span>,
            )}
          </ul>
        </nav>
        <div className={s.right}>
          <span className={`${s.env} ${envTone(info?.environment)}`} data-qa="env-pill" title="Environment">
            <span className="visually-hidden">Environment: </span>
            {info?.environment || 'unknown'}
          </span>
          {scenario ? (
            <span className={s.scenario} data-qa="scenario-pill" title="The console sends this X-Scenario header on each call">
              Scenario: {scenario}
            </span>
          ) : null}
          {agent ? (
            <>
              <span className={s.agent} data-qa="agent-chip">
                <span className={s.avatar} aria-hidden="true">
                  {initials(agent.name)}
                </span>
                <span data-qa="agent-display-name">{agent.name}</span>
              </span>
              <button type="button" className={s.out} onClick={() => void signOut()} data-qa="logout-btn">
                Sign out
              </button>
            </>
          ) : null}
        </div>
      </div>
    </header>
  );
}
