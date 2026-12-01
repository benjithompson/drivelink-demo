import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderWithShell, vehicle } from '../../test/render';
import { CasesPanel } from './CasesPanel';

describe('CasesPanel', () => {
  it('asks for a subject', async () => {
    const logCase = vi.fn();
    renderWithShell(<CasesPanel cases={[]} vehicles={[vehicle()]} customerId="usr-1001" customerName="Alex Rivera" onLogged={() => {}} logCase={logCase} />);
    await userEvent.click(screen.getByRole('button', { name: 'Log case' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Type a subject.');
    expect(logCase).not.toHaveBeenCalled();
  });

  it('logs a case with the same labels as classic and shows the result', async () => {
    const logCase = vi.fn().mockResolvedValue({ data: { caseNumber: 'CASE-42', subject: 'Key fob lost', status: 'NEW' }, correlationId: 'c-3' });
    const onLogged = vi.fn();
    renderWithShell(<CasesPanel cases={[{ caseNumber: 'CASE-1', subject: 'Older case', status: 'CLOSED', createdAt: '2026-01-01T00:00:00Z' }]} vehicles={[vehicle()]} customerId="usr-1001" customerName="Alex Rivera" onLogged={onLogged} logCase={logCase} />);
    expect(screen.getByRole('heading', { name: 'CRM cases (1)' })).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Subject'), 'Key fob lost');
    await userEvent.selectOptions(screen.getByLabelText('Vehicle'), 'DLEV26AURA0000101');
    await userEvent.type(screen.getByLabelText('Description'), 'Customer lost the second key.');
    await userEvent.click(screen.getByRole('button', { name: 'Log case' }));
    expect(logCase).toHaveBeenCalledWith('usr-1001', { subject: 'Key fob lost', description: 'Customer lost the second key.', vin: 'DLEV26AURA0000101' });
    expect(await screen.findByText('Case CASE-42 logged: Key fob lost.', { selector: '[data-qa="new-case-done"]' })).toBeInTheDocument();
    expect(screen.getByLabelText('Subject')).toHaveValue('');
    expect(onLogged).toHaveBeenCalled();
  });
});
