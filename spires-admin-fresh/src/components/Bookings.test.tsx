import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import Bookings from './Bookings';
import { Booking } from '../types/types';
import { applyBulkJobUpdates } from '../utils/applyBulkJobUpdates';
import { commitQuickAllocation, commitQuickPayment } from '../utils/quickBookingWrite';

jest.mock('../utils/applyBulkJobUpdates', () => ({
  applyBulkJobUpdates: jest.fn(() => Promise.resolve()),
}));

jest.mock('../utils/firebase', () => ({ functions: {}, db: {} }));
jest.mock('firebase/firestore', () => ({
  collection: jest.fn(() => ({})),
  onSnapshot: jest.fn((_ref: unknown, onNext: (snapshot: { docs: never[] }) => void) => {
    onNext({ docs: [] });
    return () => undefined;
  }),
}));
jest.mock('firebase/functions', () => ({
  httpsCallable: () => () => Promise.resolve({ data: { ready: false } }),
}));
jest.mock('../utils/pdfGenerator', () => ({ generateBookingConfirmationPdfBlob: jest.fn() }));
jest.mock('../utils/quickBookingWrite', () => ({
  allocationConflict: jest.fn(() => ''),
  commitQuickAllocation: jest.fn(),
  commitQuickPayment: jest.fn(),
}));

const booking = (id: string, name: string): Booking => ({
  id, bookingNumber: id, hirerName: name, hirerPhone: '07000000000', hirerAddress: '',
  pickupLocation: 'Oxford', destination: 'Diddly Squat Farm', pickupTime: '2026-10-31T16:30:00Z',
  dateTime: '2026-10-31T16:30:00Z', bookingMethod: 'internet', status: 'awaiting_customer_confirmation',
  actualFare: 42.50, amountReceivedPence: 1250, paymentStatus: 'partial', quoteAcceptanceSubstatus: 'awaiting_payment',
});
const callbacks = {
  onAddBooking: jest.fn(), onEditBooking: jest.fn(), onSaveBookingDirect: jest.fn(),
  onDeleteBooking: jest.fn(), onGeneratePDF: jest.fn(), onDuplicateBooking: jest.fn(), onCreateReturnBooking: jest.fn(),
};

beforeEach(() => {
  sessionStorage.clear();
  (applyBulkJobUpdates as jest.Mock).mockClear();
});

test('shows known completed money when other jobs have no amount', () => {
  const priced = booking('SP1', 'Priced');
  priced.status = 'completed';
  priced.actualFare = 40;
  priced.amountReceivedPence = 4000;
  priced.driverId = 'd1';
  const blank = booking('SP2', 'Blank');
  blank.status = 'completed';
  blank.actualFare = undefined;
  blank.amountReceivedPence = undefined;
  blank.driverId = 'd1';
  render(<Bookings bookings={[priced, blank]} drivers={[{ id: 'd1', name: 'Wasif Nawaz', licenseNumber: '', phoneNumber: '', email: '', active: true, licenseExpiry: '' }]} vehicles={[]} {...callbacks} />);
  fireEvent.click(screen.getByRole('button', { name: 'All bookings' }));
  expect(screen.getAllByText('£40.00').length).toBeGreaterThan(1);
  expect(screen.getByText('Recorded payment (1)')).toBeTruthy();
  expect(screen.getByText('Payment not recorded (1)')).toBeTruthy();
  expect(screen.getByText('1 completed job has no quoted fare.')).toBeTruthy();
  expect(screen.getByText('1 completed job has no recorded payment.')).toBeTruthy();
  expect(screen.getByText('Jobs with no quoted fare are left out of the driver amounts.')).toBeTruthy();
});

test('shows the deposit balance and gives an accepted quote a payment action', () => {
  const row = booking('SP1', 'Test Customer');
  render(<Bookings bookings={[row]} drivers={[]} vehicles={[]} {...callbacks} />);
  fireEvent.click(screen.getByRole('button', { name: 'All bookings' }));
  expect(screen.getByText('Received £12.50 · Remaining £30.00')).toBeTruthy();
  expect(screen.getAllByText('Awaiting payment').length).toBeGreaterThan(1);
  fireEvent.click(screen.getByRole('button', { name: 'Open booking for Test Customer' }));
  expect(callbacks.onEditBooking).toHaveBeenCalledWith(row);
  expect(screen.queryByRole('menuitem', { name: 'Delete' })).toBeNull();
});

