// Toasts: short result messages at the bottom right. Each result also stays on the screen in its panel.
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import s from './Toasts.module.css';

export type ToastKind = 'success' | 'error' | 'info';

interface Toast {
  id: number;
  kind: ToastKind;
  text: string;
}

interface ToastApi {
  notify: (kind: ToastKind, text: string) => void;
}

const ToastContext = createContext<ToastApi>({ notify: () => {} });

export const TOAST_MS = 7000;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const seq = useRef(0);

  const dismiss = useCallback((id: number) => setToasts((list) => list.filter((t) => t.id !== id)), []);

  const notify = useCallback(
    (kind: ToastKind, text: string) => {
      const id = ++seq.current;
      setToasts((list) => [...list.slice(-3), { id, kind, text }]);
      window.setTimeout(() => dismiss(id), TOAST_MS);
    },
    [dismiss],
  );

  const value = useMemo(() => ({ notify }), [notify]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className={s.stack} role="region" aria-label="Notifications" data-qa="toast-stack">
        <div role="status" aria-live="polite" className={s.live}>
          {toasts.map((t) => (
            <div key={t.id} className={`${s.toast} ${s[t.kind]}`} data-qa="toast" data-kind={t.kind}>
              <span className={s.text}>{t.text}</span>
              <button type="button" className={s.close} onClick={() => dismiss(t.id)} aria-label="Dismiss notification">
                ×
              </button>
            </div>
          ))}
        </div>
      </div>
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);
