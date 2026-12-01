import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { EV, renderWithShell, vehicle } from '../../test/render';
import { ServicePanel } from './ServicePanel';

const centers = [{ id: 'sc-001', name: 'DriveLink Service Downtown' }];

describe('ServicePanel', () => {
  it('books a service in the modal dialog and shows the result', async () => {
    const book = vi.fn().mockResolvedValue({ data: { requestId: 'srq-1', status: 'CONFIRMED', serviceCenterId: 'sc-001', preferredDate: '2030-01-02' }, correlationId: 'c-4' });
    const onBooked = vi.fn();
    renderWithShell(<ServicePanel vehicle={vehicle()} centers={centers} customerId="usr-1001" customerName="Alex Rivera" onBooked={onBooked} book={book} />);
    expect(screen.getByText('No service requests for this vehicle.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Book service' }));
    const dialog = screen.getByRole('dialog', { name: 'Book service for Aurora' });
    expect(dialog).toBeInTheDocument();
    expect(screen.getByLabelText('Dealer')).toHaveFocus();
    await userEvent.selectOptions(screen.getByLabelText('Dealer'), 'sc-001');
    await userEvent.clear(screen.getByLabelText('Preferred date'));
    await userEvent.type(screen.getByLabelText('Preferred date'), '2030-01-02');
    await userEvent.type(screen.getByLabelText('Notes'), 'Rattle in the rear door');
    await userEvent.click(screen.getByRole('button', { name: 'Confirm booking' }));
    expect(book).toHaveBeenCalledWith(EV, { serviceCenterId: 'sc-001', preferredDate: '2030-01-02', notes: 'Rattle in the rear door' });
    expect(await screen.findByText(/Service request srq-1: Confirmed\./, { selector: '[data-qa="booking-outcome"]' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onBooked).toHaveBeenCalled();
  });

  it('Escape closes the dialog without a booking', async () => {
    const book = vi.fn();
    renderWithShell(<ServicePanel vehicle={vehicle()} centers={centers} customerId="u" customerName="n" onBooked={() => {}} book={book} />);
    await userEvent.click(screen.getByRole('button', { name: 'Book service' }));
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(book).not.toHaveBeenCalled();
  });
});
