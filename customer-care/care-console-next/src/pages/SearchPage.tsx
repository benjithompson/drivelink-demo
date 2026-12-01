// Customer search: by name, email or VIN. The results are cards (classic uses a table).
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, errorText } from '../api/client';
import type { SearchResult } from '../api/types';
import { Pill } from '../components/Pill';
import { fmtDate, initials, words } from '../lib/format';
import { Link, useRouter } from '../lib/router';
import s from './SearchPage.module.css';

type State = { kind: 'idle' } | { kind: 'loading' } | { kind: 'done'; result: SearchResult } | { kind: 'error'; text: string };

export function SearchPage({ search = api.search }: { search?: typeof api.search }) {
  const { route, navigate } = useRouter();
  const q = (route.query.get('q') || '').trim();
  const [value, setValue] = useState(q);
  const [state, setState] = useState<State>({ kind: 'idle' });
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    document.title = 'Find a customer · Care Console 2.0';
    setValue(q);
    if (!q) {
      setState({ kind: 'idle' });
      input.current?.focus();
      return;
    }
    let live = true;
    setState({ kind: 'loading' });
    search(q).then(
      (result) => live && setState({ kind: 'done', result }),
      (err) => live && setState({ kind: 'error', text: errorText(err) }),
    );
    return () => {
      live = false;
    };
  }, [q, search]);

  function submit(e: FormEvent) {
    e.preventDefault();
    const v = value.trim();
    if (v) navigate(`?q=${encodeURIComponent(v)}`);
  }

  return (
    <div className={s.page}>
      <section className={s.hero} aria-labelledby="find-title">
        <h1 id="find-title" tabIndex={-1}>
          Find a customer
        </h1>
        <p>Search by name, by email or by the 17-character VIN of a car.</p>
        <form className={s.form} role="search" onSubmit={submit} data-qa="customer-lookup-form">
          <label htmlFor="lookup" className="visually-hidden">
            Name, email or VIN
          </label>
          <input
            id="lookup"
            ref={input}
            className={s.input}
            type="search"
            name="q"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="Name, email or VIN"
            autoComplete="off"
            spellCheck={false}
            data-qa="customer-lookup-field"
          />
          <button type="submit" className={`cn-btn cn-btn--solid ${s.go}`} data-qa="customer-lookup-btn">
            Search
          </button>
        </form>
      </section>

      <div aria-live="polite" data-qa="lookup-results">
        {state.kind === 'idle' ? (
          <p className={s.hint} data-qa="lookup-hint">
            Type a name, an email or a VIN, then select Search.
          </p>
        ) : null}
        {state.kind === 'loading' ? (
          <p className={s.hint} data-qa="lookup-busy">
            Searching…
          </p>
        ) : null}
        {state.kind === 'error' ? (
          <div className={s.error} role="alert" data-qa="lookup-failure">
            <strong>Search failed:</strong> {state.text}
          </div>
        ) : null}
        {state.kind === 'done' ? <Results result={state.result} q={q} /> : null}
      </div>
    </div>
  );
}

function Results({ result, q }: { result: SearchResult; q: string }) {
  const n = result.customers.length;
  if (!n)
    return (
      <p className={s.hint} data-qa="lookup-no-match">
        No customer matches “{q}”.
      </p>
    );
  return (
    <>
      <p className={s.count} data-qa="lookup-count">
        {n} {n === 1 ? 'customer' : 'customers'} for <strong>{q}</strong> · match by {words(result.matchType).toLowerCase()}
      </p>
      <ul className={s.grid} aria-label="Search results">
        {result.customers.map((c) => {
          const to = `customers/${encodeURIComponent(c.userId)}${c.matchedVin ? `?vin=${encodeURIComponent(c.matchedVin)}` : ''}`;
          return (
            <li key={c.userId} className={s.card} data-qa="lookup-card" data-customer={c.userId}>
              <span className={s.avatar} aria-hidden="true">
                {initials(c.name || c.email)}
              </span>
              <div className={s.body}>
                <Link to={to} className={s.name} data-qa="lookup-card-open">
                  {c.name || c.userId}
                </Link>
                <div className={s.email} data-qa="lookup-card-mail">
                  {c.email}
                </div>
                <div className={s.facts}>
                  <Pill tone={c.role === 'AGENT' ? 'caution' : 'plain'}>{words(c.role)}</Pill>
                  <span className="mono">{c.userId}</span>
                  {c.crmContactId ? <span>CRM {c.crmContactId}</span> : null}
                  {c.matchedVin ? (
                    <span className="mono" data-qa="lookup-card-vin">
                      VIN {c.matchedVin}
                    </span>
                  ) : null}
                  <span>Since {fmtDate(c.createdAt)}</span>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}