test('search remains applied when a month filter is selected', () => {
  const { container } = render(<Bookings bookings={[booking('SP1', 'Alice'), booking('SP2', 'Bob')]} drivers={[]} vehicles={[]} {...callbacks} />);
  fireEvent.click(screen.getByRole('button', { name: 'All bookings' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Search bookings' }), { target: { value: 'Alice' } });
  fireEvent.click(screen.getByRole('button', { name: 'Filters' }));
  fireEvent.change(container.querySelector('input[type="month"]')!, { target: { value: '2026-10' } });
  expect(screen.getByText('Alice')).toBeTruthy();
  expect(screen.queryByText('Bob')).toBeNull();
});

test('updates the selected jobs and leaves an unaccepted quote unchanged', async () => {
  const open = booking('SP1', 'Alice');
  const quoted = booking('SP9', 'Quoted');
  quoted.quoteIssuedVersion = 2;
  render(<Bookings bookings={[open, quoted]} drivers={[{ id: 'd1', name: 'Sam', licenseNumber: '', phoneNumber: '', email: '', active: true, licenseExpiry: '' }]} vehicles={[]} {...callbacks} />);
  fireEvent.click(screen.getByRole('button', { name: 'All bookings' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Select all shown jobs' }));
  fireEvent.change(screen.getByRole('combobox', { name: 'Job status' }), { target: { value: 'confirmed' } });
  fireEvent.click(screen.getByRole('button', { name: 'Apply to 2 jobs' }));
  await waitFor(() => expect(screen.getByText(/left unchanged/)).toBeTruthy());
  const updates = (applyBulkJobUpdates as jest.Mock).mock.calls[0][1];
  expect(updates).toEqual([{ id: 'SP1', revision: 0, patch: { status: 'confirmed', adminStatus: 'confirmed', customerStatus: 'confirmed' } }]);
  expect(screen.getByText(/SP9: Open the booking and set the status to Confirmed/)).toBeTruthy();
});

test('records a payment and a return driver without opening the booking, and keeps the selection when the save conflicts', async () => {
  const row = booking('SP1', 'Test Customer');
  row.status = 'completed';
  row.bookingType = 'return';
  row.returnPickupTime = '2027-01-15T19:05:00Z';
  row.returnPickupLocation = 'London Heathrow Terminal 2';
  row.returnDestination = 'Oxford';
  (commitQuickPayment as jest.Mock).mockRejectedValueOnce(new Error('This booking was saved in another session. Your edits are still on this screen. Reload the saved booking, then apply your changes again.'));
  (commitQuickAllocation as jest.Mock).mockResolvedValueOnce(undefined);
  render(<Bookings bookings={[row]} drivers={[{ id: 'd1', name: 'Sam', licenseNumber: '', phoneNumber: '', email: '', active: true, licenseExpiry: '' }]} vehicles={[{ id: 'v1', registration: 'AB12 CDE', make: '', model: '', year: '', color: '', available: true }]} {...callbacks} />);
  expect(screen.getByText(/London Heathrow Terminal 2/)).toBeTruthy();
  const recordPayment = screen.queryByRole('button', { name: 'Record payment for SP1' });
  if (recordPayment) fireEvent.click(recordPayment);
  fireEvent.change(screen.getAllByLabelText('Amount received for SP1')[0], { target: { value: '20.00' } });
  fireEvent.click(screen.getAllByRole('button', { name: 'Record this payment' })[0]);
  expect(await screen.findByText(/saved in another session/)).toBeTruthy();
  expect(screen.getAllByLabelText('Amount received for SP1')[0]).toHaveValue('20.00');
  expect(callbacks.onEditBooking).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Return driver for SP1'), { target: { value: 'd1' } });
  fireEvent.change(screen.getByLabelText('Return vehicle for SP1'), { target: { value: 'v1' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save allocation' }));
  expect(await screen.findByText('Return driver and vehicle saved.')).toBeTruthy();
  expect(commitQuickAllocation).toHaveBeenCalled();
  expect(screen.getAllByLabelText('Return driver for SP1')[0]).toHaveValue('d1');
});

test('shows one future return when the outbound is already completed', () => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2026-11-12T12:00:00Z'));
  const row: Booking = {
    id: 'sp-test-17',
    bookingNumber: 'SP-TEST-17',
    hirerName: 'Customer',
    hirerPhone: '07000000000',
    hirerAddress: '',
    pickupLocation: '42 Fictional Lane OX1 1ZZ',
    destination: 'London Heathrow Terminal 2',
    pickupTime: '2026-10-30T17:25:00Z',
    dateTime: '2026-10-30T17:25:00Z',
    bookingMethod: 'telephone',
    status: 'completed',
    bookingType: 'return',
    returnPickupTime: '2026-11-15T19:05:00Z',
    returnPickupLocation: 'London Heathrow Terminal 2',
    returnDestination: '42 Fictional Lane OX1 1ZZ',
    actualFare: 180,
    paymentStatus: 'paid',
    amountReceivedPence: 18000,
  };
  try {
    render(<Bookings bookings={[row]} drivers={[]} vehicles={[]} {...callbacks} />);
    expect(screen.getAllByText(/SP-TEST-17/)).toHaveLength(1);
    expect(screen.getByText(/Return: London Heathrow Terminal 2/)).toBeTruthy();
    expect(screen.getByText(/→ 42 Fictional Lane OX1 1ZZ/)).toBeTruthy();
    expect(screen.getByText('Needs review')).toBeTruthy();
    expect(screen.getByText('Driver not confirmed')).toBeTruthy();
    expect(screen.getAllByText('Booking total £180.00').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Included in the booking total.').length).toBeGreaterThan(0);
    expect(screen.queryByText('42 Fictional Lane OX1 1ZZ → London Heathrow Terminal 2')).toBeNull();
  } finally {
    jest.useRealTimers();
  }
});

test('the upcoming shortcut clears saved filters that would hide upcoming jobs', () => {
  sessionStorage.setItem('spires_admin_booking_filters', JSON.stringify({ search: 'old search', quickView: 'past' }));
  const handled = jest.fn();
  render(<Bookings bookings={[]} drivers={[]} vehicles={[]} {...callbacks} showUpcoming onShortcutHandled={handled}/>);
  expect(handled).toHaveBeenCalled();
  expect((screen.getByLabelText('Search bookings') as HTMLInputElement).value).toBe('');
  expect(screen.getByRole('button', {name:'Upcoming'}).getAttribute('aria-pressed')).toBe('true');
});
