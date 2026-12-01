import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderWithShell } from '../test/render';
import { SearchPage } from './SearchPage';

describe('SearchPage', () => {
  it('searches by email and shows a card with a link to the Customer 360', async () => {
    const search = vi.fn().mockResolvedValue({
      query: 'alex.rivera@drivelink.test',
      matchType: 'EMAIL',
      customers: [{ userId: 'usr-1001', email: 'alex.rivera@drivelink.test', name: 'Alex Rivera', role: 'CUSTOMER', crmContactId: 'C-usr-1001' }],
    });
    renderWithShell(<SearchPage search={search} />);
    expect(screen.getByRole('heading', { name: 'Find a customer' })).toBeInTheDocument();
    await userEvent.type(screen.getByRole('searchbox', { name: 'Name, email or VIN' }), 'alex.rivera@drivelink.test');
    await userEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(search).toHaveBeenCalledWith('alex.rivera@drivelink.test');
    const link = await screen.findByRole('link', { name: 'Alex Rivera' });
    expect(link).toHaveAttribute('href', '/care/next/customers/usr-1001');
    expect(window.location.search).toBe('?q=alex.rivera%40drivelink.test');
  });

  it('says when nothing matches', async () => {
    const search = vi.fn().mockResolvedValue({ query: 'nobody', matchType: 'TEXT', customers: [] });
    window.history.replaceState(null, '', '/care/next/?q=nobody');
    renderWithShell(<SearchPage search={search} />);
    expect(await screen.findByText('No customer matches “nobody”.')).toBeInTheDocument();
  });
});
