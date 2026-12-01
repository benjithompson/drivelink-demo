import type { HTMLAttributes } from 'react';
import type { Tone } from '../lib/format';
import s from './Pill.module.css';

type Props = HTMLAttributes<HTMLSpanElement> & { tone?: Tone; 'data-qa'?: string };

/** A rounded status pill. */
export function Pill({ tone = 'plain', className, children, ...rest }: Props) {
  return (
    <span className={`${s.pill} ${s[tone]} ${className || ''}`} {...rest}>
      {children}
    </span>
  );
}
