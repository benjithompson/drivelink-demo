// Runs an agent command (LOCK, UNLOCK) and polls it until it reaches a final state.
// vehicle-service moves a command to its final state while the console polls it.
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorText } from '../../api/client';
import { activity } from '../../lib/activity';
import { words } from '../../lib/format';

export const FINAL = new Set(['SUCCEEDED', 'FAILED']);

export interface CommandProgress {
  type: string;
  status: string;
  steps: string[];
  commandId?: string;
  reason?: string;
  message?: string;
  failed?: boolean;
}

export interface CommandDeps {
  client?: Pick<typeof api, 'sendCommand' | 'command'>;
  pollMs?: number;
  maxPolls?: number;
}

interface Args extends CommandDeps {
  vin: string;
  customerId: string;
  customerName: string;
  /** Called when the command is final: reload the Customer 360. */
  onFinished: () => Promise<void> | void;
  notify: (kind: 'success' | 'error' | 'info', text: string) => void;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function useRemoteCommand({ vin, customerId, customerName, onFinished, notify, client = api, pollMs = 1000, maxPolls = 30 }: Args) {
  const [progress, setProgress] = useState<CommandProgress | null>(null);
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const run = useCallback(
    async (type: 'LOCK' | 'UNLOCK') => {
      const label = words(type);
      const p: CommandProgress = { type, status: 'SENDING', steps: ['SENDING'], message: 'care-bff sends the command to vehicle-service.' };
      setBusy(true);
      setProgress({ ...p });
      const logId = activity.add({ action: `COMMAND_${type}`, outcome: 'PENDING', vin, customerId, customerName, detail: `${type} sent.` });
      let commandId: string;
      let note: { caseNumber?: string; error?: string } | undefined;
      try {
        const { data, correlationId } = await client.sendCommand(vin, type);
        commandId = data.command.commandId;
        note = data.caseNote;
        p.status = data.command.status;
        p.steps = ['SENDING', data.command.status];
        p.commandId = commandId;
        p.message = `Command ${commandId}. ${note?.caseNumber ? `CRM case note ${note.caseNumber}.` : note?.error || ''}`.trim();
        activity.update(logId, { correlationId });
      } catch (err) {
        p.status = 'FAILED';
        p.steps = ['SENDING', 'FAILED'];
        p.failed = true;
        p.message = errorText(err);
        activity.update(logId, { outcome: 'FAILED', detail: `${type} failed: ${err instanceof Error ? err.message : err}` });
        if (alive.current) {
          setProgress({ ...p });
          setBusy(false);
        }
        notify('error', `${label} failed: ${p.message}`);
        return;
      }
      if (alive.current) setProgress({ ...p, steps: [...p.steps] });
      let polls = 0;
      let errors = 0;
      while (!FINAL.has(p.status) && polls < maxPolls && alive.current) {
        await sleep(pollMs);
        polls += 1;
        try {
          const c = await client.command(vin, commandId);
          if (c.status !== p.status) p.steps.push(c.status);
          p.status = c.status;
          p.reason = c.reason;
        } catch (err) {
          if ((err as { status?: number }).status === 401) return;
          errors += 1;
          if (errors >= 5) break;
        }
        if (alive.current) setProgress({ ...p, steps: [...p.steps] });
      }
      if (!FINAL.has(p.status)) p.message = `${p.message} The final state is not known after ${polls} polls. The live status is refreshed.`;
      const ok = p.status === 'SUCCEEDED';
      activity.update(logId, {
        outcome: ok ? 'OK' : p.status === 'FAILED' ? 'FAILED' : 'PENDING',
        detail: `${type}: ${words(p.status)}${p.reason ? ` (${words(p.reason)})` : ''}. Command ${commandId}.${note?.caseNumber ? ` Case note ${note.caseNumber}.` : ''}`,
      });
      if (!alive.current) return;
      setProgress({ ...p, steps: [...p.steps] });
      await onFinished();
      if (!alive.current) return;
      setBusy(false);
      if (ok) notify('success', `${label} succeeded for ${vin}.`);
      else notify('error', `${label} ${words(p.status).toLowerCase()}${p.reason ? ` (${words(p.reason)})` : ''}.`);
    },
    [vin, customerId, customerName, onFinished, notify, client, pollMs, maxPolls],
  );

  return { progress, busy, run };
}
