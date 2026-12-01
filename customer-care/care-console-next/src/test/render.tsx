import { render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { ToastProvider } from '../components/Toasts';
import { RouterProvider } from '../lib/router';
import { SessionContext, type SessionValue } from '../lib/session';

export const AGENT = { userId: 'usr-agent-1', name: 'Casey Morgan', email: 'agent@drivelink.test', role: 'AGENT' };

export function renderWithShell(ui: ReactElement, session: Partial<SessionValue> = {}) {
  const value: SessionValue = {
    info: { service: 'care-bff', version: '1.0.0', environment: 'test-env' },
    agent: AGENT,
    scenario: '',
    notice: '',
    signedIn: () => {},
    signOut: async () => {},
    lastCustomer: null,
    setLastCustomer: () => {},
    ...session,
  };
  return render(
    <RouterProvider>
      <SessionContext.Provider value={value}>
        <ToastProvider>{ui}</ToastProvider>
      </SessionContext.Provider>
    </RouterProvider>,
  );
}

export const EV = 'DLEV26AURA0000101';

export function vehicle(overrides: Record<string, unknown> = {}) {
  return {
    vin: EV,
    nickname: 'Aurora',
    model: 'Aurora EV',
    year: 2026,
    powertrain: 'EV',
    status: { locked: true, connectivity: 'ONLINE', batteryPct: 72, rangeMi: 226 },
    chargeSettings: { acTargetPct: 80, dcTargetPct: 90, offPeakMode: 'OFF_PEAK_PRIORITY', schedules: [] },
    serviceRequests: [],
    ...overrides,
  } as never;
}
