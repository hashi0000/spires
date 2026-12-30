import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import AccountTrips from './AccountTrips';
import Navigation from './Navigation';
import { navigation } from '../utils/constants';
import { loadGeneralInvoiceVault } from '../utils/generalInvoiceStorage';

jest.mock('../utils/generalInvoiceStorage', () => ({ loadGeneralInvoiceVault: jest.fn() }));

test('billing waits for invoice history and recovers without writing on retry', async () => {
  (loadGeneralInvoiceVault as jest.Mock).mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ invoices: [], clients: [] });
  const write = jest.fn();
  render(<AccountTrips bookings={[]} onUpdateBooking={write} onCreateInvoiceDraft={write} onOpenBooking={write}/>);
  expect(screen.getByRole('status')).toBeTruthy();
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.queryByRole('searchbox')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByRole('searchbox')).toBeTruthy();
  expect(write).not.toHaveBeenCalled();
});

test('all office sections are reachable exactly once and respect staff visibility', () => {
  const select = jest.fn();
  const props = { activeTab: 'dashboard', setActiveTab: select, open: false, onClose: jest.fn() };
  const { container, rerender } = render(<Navigation {...props} isAdmin />);
  const buttons = () => Array.from(container.querySelectorAll('.admin-nav-button'));
  expect(buttons()).toHaveLength(navigation.length);
  buttons().forEach(button => fireEvent.click(button));
  expect(select.mock.calls.map(args => args[0]).sort()).toEqual(navigation.map(item => item.id).sort());
  rerender(<Navigation {...props} />);
  expect(buttons()).toHaveLength(navigation.filter(item => !item.adminOnly).length);
  for (const item of navigation.filter(item => item.adminOnly)) expect(screen.queryByText(item.name)).toBeNull();
});
