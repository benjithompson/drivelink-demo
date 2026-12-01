import type { ReactNode } from 'react';
import s from './Panel.module.css';

interface Props {
  title: ReactNode;
  qa: string;
  level?: 2 | 3;
  aside?: ReactNode;
  children: ReactNode;
  tight?: boolean;
}

/** A titled region. The title is the accessible name of the region. */
export function Panel({ title, qa, level = 2, aside, children, tight }: Props) {
  const H = level === 2 ? 'h2' : 'h3';
  const id = `panel-${qa}`;
  return (
    <section className={`${s.panel} ${tight ? s.tight : ''}`} aria-labelledby={id} data-qa={qa}>
      <div className={s.bar}>
        <H id={id} className={s.title}>
          {title}
        </H>
        {aside ? <div className={s.aside}>{aside}</div> : null}
      </div>
      <div className={s.content}>{children}</div>
    </section>
  );
}

/** Inline message of a failed Customer 360 part. The page never goes blank. */
export function PartFailure({ text, qa }: { text: string; qa: string }) {
  return (
    <div className={s.failure} role="alert" data-qa={qa}>
      <strong>Unavailable:</strong> {text}
    </div>
  );
}

export function Empty({ children, qa }: { children: ReactNode; qa?: string }) {
  return (
    <p className={s.empty} data-qa={qa}>
      {children}
    </p>
  );
}
