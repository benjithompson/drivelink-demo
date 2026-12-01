import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../api/client';
import type { Customer360 } from '../../api/types';

/** Loads the Customer 360. reload() keeps the last data on the screen while it loads. */
export function useCustomer360(userId: string, load: typeof api.customer = api.customer) {
  const [data, setData] = useState<Customer360 | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const current = useRef(userId);

  const reload = useCallback(async () => {
    setLoading(true);
    const id = userId;
    try {
      const d = await load(id);
      if (current.current !== id) return;
      setData(d);
      setError(null);
    } catch (err) {
      if (current.current !== id) return;
      setError(err);
    } finally {
      if (current.current === id) setLoading(false);
    }
  }, [userId, load]);

  useEffect(() => {
    current.current = userId;
    setData(null);
    setError(null);
    void reload();
  }, [userId, reload]);

  return { data, error, loading, reload };
}
