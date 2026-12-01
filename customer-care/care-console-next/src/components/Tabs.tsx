// Accessible tabs (WAI-ARIA tabs pattern): arrow keys move between tabs.
import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import s from './Tabs.module.css';

export interface TabDef {
  id: string;
  label: string;
  qa: string;
}

interface Props {
  label: string;
  tabs: TabDef[];
  active: string;
  onChange: (id: string) => void;
  children: ReactNode;
}

export function Tabs({ label, tabs, active, onChange, children }: Props) {
  const base = useId();
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const onKey = (e: KeyboardEvent) => {
    const i = tabs.findIndex((t) => t.id === active);
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = tabs[(i + step + tabs.length) % tabs.length];
    onChange(next.id);
    refs.current[next.id]?.focus();
  };
  return (
    <div className={s.wrap}>
      <div role="tablist" aria-label={label} className={s.list} onKeyDown={onKey}>
        {tabs.map((t) => (
          <button
            key={t.id}
            ref={(el) => {
              refs.current[t.id] = el;
            }}
            type="button"
            role="tab"
            id={`${base}-${t.id}`}
            aria-selected={t.id === active}
            aria-controls={`${base}-panel`}
            tabIndex={t.id === active ? 0 : -1}
            className={`${s.tab} ${t.id === active ? s.on : ''}`}
            data-qa={t.qa}
            onClick={() => onChange(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`${base}-panel`} aria-labelledby={`${base}-${active}`} className={s.panel}>
        {children}
      </div>
    </div>
  );
}
