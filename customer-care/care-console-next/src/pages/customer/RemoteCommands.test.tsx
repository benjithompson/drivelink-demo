import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { activity } from '../../lib/activity';
import { EV, renderWithShell, vehicle } from '../../test/render';
import { RemoteCommands } from './RemoteCommands';

describe('RemoteCommands', () => {
  it('sends Unlock, polls to Succeeded, then reloads the Customer 360', async () => {
    const client = {
      sendCommand: vi.fn().mockResolvedValue({ data: { command: { commandId: 'cmd-1', type: 'UNLOCK', status: 'QUEUED' }, caseNote: { caseNumber: 'CASE-9' } }, correlationId: 'c-1' }),
      command: vi.fn().mockResolvedValueOnce({ commandId: 'cmd-1', type: 'UNLOCK', status: 'PENDING' }).mockResolvedValue({ commandId: 'cmd-1', type: 'UNLOCK', status: 'SUCCEEDED' }),
    };
    const onFinished = vi.fn();
    renderWithShell(<RemoteCommands vehicle={vehicle()} customerId="usr-1001" customerName="Alex Rivera" onFinished={onFinished} client={client} pollMs={1} />);
    expect(screen.getByText('No command sent yet.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Unlock' }));
    expect(client.sendCommand).toHaveBeenCalledWith(EV, 'UNLOCK');
    await waitFor(() => expect(onFinished).toHaveBeenCalled());
    const tracker = screen.getByRole('status', { name: 'Command progress' });
    expect(tracker).toHaveAttribute('data-state', 'SUCCEEDED');
    expect(tracker).toHaveTextContent('Succeeded');
    expect(tracker).toHaveTextContent('CRM case note CASE-9.');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Lock' })).toBeEnabled());
    expect(activity.list()[0]).toMatchObject({ action: 'COMMAND_UNLOCK', outcome: 'OK', vin: EV });
  });

  it('shows a failed send inline and keeps the buttons usable', async () => {
    const client = { sendCommand: vi.fn().mockRejectedValue(new Error('Vehicle offline')), command: vi.fn() };
    renderWithShell(<RemoteCommands vehicle={vehicle()} customerId="usr-1001" customerName="Alex Rivera" onFinished={() => {}} client={client} pollMs={1} />);
    await userEvent.click(screen.getByRole('button', { name: 'Lock' }));
    expect(await screen.findByText('Vehicle offline', { selector: '[data-qa="command-failure"]' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Unlock' })).toBeEnabled();
    expect(client.command).not.toHaveBeenCalled();
  });
});
