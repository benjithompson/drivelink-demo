import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { EV, renderWithShell, vehicle } from '../../test/render';
import { ChargeLimits } from './ChargeLimits';

describe('ChargeLimits', () => {
  it('shows the AC and DC limits and saves a new AC limit', async () => {
    const save = vi.fn().mockResolvedValue({ data: { chargeSettings: { acTargetPct: 70, dcTargetPct: 90 }, caseNote: { caseNumber: 'CASE-7' } }, correlationId: 'c-2' });
    const onSaved = vi.fn();
    renderWithShell(<ChargeLimits vehicle={vehicle()} customerId="usr-1001" customerName="Alex Rivera" onSaved={onSaved} save={save} />);
    const ac = screen.getByRole('group', { name: 'AC limit' });
    expect(within(ac).getByRole('radio', { name: '80 %' })).toBeChecked();
    expect(within(screen.getByRole('group', { name: 'DC limit' })).getByRole('radio', { name: '90 %' })).toBeChecked();
    await userEvent.click(within(ac).getByRole('radio', { name: '70 %' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save limits' }));
    expect(save).toHaveBeenCalledWith(EV, { acTargetPct: 70, dcTargetPct: 90 });
    expect(await screen.findByText(/Saved: AC 70 %, DC 90 %\. CRM case note CASE-7\./, { selector: '[data-qa="charging-saved-msg"]' })).toBeInTheDocument();
    expect(onSaved).toHaveBeenCalled();
  });

  it('says that an ICE car has no charging', () => {
    renderWithShell(<ChargeLimits vehicle={vehicle({ powertrain: 'ICE', chargeSettings: null })} customerId="u" customerName="n" onSaved={() => {}} />);
    expect(screen.getByText('This vehicle has no charging (ICE).')).toBeInTheDocument();
  });

  it('shows a failed part inline', () => {
    renderWithShell(<ChargeLimits vehicle={vehicle({ chargeSettings: { error: 'Charge settings unavailable (HTTP 503)' } })} customerId="u" customerName="n" onSaved={() => {}} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Unavailable: Charge settings unavailable (HTTP 503)');
  });
});
