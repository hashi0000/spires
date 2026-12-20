import React, { useEffect, useState } from 'react';
import { collection, getDocs, orderBy, query } from 'firebase/firestore';
import { db } from '../utils/firebase';

type ActivityRow = {
  at: number;
  label: string;
  actor: string;
  detail: string;
};

function millis(value: unknown): number | null {
  if (!value) return null;
  if (typeof value === 'object' && value && typeof (value as { toDate?: () => Date }).toDate === 'function') {
    const date = (value as { toDate: () => Date }).toDate();
    return Number.isNaN(date.getTime()) ? null : date.getTime();
  }
  const parsed = new Date(String(value)).getTime();
  return Number.isNaN(parsed) ? null : parsed;
}

function london(value: number): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(value));
}

function actorLabel(raw: unknown): string {
  const value = String(raw || '').trim();
  if (!value) return 'Unknown';
  if (value === 'quote_link' || value === 'customer') return 'Customer';
  if (value.includes('@')) return value;
  if (value.startsWith('admin:')) return value.slice(6) || 'Named staff member';
  if (value.startsWith('fam_') || value.length > 20) return 'Driver';
  return value;
}

function push(rows: ActivityRow[], at: unknown, label: string, actor: unknown, detail = '') {
  const time = millis(at);
  if (time == null) return;
  rows.push({ at: time, label, actor: actorLabel(actor), detail });
}

export default function BookingActivity({ booking }: { booking: Record<string, unknown> | null }) {
  const [rows, setRows] = useState<ActivityRow[]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    async function load() {
      if (!booking?.id) return;
      const next: ActivityRow[] = [];
      push(next, booking.createdAt, 'Enquiry submitted', booking.createdByUid || booking.source || 'Customer');
      push(next, booking.quoteEmailSentAt, 'Quotation issued', booking.staffRespondedBy || 'Unknown');
      push(next, booking.quoteAcceptedAt, 'Quotation accepted', booking.quoteAcceptedBy || 'Customer');
      push(next, booking.termsAcceptedAt, 'Terms accepted', booking.acceptanceMethod || 'Customer');
      push(next, booking.staffConfirmedAt, 'Booking confirmed', booking.staffConfirmedBy || 'Named staff member', String(booking.staffConfirmationReason || ''));
      push(next, booking.depositWaivedAt, 'Deposit waived', booking.depositWaivedBy || 'Unknown', String(booking.depositWaiveReason || ''));
      push(next, booking.paymentRecordedAt, 'Deposit received', booking.paymentRecordedBy || 'Unknown');
      push(next, booking.confirmationEmailSentAt, 'Confirmation email sent', 'Automated system');
      push(next, booking.cancelledAt, 'Booking cancelled', booking.cancelledByUid || 'Unknown');
      push(next, booking.disputeReportedAt, 'Booking disputed', booking.disputeReportedBy || 'Customer');
      push(next, booking.dispatchOverrideAt, 'Manual override', booking.dispatchOverrideBy || 'Named staff member', String(booking.dispatchOverrideReason || ''));
      push(next, booking.outboundCompletedAt, 'Journey completed', booking.outboundCompletedByUid || 'Driver');
      try {
        const snap = await getDocs(query(collection(db, 'bookings', String(booking.id), 'audit'), orderBy('at', 'asc')));
        snap.forEach((docSnap) => {
          const data = docSnap.data() || {};
          const action = String(data.action || 'Activity');
          const labels: Record<string, string> = {
            quote_issued: 'Quotation issued',
            quote_accepted: 'Quotation accepted',
            telephone_confirmed: 'Telephone confirmed',
            terms_accepted: 'Terms accepted',
            terms_accepted_at_quote: 'Terms accepted',
            acceptance_recorded_by_admin: 'Booking confirmed',
            staff_confirmation: 'Booking confirmed',
            payment_recorded: 'Deposit received',
            dispatch_override: 'Manual override',
            dispute_submitted: 'Booking disputed',
            complete_and_record_payment: 'Journey completed',
            leg_completed: 'Journey completed',
          };
          push(next, data.at, labels[action] || action.replace(/_/g, ' '), data.actorEmail || data.actorUid || 'Unknown', String(data.reason || ''));
        });
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Activity history could not be loaded.');
      }
      const seen = new Set<string>();
      const unique = next
        .sort((a, b) => a.at - b.at)
        .filter((row) => {
          const key = `${row.label}|${row.at}|${row.detail}`;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
      if (!cancelled) setRows(unique);
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [booking]);

  if (!booking) return null;
  return (
    <div>
      {error ? <p className="text-sm" style={{ color: '#9a3412' }}>{error}</p> : null}
      {rows.length === 0 ? <p className="text-sm text-gray-600">No dated activity is recorded for this booking.</p> : (
        <ol className="text-sm" style={{ paddingLeft: '1.1rem' }}>
          {rows.map((row) => (
            <li key={`${row.label}-${row.at}-${row.detail}`} style={{ marginBottom: '0.45rem' }}>
              <strong>{row.label}</strong>
              {' · '}
              {london(row.at)}
              {' · '}
              {row.actor}
              {row.detail ? ` · ${row.detail}` : ''}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
