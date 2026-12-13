import React, { useState } from 'react';
import BookingModal from './BookingModal';

const base = {
  bookingNumber: 'SP-1042',
  dateTime: '2026-12-18T09:30:00',
  pickupTime: '2026-12-18T09:30:00',
  hirerName: 'Alex Morgan',
  hirerPhone: '07700 900123',
  email: 'alex@example.com',
  hirerEmail: 'alex@example.com',
  pickupLocation: 'Heathrow Terminal 5',
  destination: 'Estelle Manor, Eynsham Park, North Leigh, Witney, OX29 6PN',
  status: 'confirmed',
  paymentMethod: 'card',
  vehicleType: 'standard',
  bookingType: 'one_way',
  passengers: 2,
  luggage: 1,
  depositRequired: false,
  revision: 3,
};

const cases = {
  unpaid: {
    ...base,
    id: 'preview-unpaid',
    actualFare: 145,
    amountReceivedPence: 0,
    paymentStatus: 'pending',
  },
  partial: {
    ...base,
    id: 'preview-partial',
    bookingNumber: 'SP-1048',
    actualFare: 220,
    amountReceivedPence: 10000,
    paymentStatus: 'partial',
    paymentEntries: [{ clientRequestId: 'p1', amountPence: 10000, method: 'card', note: 'Deposit' }],
  },
  rav4: {
    ...base,
    id: 'preview-rav4',
    bookingNumber: 'SP-1102',
    actualFare: 55,
    amountReceivedPence: 0,
    paymentStatus: 'pending',
    pickupLocation: 'Oxford Railway Station',
    destination: 'Soho Farmhouse',
    rav4Upgrade: { requested: true, status: 'requested', feePounds: 10, feePence: 1000 },
  },
  confirmed: {
    ...base,
    id: 'preview-confirmed',
    bookingNumber: 'SP-1108',
    actualFare: 65,
    amountReceivedPence: 6500,
    paymentStatus: 'paid',
    rav4Upgrade: { requested: true, status: 'confirmed', feePounds: 15, feePence: 1500 },
  },
  plain: {
    ...base,
    id: 'preview-plain',
    bookingNumber: 'SP-986',
    actualFare: 45,
    amountReceivedPence: 4500,
    paymentStatus: 'paid',
    paymentMethod: 'cash',
    pickupLocation: 'Oxford City Centre',
    destination: 'Estelle Manor, Eynsham Park, North Leigh',
  },
};

type CaseId = keyof typeof cases;

export default function BookingDialogPreview() {
  const [which, setWhich] = useState<CaseId>('unpaid');
  const [open, setOpen] = useState(true);
  return (
    <div style={{ minHeight: '100vh', background: '#e7e1d6' }}>
      <div style={{ display: 'flex', gap: '0.5rem', padding: '0.75rem', flexWrap: 'wrap' }}>
        {(Object.keys(cases) as CaseId[]).map((id) => (
          <button key={id} type="button" className="btn btn-secondary" onClick={() => { setWhich(id); setOpen(true); }}>
            {id}
          </button>
        ))}
      </div>
      {open ? (
        <BookingModal
          key={which}
          isOpen
          onClose={() => setOpen(false)}
          editingBooking={cases[which]}
          activeDrivers={[]}
          availableVehicles={[]}
        />
      ) : null}
    </div>
  );
}
