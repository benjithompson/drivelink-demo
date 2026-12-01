// Session state of the console: environment info, the signed-in agent, the scenario of this tab.
import { createContext, useContext } from 'react';
import type { Agent, Info } from '../api/types';

export interface SessionValue {
  info: Info | null;
  agent: Agent | null;
  scenario: string;
  /** Message on the sign-in page, for example after the session ended. */
  notice: string;
  signedIn: (agent: Agent) => void;
  signOut: () => Promise<void>;
  lastCustomer: { userId: string; name: string } | null;
  setLastCustomer: (c: { userId: string; name: string }) => void;
}

export const SessionContext = createContext<SessionValue | null>(null);

export function useSession(): SessionValue {
  const v = useContext(SessionContext);
  if (!v) throw new Error('useSession needs a SessionContext provider');
  return v;
}

export const UI_LABEL = 'Care Console 2.0 (next)';
