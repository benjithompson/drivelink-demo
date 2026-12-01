// A modal dialog: role "dialog", aria-modal, Escape closes, focus goes into the dialog and back.
import { useEffect, useRef, type ReactNode } from 'react';
import s from './Modal.module.css';

interface Props {
  title: string;
  qa: string;
  onClose: () => void;
  children: ReactNode;
}

export function Modal({ title, qa, onClose, children }: Props) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    // The first form field gets the focus; the Close button only when the dialog has no field.
    const first = box.current?.querySelector<HTMLElement>('select, input, textarea') || box.current?.querySelector<HTMLElement>('button');
    first?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'Tab' && box.current) {
        const items = [...box.current.querySelectorAll<HTMLElement>('select, input, textarea, button:not(:disabled)')];
        if (!items.length) return;
        const [a, z] = [items[0], items[items.length - 1]];
        if (e.shiftKey && document.activeElement === a) {
          e.preventDefault();
          z.focus();
        } else if (!e.shiftKey && document.activeElement === z) {
          e.preventDefault();
          a.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      before?.focus?.();
    };
  }, [onClose]);

  return (
    <div className={s.scrim} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={box} className={s.dialog} role="dialog" aria-modal="true" aria-labelledby={`${qa}-title`} data-qa={qa}>
        <div className={s.head}>
          <h2 id={`${qa}-title`}>{title}</h2>
          <button type="button" className={s.x} onClick={onClose} aria-label="Close" data-qa={`${qa}-close`}>
            ×
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
