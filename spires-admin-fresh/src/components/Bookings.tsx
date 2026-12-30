import React, { useEffect, useMemo, useRef, useState } from 'react';
import { httpsCallable } from 'firebase/functions';
import { collection, onSnapshot } from 'firebase/firestore';
import { channelForStaffGoogleAds } from '../utils/advertisingResults';
import { Plus, Edit3, Trash2, Download, Calendar, PoundSterling, Filter, X, Copy, AlertCircle, Mail, ArrowLeftRight, Send } from 'lucide-react';
import { Booking, Driver, Vehicle, ExtendedBooking } from '../types/types';
import { bookingMoney } from '../utils/bookingMoney';
import { paymentDisplay } from '../utils/paymentDisplay';
import { effectiveWorkflowStatus, bookingMatchesStatusFilter, workflowBadgeClass, workflowStatusLabel } from '../utils/bookingWorkflow';
import { executiveAwaitingAvailability, formatVehicleTypeLabel } from '../utils/vehicleTypes';
import { isCustomerBooking, isPendingIncomingRequest } from '../utils/bookingMapper';
import { brandOf } from '../utils/brand';
import { db, functions } from '../utils/firebase';
import { planBulkJobUpdate, type BulkJobChanges } from '../utils/bulkBookingEdit';
import { describeStops, hasExtraStops, normaliseStops, openReturnSummary } from '../utils/journeyStops';
import { journeyLegs, legsForQuickView, type JourneyLeg } from '../utils/journeyLegs';
import { londonExportDate, londonExportTime } from '../utils/bookingDates';
import { buildAnalysisCsv, type AnalysisBooking } from '../utils/analysisExport';
import { buildAccountingSummary } from '../utils/accountingSummary';
import { applyBulkJobUpdates } from '../utils/applyBulkJobUpdates';
import { bookingTotalLabel, extraStopsNeedAgreement, legacyPaidWithoutAmount } from '../utils/bookingOps';
import { generateBookingConfirmationPdfBlob } from '../utils/pdfGenerator';
import { resolveCustomerDocument } from '../generatedDocuments/documentType';
import { blobToRawBase64 } from '../utils/blobToBase64';
import { getCallableErrorMessage } from '../utils/callableErrorMessage';
import JourneyStatsCard from './JourneyStatsCard';
import { QuickBookingActions } from './QuickBookingActions';
import { JobCardStatusControls } from './JobCardStatusControls';
import { JobsSelectionBar, selectedRowsFromKeys } from './JobsSelectionBar';
import { jobSelectionKey, resolveJobCardLeg } from '../utils/jobCardActions';
import { bookingNextAction } from '../utils/bookingNextAction';

type QuickView = 'all' | 'today' | 'tomorrow' | 'upcoming' | 'past' | 'unassigned' | 'awaiting_payment' | 'unanswered' | 'needs_attention';
const FILTER_KEY = 'spires_admin_booking_filters';
const SCROLL_KEY = 'spires_admin_bookings_scroll';

function londonDay(value?: string | Date | null): string {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

function gbp(value: number | null): string {
  return value === null ? "Unknown" : `£${value.toFixed(2)}`;
}

function missingCount(count: number, reason: string): string {
  return count === 1 ? `1 completed job has ${reason}.` : `${count} completed jobs have ${reason}.`;
}

function londonWhen(value?: string | Date | null, timeRecorded = true): string {
  if (!value) return 'Date not recorded';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return 'Date not recorded';
  if (!timeRecorded) {
    return date.toLocaleDateString('en-GB', { timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  }
  return date.toLocaleString('en-GB', { timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

function bookingNeedsAttention(booking: Booking): boolean {
  const ext = booking as ExtendedBooking;
  const confirmed = ['confirmed', 'allocated'].includes(String(booking.status || ''));
  if (!confirmed) return false;
  if (!booking.pickupTime && !booking.dateTime && !(ext as { arrivalDate?: string }).arrivalDate) return true;
  if ((booking.bookingType === 'return' || ext.returnTrip) && !ext.returnPickupTime && !ext.returnDateTime && !ext.returnDate && !(ext as { returnArrivalDate?: string }).returnArrivalDate) return true;
  if (ext.returnAirportCollection && ext.returnCollectionArrangement !== 'fixed_time' && !ext.returnFlightNumber) return true;
  if (booking.paymentStatus === 'paid' && !(Number(booking.amountReceivedPence) > 0) && Number(booking.actualFare) > 0) return true;
  return false;
}

function paymentLabel(booking: Booking): string {
  if (booking.quoteAcceptanceSubstatus === 'awaiting_payment' && booking.paymentStatus !== 'paid') return 'Awaiting payment';
  if (booking.paymentStatus === 'paid') return 'Paid';
  if (booking.paymentStatus === 'partial') return 'Part paid';
  if (booking.paymentStatus === 'refunded') return 'Refunded';
  return 'Unpaid';
}

function isReturnBooking(booking: Booking): boolean {
  const row = booking as ExtendedBooking;
  return row.bookingType === 'return' || Boolean(row.returnPickupLocation && row.returnDestination);
}

const recordBookingSource = httpsCallable(functions, 'recordBookingSource');
const markEnquiryResponded = httpsCallable(functions, 'markEnquiryResponded');

function queueHints(booking: Booking): string[] {
  const row = booking as Booking & { dateTime?: string; requestFollowUp?: string; createdAt?: Date | string };
  const hints: string[] = [];
  const created = row.createdAt instanceof Date ? row.createdAt : new Date(row.createdAt || 0);
  const waited = (Date.now() - created.getTime()) / 36e5;
  if (Number.isFinite(waited) && waited >= 0) {
    hints.push(waited >= 1 ? `Received ${Math.floor(waited)}h ago` : 'Received just now');
    if (waited >= 24) hints.push('Awaiting a response for over 24 hours');
    else if (waited >= 12) hints.push('Awaiting a response for over 12 hours');
  }
  const pickup = new Date(booking.pickupTime || row.dateTime || 0).getTime();
  const until = (pickup - Date.now()) / 36e5;
  if (Number.isFinite(until) && until >= 0 && until <= 24) hints.push('Journey within 24 hours');
  else if (Number.isFinite(until) && until > 24 && until <= 48) hints.push('Journey within 48 hours');
  if (row.requestFollowUp) hints.push(String(row.requestFollowUp));
  return hints;
}

function EnquiryQueueActions({ booking }: { booking: Booking }) {
  const row = booking as Booking & { awaitingStaffResponse?: boolean; staffResponseMethod?: string };
  const [method, setMethod] = useState('telephone');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  if (!booking.id) return null;
  const manual = ['whatsapp', 'telephone', 'email', 'other'].includes(String(row.staffResponseMethod || ''));
  async function send(undo: boolean) {
    setBusy(true);
    setNote('');
    try {
      await markEnquiryResponded({ bookingId: booking.id, method, undo });
    } catch (error) {
      setNote(getCallableErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }
  if (row.awaitingStaffResponse) {
    return (
      <div className="booking-ref">
        {queueHints(booking).join(' · ')}
        <div>
          <select aria-label="Response method" value={method} onChange={(event) => setMethod(event.target.value)} disabled={busy}>
            <option value="telephone">Telephone</option>
            <option value="whatsapp">WhatsApp</option>
            <option value="email">Email</option>
            <option value="other">Other</option>
          </select>
          <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void send(false)}>Mark as responded</button>
        </div>
        {note ? <span>{note}</span> : null}
      </div>
    );
  }
  if (!manual) return null;
  return (
    <div className="booking-ref">
      <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void send(true)}>Undo response mark</button>
      {note ? <span>{note}</span> : null}
    </div>
  );
}
const sendDriverReminderManualCallable = httpsCallable(functions, 'sendDriverReminderManual');
const sendBookingPdfToCustomerCallable = httpsCallable(functions, 'sendBookingPdfToCustomer');

const resolvePdfTypeForEmail = (booking: Booking) => resolveCustomerDocument(booking).type;

const customerPdfActionLabel = (booking: Booking) => {
  const resolved = resolveCustomerDocument(booking);
  if (resolved.type === 'payment_receipt' || resolved.type === 'payment') return 'Email receipt';
  if (resolved.type === 'payment_request' || resolved.type === 'quote_accepted_payment') return 'Email payment request';
  if (resolved.confirmed) return 'Email confirmation';
  return `Email ${resolved.title.toLowerCase()}`;
};

interface BookingsProps {
  showUpcoming?: boolean;
  onShortcutHandled?: () => void;
  bookings: Booking[];
  drivers: Driver[];
  vehicles: Vehicle[];
  onAddBooking: () => void;
  onEditBooking: (booking: Booking) => void;
  onSaveBookingDirect: (booking: any) => Promise<void>;  // NEW
  onDeleteBooking: (id: string, bookingNumber: string) => void;
  onGeneratePDF: (booking: Booking) => void;
  onDuplicateBooking: (booking: Booking) => void;
  onCreateReturnBooking: (booking: Booking) => void;
}

const Bookings: React.FC<BookingsProps> = ({
  bookings,
  drivers,
  vehicles,
  onAddBooking, showUpcoming, onShortcutHandled,
  onEditBooking,
  onSaveBookingDirect,
  onDeleteBooking,
  onGeneratePDF,
  onDuplicateBooking,
  onCreateReturnBooking
}) => {
  const [sendingDriverReminderId, setSendingDriverReminderId] = useState<string | null>(null);
  const [sendingCustomerPdfId, setSendingCustomerPdfId] = useState<string | null>(null);
  const [importingCsv, setImportingCsv] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [search, setSearch] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [selectedMonth, setSelectedMonth] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [paymentFilter, setPaymentFilter] = useState<string>('all');
  /** Organise work: app sign-in bookings vs phone/admin entries */
  const [audienceFilter, setAudienceFilter] = useState<'all' | 'customer_app' | 'other'>('all');
  const [brandFilter, setBrandFilter] = useState<'all' | 'spires_taxis' | 'spires_international'>('all');
  const [quickView, setQuickView] = useState<QuickView>('upcoming');
  const [openRouteId, setOpenRouteId] = useState<string | null>(null);
  const [compactList, setCompactList] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [bulkDriver, setBulkDriver] = useState('');
  const [bulkVehicle, setBulkVehicle] = useState('');
  const [bulkStatus, setBulkStatus] = useState<BulkJobChanges['status']>('');
  const [bulkNote, setBulkNote] = useState('');
  const [bulkSaving, setBulkSaving] = useState(false);
  const [bulkMessage, setBulkMessage] = useState('');
  const [sourceNotes, setSourceNotes] = useState<Record<string, { staffReportedSource?: string; enquiryChannel?: string }> | null>(null);
  const [savingSources, setSavingSources] = useState<Record<string, boolean>>({});
  const [sourceError, setSourceError] = useState('');

  useEffect(() => onSnapshot(collection(db, 'bookingMeasurementNotes'), (snapshot) => {
    setSourceNotes(Object.fromEntries(snapshot.docs.map((note) => [note.id, note.data()])));
  }, () => {
    setSourceNotes(null);
    setSourceError('Booking sources could not be loaded.');
  }), []);

  async function saveGoogleAdsSource(id: string, channel: 'telephone' | 'whatsapp', checked: boolean) {
    setSourceError('');
    setSavingSources((current) => ({ ...current, [id]: true }));
    try {
      await recordBookingSource({ bookingId: id, source: checked ? 'google_ads' : '', channel });
    } catch (error) {
      setSourceError(getCallableErrorMessage(error));
    } finally {
      setSavingSources((current) => ({ ...current, [id]: false }));
    }
  }

  function googleAdsToggle(booking: Booking) {
    const id = booking.id;
    if (!id) return null;
    const note = sourceNotes?.[id];
    const channel = channelForStaffGoogleAds({ ...booking, ...note });
    return (
      <label className="booking-ref">
        <input
          type="checkbox"
          aria-label={'Customer said Google Ads for ' + booking.hirerName}
          checked={note?.staffReportedSource === 'google_ads'}
          disabled={!sourceNotes || bulkSaving || savingSources[id]}
          onChange={(event) => void saveGoogleAdsSource(id, channel, event.target.checked)}
        />
        {' Customer said Google Ads'}
      </label>
    );
  }

  useEffect(() => {
    const node = listRef.current;
    if (node && typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver((entries) => {
        const width = entries[0]?.contentRect.width ?? 0;
        if (width > 0) setCompactList(width < 900);
      });
      observer.observe(node);
      return () => observer.disconnect();
    }
    if (typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia('(max-width: 899px)');
    const apply = () => setCompactList(media.matches);
    apply();
    media.addEventListener?.('change', apply);
    return () => media.removeEventListener?.('change', apply);
  }, []);

  useEffect(() => {
    const saved = sessionStorage.getItem(FILTER_KEY);
    if (!saved) return;
    try {
      const parsed = JSON.parse(saved) as { search?: string; quickView?: QuickView; statusFilter?: string; paymentFilter?: string; brandFilter?: 'all' | 'spires_taxis' | 'spires_international' };
      if (parsed.search) setSearch(parsed.search);
      if (parsed.quickView) setQuickView(parsed.quickView);
      if (parsed.statusFilter) setStatusFilter(parsed.statusFilter);
      if (parsed.paymentFilter) setPaymentFilter(parsed.paymentFilter);
      if (parsed.brandFilter) setBrandFilter(parsed.brandFilter);
    } catch {
      sessionStorage.removeItem(FILTER_KEY);
    }
    const y = Number(sessionStorage.getItem(SCROLL_KEY) || 0);
    if (y) window.setTimeout(() => window.scrollTo(0, y), 0);
  }, []);

  useEffect(() => {
    sessionStorage.setItem(FILTER_KEY, JSON.stringify({ search, quickView, statusFilter, paymentFilter, brandFilter }));
  }, [search, quickView, statusFilter, paymentFilter, brandFilter]);

  const filteredBookings = useMemo(() => {
    let filtered = [...bookings];
    const query = search.trim().toLowerCase();
    if (query) filtered = filtered.filter(b => {
      const row = b as ExtendedBooking;
      return [b.bookingNumber, b.hirerName, b.hirerPhone, row.hirerEmail, row.email, b.pickupLocation, b.destination]
        .some(value => String(value || '').toLowerCase().includes(query));
    });
    if (dateFrom || dateTo || selectedMonth) {
      const fromDate = dateFrom ? new Date(dateFrom) : null;
      if (fromDate) fromDate.setHours(0, 0, 0, 0);
      const toDate = dateTo ? new Date(dateTo) : null;
      if (toDate) toDate.setHours(23, 59, 59, 999);
      const [year, month] = selectedMonth ? selectedMonth.split('-').map(Number) : [];
      filtered = filtered.filter((booking) => {
        const times = journeyLegs(booking)
          .map((leg) => leg.pickupAt)
          .filter((value): value is Date => value instanceof Date);
        const instants = times.length ? times : [new Date(booking.pickupTime || booking.dateTime)].filter((value) => !Number.isNaN(value.getTime()));
        return instants.some((instant) => {
          if (fromDate && instant < fromDate) return false;
          if (toDate && instant > toDate) return false;
          if (selectedMonth && (instant.getFullYear() !== year || instant.getMonth() !== month - 1)) return false;
          return true;
        });
      });
    }
    if (statusFilter !== 'all') {
      filtered = filtered.filter(b => bookingMatchesStatusFilter(b, statusFilter));
    }
    if (paymentFilter !== 'all') {
      filtered = filtered.filter(b => b.paymentStatus === paymentFilter);
    }
    if (audienceFilter === 'customer_app') {
      filtered = filtered.filter(b => isCustomerBooking(b));
    } else if (audienceFilter === 'other') {
      filtered = filtered.filter(b => !isCustomerBooking(b));
    }
    if (brandFilter !== 'all') {
      filtered = filtered.filter(b => brandOf(b) === brandFilter);
    }
    const today = londonDay(new Date());
    const now = new Date();
    if (quickView === 'unanswered') {
      filtered = filtered.filter((booking) => (booking as { awaitingStaffResponse?: boolean }).awaitingStaffResponse === true);
    } else if (quickView !== 'all') {
      filtered = filtered.filter((booking) => {
        if (quickView === 'today') return legsForQuickView(booking, 'today', now).length > 0;
        if (quickView === 'tomorrow') return legsForQuickView(booking, 'tomorrow', now).length > 0;
        if (quickView === 'upcoming') return isPendingIncomingRequest(booking) || legsForQuickView(booking, 'upcoming', now).length > 0;
        if (quickView === 'past') {
          const legs = journeyLegs(booking, now);
          const days = legs.map((leg) => londonDay(leg.pickupAt)).filter(Boolean);
          return days.length > 0 && days.every((legDay) => legDay < today);
        }
        if (quickView === 'unassigned') return legsForQuickView(booking, 'unassigned', now).length > 0;
        if (quickView === 'awaiting_payment') {
          return booking.paymentStatus === 'pending' || booking.paymentStatus === 'partial' || booking.quoteAcceptanceSubstatus === 'awaiting_payment';
        }
        if (quickView === 'needs_attention') return bookingNeedsAttention(booking);
        return true;
      });
    }
    return filtered;
  }, [bookings, search, dateFrom, dateTo, selectedMonth, statusFilter, paymentFilter, audienceFilter, brandFilter, quickView]);

  const sortedBookings = useMemo(() => {
    const nearestFirst = quickView === 'upcoming' || quickView === 'today' || quickView === 'tomorrow';
    return [...filteredBookings].sort((a, b) => {
      if (quickView === 'unanswered') {
        const soon = (booking: Booking) => {
          const time = new Date(booking.pickupTime || booking.dateTime || 0).getTime();
          return Number.isFinite(time) && time > 0 ? time : Number.MAX_SAFE_INTEGER;
        };
        const age = (booking: Booking) => {
          const created = (booking as { createdAt?: Date }).createdAt;
          return created instanceof Date ? created.getTime() : 0;
        };
        return soon(a) - soon(b) || age(a) - age(b);
      }
      if (quickView === 'all' || quickView === 'upcoming') {
        const aPending = isPendingIncomingRequest(a);
        const bPending = isPendingIncomingRequest(b);
        if (aPending !== bPending) return aPending ? -1 : 1;
      }
      const aTime = new Date(a.pickupTime || a.dateTime || 0).getTime();
      const bTime = new Date(b.pickupTime || b.dateTime || 0).getTime();
      return nearestFirst ? aTime - bTime : bTime - aTime;
    });
  }, [filteredBookings, quickView]);

  const shownRows = useMemo(() => {
    const now = new Date();
    const expand = quickView === 'today' || quickView === 'tomorrow' || quickView === 'upcoming' || quickView === 'unassigned';
    const rows: { booking: Booking; leg: JourneyLeg | null }[] = [];
    for (const booking of sortedBookings) {
      if (!expand) {
        rows.push({ booking, leg: null });
        continue;
      }
      const matches = legsForQuickView(booking, quickView, now);
      if (matches.length === 0 && quickView === 'upcoming' && isPendingIncomingRequest(booking)) {
        rows.push({ booking, leg: journeyLegs(booking, now)[0] || null });
        continue;
      }
      matches.forEach((leg) => rows.push({ booking, leg }));
    }
    if (quickView === 'upcoming' || quickView === 'today' || quickView === 'tomorrow') {
      rows.sort((a, b) => {
        if (quickView === 'upcoming') {
          const aPending = isPendingIncomingRequest(a.booking);
          const bPending = isPendingIncomingRequest(b.booking);
          if (aPending !== bPending) return aPending ? -1 : 1;
        }
        const aTime = a.leg?.pickupAt?.getTime() || new Date(a.booking.pickupTime || a.booking.dateTime || 0).getTime();
        const bTime = b.leg?.pickupAt?.getTime() || new Date(b.booking.pickupTime || b.booking.dateTime || 0).getTime();
        return aTime - bTime;
      });
    }
    return rows;
  }, [sortedBookings, quickView]);

  const accountingSummary = useMemo(
    () => buildAccountingSummary(filteredBookings, drivers.flatMap((driver) => driver.id ? [{ id: driver.id, name: driver.name }] : [])),
    [filteredBookings, drivers]
  );

  const exportToCSV = () => {
    const headers = ['Booking Number', 'Booking Created Date', 'Booking Created Time', 'Pickup Date', 'Pickup Time', 'Customer Name', 'Phone', 'Booking Method', 'Pickup Location', 'Destination', 'Fare', 'Fuel Expense', 'Parking Expense', 'Payment Method', 'Payment Status', 'Driver', 'Vehicle', 'Status', 'Notes'];
    const rows = filteredBookings.map(booking => {
      const driver = drivers.find(d => d.id === booking.driverId);
      const vehicle = vehicles.find(v => v.id === booking.vehicleId);
      const fuelExpense = booking.expenses?.find(e => e.type === 'fuel')?.amount || '';
      const parkingExpense = booking.expenses?.find(e => e.type === 'parking')?.amount || '';
      const bookingCreatedDate = londonExportDate(booking.createdAt);
      const bookingCreatedTime = londonExportTime(booking.createdAt);
      const pickupDate = londonExportDate(booking.pickupTime);
      const pickupTime = londonExportTime(booking.pickupTime);
      return [booking.bookingNumber, bookingCreatedDate, bookingCreatedTime, pickupDate, pickupTime, booking.hirerName, booking.hirerPhone, booking.bookingMethod, `"${booking.pickupLocation.replace(/"/g, '""')}"`, `"${booking.destination.replace(/"/g, '""')}"`, booking.actualFare || '', fuelExpense, parkingExpense, booking.paymentMethod || '', booking.paymentStatus || '', driver?.name || '', vehicle?.registration || '', booking.status, `"${(booking.notes || '').replace(/"/g, '""')}"`].join(',');
    });
    const csv = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    const filename = selectedMonth ? `bookings-${selectedMonth}.csv` : `bookings-${new Date().toISOString().split('T')[0]}.csv`;
    link.setAttribute('href', url);
    link.setAttribute('download', filename);
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const exportAnalysis = () => {
    const csv = buildAnalysisCsv(filteredBookings as AnalysisBooking[]);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    link.setAttribute('href', url);
    link.setAttribute('download', `booking-analysis-${new Date().toISOString().split('T')[0]}.csv`);
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleImportCSV = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file || importingCsv) return;
    if (!window.confirm('Import this CSV? Existing booking references will be updated. This cannot be undone from this screen.')) {
      event.target.value = '';
      return;
    }
    setImportingCsv(true);
    try {
    const text = await file.text();
    const lines = text.split('\n');
    const dataLines = lines.slice(1).filter(line => line.trim());
    let importCount = 0;
    let updateCount = 0;
    const errors: string[] = [];
    for (let i = 0; i < dataLines.length; i++) {
      const line = dataLines[i];
      try {
        const values: string[] = [];
        let current = '';
        let inQuotes = false;
        for (let j = 0; j < line.length; j++) {
          const char = line[j];
          if (char === '"') {
            if (inQuotes && line[j + 1] === '"') {
              current += '"';
              j++;
            } else {
              inQuotes = !inQuotes;
            }
          } else if (char === ',' && !inQuotes) {
            values.push(current.trim());
            current = '';
          } else {
            current += char;
          }
        }
        values.push(current.trim());
        while (values.length < 19) values.push('');
        const [bookingNumber, bookingCreatedDate, bookingCreatedTime, pickupDate, pickupTime, hirerName, hirerPhone, bookingMethod, pickupLocation, destination, fareAmount, fuelExpense, parkingExpense, paymentMethod, paymentStatus, driverName, vehicleReg, status, notes] = values;
        if (!bookingNumber || !hirerName) continue;
        let bookingDateTime: Date;
        try {
          if (bookingCreatedDate && bookingCreatedDate.trim() && bookingCreatedDate.includes('/')) {
            const [day, month, year] = bookingCreatedDate.split('/');
            const time = bookingCreatedTime || '00:00';
            bookingDateTime = new Date(`${year}-${month}-${day}T${time}:00`);
          } else {
            bookingDateTime = new Date();
          }
          if (isNaN(bookingDateTime.getTime())) bookingDateTime = new Date();
        } catch (e) {
          bookingDateTime = new Date();
        }
        let parsedPickupDate: Date;
        try {
          if (!pickupDate || !pickupDate.includes('/')) {
            errors.push(`Row ${i + 2}: Missing pickup date`);
            continue;
          }
          const [day, month, year] = pickupDate.split('/');
          const time = pickupTime || '00:00';
          parsedPickupDate = new Date(`${year}-${month}-${day}T${time}:00`);
          if (isNaN(parsedPickupDate.getTime())) {
            errors.push(`Row ${i + 2}: Invalid pickup date`);
            continue;
          }
        } catch (e) {
          errors.push(`Row ${i + 2}: Could not parse pickup date`);
          continue;
        }
        const expenses = [];
        if (fuelExpense && !isNaN(parseFloat(fuelExpense)) && parseFloat(fuelExpense) > 0) {
          expenses.push({ id: Date.now() + Math.random(), type: 'fuel' as const, amount: parseFloat(fuelExpense), description: 'Fuel' });
        }
        if (parkingExpense && !isNaN(parseFloat(parkingExpense)) && parseFloat(parkingExpense) > 0) {
          expenses.push({ id: Date.now() + Math.random() + 1, type: 'parking' as const, amount: parseFloat(parkingExpense), description: 'Parking' });
        }
        const driver = drivers.find(d => d.name === driverName);
        const vehicle = vehicles.find(v => v.registration === vehicleReg);
        if (!bookingNumber || !hirerName) {
          errors.push(`Row ${i + 2}: Booking reference and customer name are required.`);
          continue;
        }
        const existingBooking = bookings.find(b => b.bookingNumber === bookingNumber);
        const bookingData = {
          ...(existingBooking || {}),
          bookingNumber, hirerName, hirerPhone: hirerPhone || '', hirerAddress: existingBooking?.hirerAddress || '',
          bookingMethod: (bookingMethod || 'telephone') as any, pickupTime: parsedPickupDate.toISOString(),
          dateTime: bookingDateTime.toISOString(), pickupLocation: pickupLocation || '', destination: destination || '',
          driverId: driver?.id || '', vehicleId: vehicle?.id || '', status: (status || 'pending') as any,
          paymentStatus: (paymentStatus || 'pending') as any, paymentMethod: (paymentMethod || 'cash') as any,
          actualFare: fareAmount && !isNaN(parseFloat(fareAmount)) ? parseFloat(fareAmount) : undefined,
          notes: notes || '', expenses: expenses.length > 0 ? expenses : (existingBooking?.expenses || [])
        };
await onSaveBookingDirect(bookingData);        if (existingBooking) {
          updateCount++;
        } else {
          importCount++;
        }
      } catch (error) {
        errors.push(`Row ${i + 2}: ${error instanceof Error ? error.message : 'Unknown error'}`);
      }
    }
    if (errors.length > 0) {
      const errorMsg = errors.slice(0, 10).join('\n') + (errors.length > 10 ? `\n... and ${errors.length - 10} more errors` : '');
      alert(`Import complete!\n\nNew: ${importCount}\nUpdated: ${updateCount}\nErrors: ${errors.length}\n\nFirst errors:\n${errorMsg}`);
    } else {
      alert(`Import successful!\nNew bookings: ${importCount}\nUpdated: ${updateCount}`);
    }
    event.target.value = '';
    } finally {
      setImportingCsv(false);
    }
  };

  const clearFilters = () => {
    setSearch('');
    setDateFrom('');
    setDateTo('');
    setSelectedMonth('');
    setStatusFilter('all');
    setPaymentFilter('all');
    setAudienceFilter('all');
    setBrandFilter('all');
    setQuickView('upcoming');
  };
  useEffect(() => {
    if (showUpcoming) {
      clearFilters();
      onShortcutHandled?.();
    }
  }, [showUpcoming, onShortcutHandled]);
  const setQuickMonth = (monthsAgo: number) => {
    const date = new Date();
    date.setMonth(date.getMonth() - monthsAgo);
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    setSelectedMonth(`${year}-${month}`);
    setDateFrom(''); setDateTo('');
  };

  const MAX_EMAIL_PDF_BYTES = 4 * 1024 * 1024;

  const handleSendCustomerPdf = async (booking: Booking) => {
    if (!booking.id) return;
    const ext = booking as ExtendedBooking;
    const suggested =
      [ext.hirerEmail, ext.email].map((e) => (typeof e === 'string' ? e.trim() : '')).find(Boolean) || '';
    const toInput = window.prompt(
      'Send the styled PDF (same layout as Print / Download) to this address:',
      suggested
    );
    if (!toInput?.trim()) return;

    const driver = drivers.find((d) => d.id === booking.driverId);
    const vehicle = vehicles.find((v) => v.id === booking.vehicleId);
    const pdfType = resolvePdfTypeForEmail(booking);

    setSendingCustomerPdfId(booking.id);
    try {
      const blob = await generateBookingConfirmationPdfBlob(booking, driver, vehicle, pdfType);
      if (blob.size > MAX_EMAIL_PDF_BYTES) {
        window.alert(
          `This PDF is too large to email from the browser (${Math.round(blob.size / 1024)} KB). Use Download instead.`
        );
        return;
      }
      const pdfBase64 = await blobToRawBase64(blob);
      const result = await sendBookingPdfToCustomerCallable({
        pdfBase64,
        toEmail: toInput.trim(),
        pdfType,
        bookingNumber: booking.bookingNumber,
        hirerName: booking.hirerName,
        bookingId: booking.id,
      });
      const data = result.data as { success?: boolean; to?: string };
      if (data?.success) {
        window.alert(`PDF emailed to ${data.to || toInput.trim()}`);
      }
    } catch (e: unknown) {
      window.alert(getCallableErrorMessage(e));
    } finally {
      setSendingCustomerPdfId(null);
    }
  };

  const handleSendDriverReminder = async (booking: Booking, leg?: JourneyLeg | null) => {
    const driverId = leg ? leg.driverId : booking.driverId;
    if (!driverId) {
      window.alert(leg?.leg === 'return' ? 'Driver not confirmed' : 'No driver assigned');
      return;
    }
    const driver = drivers.find(d => d.id === driverId);
    if (!driver?.email?.trim()) {
      window.alert('Driver has no email');
      return;
    }
    if (!booking.id) return;
    setSendingDriverReminderId(booking.id);
    try {
      const result = await sendDriverReminderManualCallable({ bookingId: booking.id, leg: leg?.leg || 'outbound' });
      const data = result.data as { success?: boolean };
      if (data?.success) {
        window.alert('Reminder sent successfully');
      }
    } catch (e: unknown) {
      const msg = e && typeof e === 'object' && 'message' in e && typeof (e as { message: string }).message === 'string'
        ? (e as { message: string }).message
        : 'Failed to send reminder';
      window.alert(msg);
    } finally {
      setSendingDriverReminderId(null);
    }
  };

  const openBooking = (booking: Booking) => {
    sessionStorage.setItem(SCROLL_KEY, String(window.scrollY));
    onEditBooking(booking);
  };

  const visibleKeys = shownRows
    .map(({ booking, leg }) => (booking.id ? jobSelectionKey(booking.id, resolveJobCardLeg(leg)) : ''))
    .filter(Boolean);
  const selectedRows = selectedRowsFromKeys(selectedKeys, shownRows);
  const selectedBookings = Array.from(new Map(selectedRows.map((row) => [row.booking.id, row.booking])).values());
  const allVisibleSelected = visibleKeys.length > 0 && visibleKeys.every((key) => selectedKeys.includes(key));
  const activeDrivers = drivers.filter((driver) => driver.active);
  const availableVehicles = vehicles.filter((vehicle) => vehicle.available);

  const toggleSelected = (key: string) => {
    setSelectedKeys((current) => current.includes(key) ? current.filter((item) => item !== key) : [...current, key]);
  };

  const toggleAllVisible = () => {
    setSelectedKeys((current) => allVisibleSelected
      ? current.filter((key) => !visibleKeys.includes(key))
      : Array.from(new Set([...current, ...visibleKeys])));
  };

  async function applyBulkGoogleAdsSource(checked: boolean) {
    if (!sourceNotes || bulkSaving) return;
    setBulkSaving(true);
    setBulkMessage('');
    let saved = 0;
    let skipped = 0;
    let failed = 0;
    let alreadySet = 0;
    try {
      for (const booking of selectedBookings) {
        const id = booking.id;
        const note = id ? sourceNotes[id] : undefined;
        const channel = channelForStaffGoogleAds({ ...booking, ...note });
        if (!id || savingSources[id]) {
          skipped += 1;
          continue;
        }
        if ((note?.staffReportedSource === 'google_ads') === checked) {
          skipped += 1;
          alreadySet += 1;
          continue;
        }
        try {
          await recordBookingSource({ bookingId: id, source: checked ? 'google_ads' : '', channel });
          saved += 1;
        } catch {
          failed += 1;
        }
      }
      const detail = [
        saved + ' updated',
        skipped + ' skipped',
        failed + ' failed',
      ].join(', ');
      const why = alreadySet
        ? alreadySet + (checked ? ' already marked' : ' already unmarked')
        : '';
      setBulkMessage(why ? detail + '. ' + why + '.' : detail + '.');
    } finally {
      setBulkSaving(false);
    }
  }

  const applyBulkEdit = async () => {
    if (bulkSaving || selectedBookings.length === 0) return;
    const changes: BulkJobChanges = { driver: bulkDriver, vehicle: bulkVehicle, status: bulkStatus, note: bulkNote };
    const updates: { id: string; revision?: number; patch: Extract<ReturnType<typeof planBulkJobUpdate>, { ok: true }>['patch'] }[] = [];
    const skipped: string[] = [];
    selectedBookings.forEach((booking) => {
      const plan = planBulkJobUpdate(booking, changes, new Date().toISOString());
      if (!plan.ok) {
        skipped.push(`${booking.bookingNumber}: ${plan.reason}`);
        return;
      }
      if (booking.id) updates.push({ id: booking.id, revision: Number((booking as { revision?: number }).revision || 0), patch: plan.patch });
    });
    setBulkSaving(true);
    try {
      if (updates.length > 0) await applyBulkJobUpdates(db, updates);
      const updatedIds = new Set(updates.map((item) => item.id));
      setSelectedKeys((current) => current.filter((key) => {
        const bookingId = key.split('|')[0];
        return !updatedIds.has(bookingId);
      }));
      if (updates.length > 0) {
        setBulkDriver('');
        setBulkVehicle('');
        setBulkStatus('');
        setBulkNote('');
      }
      const updatedText = updates.length === 1 ? 'Updated 1 job.' : `Updated ${updates.length} jobs.`;
      const skippedText = skipped.length === 0
        ? ''
        : ` ${skipped.length === 1 ? '1 job was left unchanged.' : `${skipped.length} jobs were left unchanged.`} ${skipped.join(' ')}`;
      setBulkMessage(`${updates.length > 0 ? updatedText : 'No jobs were updated.'}${skippedText}`);
    } catch {
      setBulkMessage('Could not save the selected jobs. Check the connection and try again.');
    } finally {
      setBulkSaving(false);
    }
  };

  const quickViews: { id: QuickView; label: string }[] = [
    { id: 'upcoming', label: 'Upcoming' },
    { id: 'today', label: 'Today' },
    { id: 'tomorrow', label: 'Tomorrow' },
    { id: 'past', label: 'Past' },
    { id: 'unassigned', label: 'Unassigned' },
    { id: 'awaiting_payment', label: 'Awaiting payment' },
    { id: 'needs_attention', label: 'Needs attention' },
    { id: 'unanswered', label: 'Unanswered' },
    { id: 'all', label: 'All bookings' },
  ];

  const unansweredCount = bookings.filter((booking) => (booking as { awaitingStaffResponse?: boolean }).awaitingStaffResponse === true).length;

  return (
    <div>
      <details className="office-figures"><summary>Completed journey figures</summary><JourneyStatsCard /></details>
      {unansweredCount > 0 ? <p className="text-sm">{unansweredCount} outstanding {unansweredCount === 1 ? 'enquiry is' : 'enquiries are'} awaiting a first response.</p> : null}
      {bookings.filter(b => isPendingIncomingRequest(b)).length > 0 && (
        <div className="alert alert-warning">
          <AlertCircle className="h-5 w-5" />
          <div>
            <h3 style={{ margin: 0, marginBottom: '0.25rem', fontSize: '0.875rem', fontWeight: 600 }}>
              {bookings.filter(b => isPendingIncomingRequest(b)).length} {bookings.filter(b => isPendingIncomingRequest(b)).length === 1 ? 'request' : 'requests'} pending review
            </h3>
            <p style={{ margin: 0, fontSize: '0.875rem' }}>
              Customer bookings are highlighted in orange. Please review and confirm with pricing.
            </p>
          </div>
        </div>
      )}
      <div className="card">
        <div className="card-header">
          <h2 className="card-title">Bookings</h2>
          <div className="office-booking-tools">
            <button onClick={exportToCSV} className="btn btn-success btn-sm">
              <Download className="h-4 w-4" />
              Export CSV
            </button>
            <button onClick={exportAnalysis} className="btn btn-secondary btn-sm" type="button">
              Analysis export
            </button>
            <label className="btn btn-secondary btn-sm" style={{ cursor: importingCsv ? 'wait' : 'pointer' }}>
              <Plus className="h-4 w-4" />
              {importingCsv ? 'Importing…' : 'Import CSV'}
              <input type="file" accept=".csv" onChange={handleImportCSV} className="office-file" disabled={importingCsv} />
            </label>
            <button aria-expanded={showFilters} onClick={() => setShowFilters(!showFilters)} className="btn btn-secondary btn-sm">
              <Filter className="h-4 w-4" />
              Filters
            </button>
            <button 
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onAddBooking();
              }} 
              className="btn btn-primary btn-sm local-new-booking"
            >
              <Plus className="h-4 w-4" />
              New Booking
            </button>
          </div>
        </div>
        <div className="office-booking-search">
          <div className="booking-view-row" role="toolbar" aria-label="Booking views">
            {quickViews.map((view) => (
              <button key={view.id} type="button" className={`booking-view-chip${quickView === view.id ? ' is-active' : ''}`} aria-pressed={quickView === view.id} onClick={() => setQuickView(view.id)}>{view.label}</button>
            ))}
          </div>
          <input aria-label="Search bookings" className="form-input" placeholder="Search customer, booking reference, phone or journey" value={search} onChange={e => setSearch(e.target.value)} />
          <p className="text-sm text-gray-500" style={{ margin: '0.5rem 0 0' }}>{filteredBookings.length} {filteredBookings.length === 1 ? 'booking' : 'bookings'} shown. Upcoming journeys are nearest first. Past journeys are most recent first.</p>
        </div>
        {showFilters && (
        <div className="bg-white p-4 rounded-lg shadow border border-gray-200">
          <div className="flex justify-between items-center mb-4">
            <h3 className="font-semibold text-gray-900">Filter Bookings</h3>
            <button onClick={clearFilters} className="text-sm text-blue-600 hover:text-blue-800 flex items-center"><X className="h-4 w-4 mr-1" />Clear All</button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="col-span-full"><label className="block text-sm font-medium text-gray-700 mb-2">Quick Select</label><div className="flex gap-2 flex-wrap"><button onClick={() => setQuickMonth(0)} className="px-3 py-1 bg-blue-100 text-blue-700 rounded hover:bg-blue-200 text-sm">This Month</button><button onClick={() => setQuickMonth(1)} className="px-3 py-1 bg-blue-100 text-blue-700 rounded hover:bg-blue-200 text-sm">Last Month</button><button onClick={() => setQuickMonth(2)} className="px-3 py-1 bg-blue-100 text-blue-700 rounded hover:bg-blue-200 text-sm">2 Months Ago</button></div></div>
            <div><label className="block text-sm font-medium text-gray-700 mb-1">Select Month</label><input type="month" value={selectedMonth} onChange={(e) => { setSelectedMonth(e.target.value); setDateFrom(''); setDateTo(''); }} className="w-full px-3 py-2 border border-gray-300 rounded-md" /></div>
            <div><label className="block text-sm font-medium text-gray-700 mb-1">Date From</label><input type="date" value={dateFrom} onChange={(e) => { setDateFrom(e.target.value); setSelectedMonth(''); }} className="w-full px-3 py-2 border border-gray-300 rounded-md" /></div>
            <div><label className="block text-sm font-medium text-gray-700 mb-1">Date To</label><input type="date" value={dateTo} onChange={(e) => { setDateTo(e.target.value); setSelectedMonth(''); }} className="w-full px-3 py-2 border border-gray-300 rounded-md" /></div>
            <div><label className="block text-sm font-medium text-gray-700 mb-1">Status</label><select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-md"><option value="all">All Status</option><option value="pending">Pending</option><option value="awaiting_customer_confirmation">Awaiting customer acceptance</option><option value="customer_accepted">Customer accepted</option><option value="awaiting_deposit">Awaiting deposit</option><option value="quote_rejected">Quote declined</option><option value="confirmed">Confirmed</option><option value="allocated">Allocated</option><option value="completed">Completed</option><option value="cancelled">Cancelled</option><option value="disputed">Disputed</option><option value="no_show">No show</option><option value="needs_review">Needs review</option></select></div>
            <div><label className="block text-sm font-medium text-gray-700 mb-1">Payment Status</label><select value={paymentFilter} onChange={(e) => setPaymentFilter(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-md"><option value="all">All Payments</option><option value="paid">Paid</option><option value="pending">Pending</option><option value="partial">Partial</option></select></div>
            <div className="col-span-full md:col-span-1">
              <label className="block text-sm font-medium text-gray-700 mb-1">Booking source</label>
              <select
                value={audienceFilter}
                onChange={(e) => setAudienceFilter(e.target.value as 'all' | 'customer_app' | 'other')}
                className="w-full px-3 py-2 border border-gray-300 rounded-md"
              >
                <option value="all">All sources</option>
                <option value="customer_app">App / signed-in customers</option>
                <option value="other">Phone, walk-in, admin</option>
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Brand</label>
              <select value={brandFilter} onChange={(e) => setBrandFilter(e.target.value as 'all' | 'spires_taxis' | 'spires_international')} className="w-full px-3 py-2 border border-gray-300 rounded-md">
                <option value="all">All brands</option>
                <option value="spires_taxis">Spires Taxis</option>
                <option value="spires_international">Spires International</option>
              </select>
            </div>
          </div>
        </div>
        )}
        <details className="bg-gradient-to-r from-green-50 to-blue-50 p-6 rounded-lg border border-green-200" style={{ marginTop: '1.5rem' }}>
        <summary className="flex items-center cursor-pointer" style={{gap:"0.75rem",flexWrap:"wrap"}}><PoundSterling className="h-6 w-6 text-green-600 mr-2" /><h3 className="text-lg font-semibold text-gray-900">Accounting summary</h3><span className="ml-auto text-sm text-gray-600">{filteredBookings.length} booking{filteredBookings.length !== 1 ? 's' : ''}{selectedMonth && ` in ${new Date(selectedMonth).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}`}</span></summary>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-4">
          <div className="bg-white p-4 rounded-lg shadow-sm"><p className="text-sm text-gray-600">Quoted fares on completed jobs</p><p className="text-2xl font-bold text-green-600">{gbp(accountingSummary.totalRevenue)}</p>{accountingSummary.faresMissing > 0 && accountingSummary.totalRevenue !== null ? <p className="text-xs text-gray-500 mt-1">{missingCount(accountingSummary.faresMissing, "no quoted fare")}</p> : null}</div>
          <div className="bg-white p-4 rounded-lg shadow-sm"><p className="text-sm text-gray-600">Recorded expenses</p><p className="text-2xl font-bold text-red-600">{gbp(accountingSummary.totalExpenses)}</p>{accountingSummary.expensesMissing > 0 && accountingSummary.totalExpenses !== null ? <p className="text-xs text-gray-500 mt-1">{missingCount(accountingSummary.expensesMissing, "no recorded expenses")}</p> : null}</div>
          <div className="bg-white p-4 rounded-lg shadow-sm"><p className="text-sm text-gray-600">Money received</p><p className="text-2xl font-bold text-blue-600">{gbp(accountingSummary.paidAmount)}</p>{accountingSummary.unrecordedCount > 0 && accountingSummary.paidAmount !== null ? <p className="text-xs text-gray-500 mt-1">{missingCount(accountingSummary.unrecordedCount, "no recorded payment")}</p> : null}</div>
          <div className="bg-white p-4 rounded-lg shadow-sm"><p className="text-sm text-gray-600">Completed Jobs</p><p className="text-2xl font-bold text-gray-900">{accountingSummary.totalBookings}</p></div>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-white p-4 rounded-lg shadow-sm"><p className="text-sm font-medium text-gray-700 mb-2">Payment Status</p><div className="space-y-2"><div className="flex justify-between"><span className="text-sm text-gray-600">Recorded payment ({accountingSummary.recordedCount})</span><span className="text-sm font-semibold text-green-600">{gbp(accountingSummary.paidAmount)}</span></div><div className="flex justify-between"><span className="text-sm text-gray-600">Payment not recorded ({accountingSummary.unrecordedCount})</span><span className="text-sm font-semibold text-red-600">Unknown</span></div></div></div>
          <div className="bg-white p-4 rounded-lg shadow-sm"><p className="text-sm font-medium text-gray-700 mb-2">Quoted fare by driver</p><div className="space-y-2 max-h-24 overflow-y-auto">{accountingSummary.driverRevenue.length > 0 ? accountingSummary.driverRevenue.map((dr, idx) => (<div key={idx} className="flex justify-between"><span className="text-sm text-gray-600">{dr.driver} ({dr.bookings})</span><span className="text-sm font-semibold text-blue-600">{gbp(dr.revenue)}</span></div>)) : (<p className="text-sm text-gray-500">No completed bookings</p>)}{accountingSummary.driverRevenue.some((dr) => dr.knownFares < dr.bookings) ? <p className="text-xs text-gray-500 mt-2">Jobs with no quoted fare are left out of the driver amounts.</p> : null}</div></div>
        </div>
      </details>
      {sourceError ? <p role="alert">{sourceError}</p> : null}
      <div className="card booking-list-card" style={{ marginTop: '1.5rem' }} ref={listRef}>
        {selectedKeys.length > 0 && (
          <>
            <JobsSelectionBar
              selectedRows={selectedRows}
              selectedKeys={selectedKeys}
              onSelectedKeysChange={setSelectedKeys}
              onMessage={setBulkMessage}
            />
            <section className="bulk-edit" aria-label="Edit selected jobs">
              <p className="bulk-edit-count">Also update driver, vehicle or notes</p>
              <div className="bulk-edit-grid">
                <label>
                  Driver
                  <select className="form-input" value={bulkDriver} onChange={(event) => setBulkDriver(event.target.value)} disabled={bulkSaving}>
                    <option value="">Leave unchanged</option>
                    <option value="clear">Remove driver</option>
                    {activeDrivers.map((driver) => <option key={driver.id} value={driver.id}>{driver.name}</option>)}
                  </select>
                </label>
                <label>
                  Vehicle
                  <select className="form-input" value={bulkVehicle} onChange={(event) => setBulkVehicle(event.target.value)} disabled={bulkSaving}>
                    <option value="">Leave unchanged</option>
                    <option value="clear">Remove vehicle</option>
                    {availableVehicles.map((vehicle) => <option key={vehicle.id} value={vehicle.id}>{vehicle.registration}</option>)}
                  </select>
                </label>
                <label>
                  Job status
                  <select className="form-input" value={bulkStatus} onChange={(event) => setBulkStatus(event.target.value as BulkJobChanges['status'])} disabled={bulkSaving}>
                    <option value="">Leave unchanged</option>
                    <option value="pending">Pending</option>
                    <option value="awaiting_customer_confirmation">Awaiting customer acceptance</option>
                    <option value="awaiting_deposit">Awaiting deposit</option>
                    <option value="quote_rejected">Quote declined</option>
                    <option value="disputed">Disputed</option>
                    <option value="confirmed">Confirmed</option>
                    <option value="allocated">Allocated</option>
                    <option value="completed">Completed</option>
                    <option value="cancelled">Cancelled</option>
                  </select>
                </label>
                <label>
                  Add a note
                  <textarea className="form-input" rows={2} value={bulkNote} onChange={(event) => setBulkNote(event.target.value)} disabled={bulkSaving} />
                </label>
              </div>
              <p className="bulk-edit-note">Payment is recorded from the action bar or payment badge, not by changing a payment flag alone.</p>
              {bulkMessage ? <p className="bulk-edit-result" role="status">{bulkMessage}</p> : null}
              <div className="bulk-edit-actions">
                <button type="button" className="btn btn-primary" onClick={() => void applyBulkEdit()} disabled={bulkSaving || (!bulkDriver && !bulkVehicle && !bulkStatus && !bulkNote.trim())}>
                  {bulkSaving ? 'Saving…' : `Apply to ${selectedBookings.length} ${selectedBookings.length === 1 ? 'job' : 'jobs'}`}
                </button>
                <button type="button" className="btn btn-secondary" onClick={() => void applyBulkGoogleAdsSource(true)} disabled={bulkSaving || !sourceNotes}>
                  Mark as Google Ads
                </button>
                <button type="button" className="btn btn-secondary" onClick={() => void applyBulkGoogleAdsSource(false)} disabled={bulkSaving || !sourceNotes}>
                  Remove Google Ads tag
                </button>
              </div>
            </section>
          </>
        )}
        {filteredBookings.length === 0 ? (
          <div className="text-center" style={{ padding: '3rem 1rem' }}>
            <Calendar className="h-12 w-12" style={{ margin: '0 auto 1rem', color: '#9ca3af' }} />
            <h3 style={{ fontSize: '1.125rem', fontWeight: 500, marginBottom: '0.5rem', color: '#0b1c3d' }}>
              {bookings.length === 0 ? 'No bookings yet' : 'No bookings match your filters'}
            </h3>
            {bookings.length === 0 ? (
              <button onClick={onAddBooking} className="btn btn-primary">
                Create Your First Booking
              </button>
            ) : (
              <button onClick={clearFilters} className="btn btn-secondary">
                Clear Filters
              </button>
            )}
          </div>
) : (
          <>
            {!compactList ? (
            <div className="booking-table-wrap">
              <table className="booking-table">
                <caption className="sr-only">Bookings</caption>
                <thead>
                  <tr>
                    <th>
                      <input className="booking-select" type="checkbox" aria-label="Select all shown jobs" checked={allVisibleSelected} onChange={toggleAllVisible} />
                    </th>
                    <th>Pickup</th>
                    <th>Customer</th>
                    <th>Route</th>
                    <th>Vehicle</th>
                    <th>Fare</th>
                    <th>Status / Payment</th>
                    <th>Driver</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {shownRows.map(({ booking, leg }, rowIndex) => {
                    const vehicle = vehicles.find(v => v.id === (leg?.vehicleId || booking.vehicleId));
                    const ext = booking as ExtendedBooking;
                    const receivedPence = Number(booking.amountReceivedPence || 0);
                    const balancePence = bookingMoney(booking).outstandingPence;
                    const workflow = effectiveWorkflowStatus(booking);
                    const shownStatus = leg?.needsReview ? 'needs_review' : (leg?.status || workflow);
                    const driverId = leg ? leg.driverId : (booking.driverId || '');
                    const driver = drivers.find(d => d.id === driverId);
                    const when = leg?.pickupAt || booking.pickupTime || booking.dateTime;
                    const timeRecorded = leg ? leg.timeRecorded !== false : Boolean(booking.pickupTime || booking.dateTime);
                    const routeFrom = leg?.pickupLocation || booking.pickupLocation;
                    const routeTo = leg?.destination || booking.destination;
                    const rowKey = `${booking.id || booking.bookingNumber}-${leg?.leg || 'booking'}`;
                    const nextAction = (() => {
                      if (shownStatus !== 'cancelled' && shownStatus !== 'completed' && !driverId) return 'Assign driver';
                      const action = bookingNextAction(booking, leg?.leg === 'return' ? 'return' : 'outbound');
                      return action.label === 'Done' || action.code === 'none' ? 'Open booking' : action.label;
                    })();
                    const routeOpen = openRouteId === rowKey;
                    const returnJourney = isReturnBooking(booking);
                    const unassigned = !driverId && shownStatus !== 'cancelled' && shownStatus !== 'completed';
                    const badgeLabel = shownStatus === 'needs_review' ? 'Needs review' : workflowStatusLabel(shownStatus);
                    const badgeClass = shownStatus === 'needs_review' ? 'badge-awaiting' : workflowBadgeClass(shownStatus);
                    const driverLabel = driver?.name || (leg?.leg === 'return' ? 'Driver not confirmed' : 'Unassigned');
                    const fareAlreadyShown = shownRows.slice(0, rowIndex).some((row) => (row.booking.id || row.booking.bookingNumber) === (booking.id || booking.bookingNumber));
                    const payView = paymentDisplay(booking as unknown as Record<string, unknown>);
                    const fareText = fareAlreadyShown ? 'Included in the booking total' : (payView.fareRecorded ? bookingTotalLabel(payView.farePence / 100) : payView.fareLabel);
                    const stopsNeedFare = extraStopsNeedAgreement(hasExtraStops(normaliseStops(ext.stops, booking.pickupLocation, booking.destination)) || hasExtraStops(normaliseStops(ext.returnStops, ext.returnPickupLocation, ext.returnDestination)), (ext as { extraStopsIncludedInFare?: boolean }).extraStopsIncludedInFare === true);
                    const unreconciled = legacyPaidWithoutAmount(booking.paymentStatus, booking.amountReceivedPence);
                    const selectionKey = booking.id ? jobSelectionKey(booking.id, resolveJobCardLeg(leg)) : '';
                    const cardLeg = resolveJobCardLeg(leg);
                    return (
                      <tr key={rowKey} className={unassigned ? 'is-unassigned' : undefined}>
                        <td>
                          <input className="booking-select" type="checkbox" aria-label={`Select ${booking.bookingNumber}${leg?.leg === 'return' ? ' return' : ''}`} checked={Boolean(selectionKey && selectedKeys.includes(selectionKey))} onChange={() => selectionKey && toggleSelected(selectionKey)} />
                        </td>
                        <td>{londonWhen(when, timeRecorded)}</td>
                        <td>
                          <button type="button" className="booking-customer booking-customer-link" onClick={() => openBooking(booking)} aria-label={`Open booking for ${booking.hirerName}`}>{booking.hirerName}</button>
                          <div className="booking-ref">{booking.bookingNumber}{leg?.leg === 'return' ? ' · Return' : ''}</div>
                          {googleAdsToggle(booking)}
                          {leg?.leg === 'return' ? null : <EnquiryQueueActions booking={booking} />}
                          {brandOf(booking) === 'spires_international' ? <div className="booking-ref">Spires International</div> : null}
                        </td>
                        <td className="booking-route-cell">
                          <div className={`booking-route${routeOpen ? ' is-open' : ''}`}>{leg?.leg === 'return' ? 'Return: ' : leg?.leg === 'outbound' ? 'Outbound: ' : ''}{routeFrom} → {routeTo}</div>
                          <button type="button" className="booking-route-toggle" aria-expanded={routeOpen} onClick={() => setOpenRouteId(routeOpen ? null : rowKey)}>
                            {routeOpen ? 'Hide full address' : 'Full address'}
                          </button>
                          {leg?.leg !== 'return' && extraStopsNeedAgreement(hasExtraStops(normaliseStops(ext.stops, booking.pickupLocation, booking.destination)), (ext as { extraStopsIncludedInFare?: boolean }).extraStopsIncludedInFare === true) ? <p className="booking-legs">{describeStops(normaliseStops(ext.stops, booking.pickupLocation, booking.destination))}. Extra stops. Agree the fare.</p> : null}
                          {leg?.leg === 'return' ? (
                            <div className="booking-legs">
                              {leg.needsReview ? <p>Needs review. The return was not marked completed.</p> : null}
                              <p>Included in the booking total.</p>
                            </div>
                          ) : null}
                          {!leg && returnJourney ? (
                            <div className="booking-legs">
                              <p><span>Outbound</span> {londonWhen(booking.pickupTime)}</p>
                              <p>{booking.pickupLocation} → {booking.destination}</p>
                              <p><span>Return</span> {ext.returnAirportCollection && ext.returnCollectionArrangement !== 'fixed_time' ? `${londonWhen(ext.returnArrivalDate || ext.returnDate || ext.returnPickupTime, Boolean(ext.returnPickupTime))} · Flight-monitored${ext.returnFlightNumber ? ` · ${ext.returnFlightNumber}` : ''}${ext.returnLandingTime ? ` · ${ext.returnLandingTime}` : ''}` : ext.openReturn ? openReturnSummary(ext) : londonWhen(ext.returnPickupTime || ext.returnDate)}</p>
                              <p>{ext.returnPickupLocation || 'Pickup not recorded'} → {ext.returnDestination || 'Destination not recorded'}</p>
                              {extraStopsNeedAgreement(hasExtraStops(normaliseStops(ext.returnStops, ext.returnPickupLocation, ext.returnDestination)), (ext as { returnExtraStopsIncludedInFare?: boolean }).returnExtraStopsIncludedInFare === true) ? <p>{describeStops(normaliseStops(ext.returnStops, ext.returnPickupLocation, ext.returnDestination))}. Extra stops. Agree the fare.</p> : null}
                              <p>Included in the booking total.</p>
                            </div>
                          ) : null}
                        </td>
                        <td>{formatVehicleTypeLabel(ext.vehicleType)}{ext.passengers ? ` · ${ext.passengers}` : ''}{executiveAwaitingAvailability(ext) ? <div className="booking-failed">Executive request — awaiting availability</div> : ext.vehicleType === 'executive' ? <div className="booking-ref">Executive accepted</div> : null}</td>
                        <td className="booking-money">{fareText}{stopsNeedFare ? <div className="booking-failed">Extra stops. Agree the fare.</div> : null}</td>
                        <td className="job-card-status-cell">
                          <JobCardStatusControls
                            booking={booking}
                            leg={cardLeg}
                            badgeLabel={badgeLabel}
                            badgeClass={badgeClass}
                            paymentLabel={paymentLabel(booking)}
                            paymentPaid={booking.paymentStatus === 'paid'}
                          />
                          {unreconciled ? <p className="booking-failed">Paid flag, amount not recorded.</p> : null}
                          <details className="booking-more-actions">
                            <summary className="btn btn-secondary btn-sm">Allocate or record payment</summary>
                            <QuickBookingActions booking={booking} leg={leg?.leg || 'booking'} drivers={drivers} vehicles={vehicles} bookings={bookings} />
                          </details>
                          {receivedPence > 0 && balancePence > 0 ? <div className="booking-balance">Received £{(receivedPence / 100).toFixed(2)} · Remaining £{(balancePence / 100).toFixed(2)}</div> : null}
                          <div className="booking-balance">Total agreed fare {payView.fareLabel} · Deposit required {payView.depositRequiredPence > 0 ? payView.money(payView.depositRequiredPence) : 'No deposit required'} · Deposit received {payView.money(payView.depositReceivedPence)} · Amount paid {payView.money(payView.amountPaidPence)} · Amount currently due {payView.fareRecorded ? payView.money(payView.amountCurrentlyDuePence) : payView.fareLabel} · Total outstanding balance {payView.fareRecorded ? payView.money(payView.totalOutstandingPence) : payView.fareLabel} · Balance after required deposit {payView.fareRecorded ? payView.money(payView.balanceAfterDepositPence) : payView.fareLabel} · {payView.paymentLabel}</div>
                          {booking.quoteEmailStatus === 'failed' ? <p role="status" className="booking-failed">Quote email failed. Open booking to retry.</p> : null}
                        </td>
                        <td className={unassigned ? 'booking-unassigned' : undefined}>{driverLabel}{vehicle?.registration ? ` · ${vehicle.registration}` : ''}</td>
                        <td>
                          <div className="booking-card-actions">
                            <button type="button" onClick={() => openBooking(booking)} className="btn btn-primary btn-sm"><Edit3 className="h-4 w-4" />{nextAction}</button>
                            <details className="booking-more-actions">
                              <summary className="btn btn-secondary btn-sm">More actions</summary>
                              <div className="booking-actions-menu">
                                <button type="button" onClick={() => handleSendDriverReminder(booking, leg)} className="btn btn-secondary btn-sm" aria-label="Send Driver Reminder" disabled={sendingDriverReminderId === booking.id}><Mail className="h-4 w-4" />{sendingDriverReminderId === booking.id ? 'Sending…' : 'Send Driver Reminder'}</button>
                                <button type="button" onClick={() => onCreateReturnBooking(booking)} className="btn btn-secondary btn-sm" aria-label="Add return journey to this booking"><ArrowLeftRight className="h-4 w-4" /> Add return</button>
                                <button type="button" onClick={() => onDuplicateBooking(booking)} className="btn btn-secondary btn-sm"> <Copy className="h-4 w-4" /> Duplicate</button>
                                <button type="button" onClick={() => onGeneratePDF(booking)} className="btn btn-success btn-sm"><Download className="h-4 w-4" /> Download PDF</button>
                                <button type="button" onClick={() => void handleSendCustomerPdf(booking)} className="btn btn-success btn-sm" disabled={sendingCustomerPdfId === booking.id}><Send className="h-4 w-4" />{sendingCustomerPdfId === booking.id ? 'Sending…' : customerPdfActionLabel(booking)}</button>
                                <button type="button" onClick={() => onDeleteBooking(booking.id!, booking.bookingNumber)} className="btn btn-danger btn-sm"> <Trash2 className="h-4 w-4" /> Delete</button>
                              </div>
                            </details>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            ) : (
            <div className="booking-mobile-list">
              {shownRows.map(({ booking, leg }, rowIndex) => {
                const ext = booking as ExtendedBooking;
                const workflow = effectiveWorkflowStatus(booking);
                const shownStatus = leg?.needsReview ? 'needs_review' : (leg?.status || workflow);
                const driverId = leg ? leg.driverId : (booking.driverId || '');
                const driver = drivers.find(d => d.id === driverId);
                const when = leg?.pickupAt || booking.pickupTime || booking.dateTime;
                const routeFrom = leg?.pickupLocation || booking.pickupLocation;
                const routeTo = leg?.destination || booking.destination;
                const rowKey = `${booking.id || booking.bookingNumber}-${leg?.leg || 'booking'}`;
                const nextAction = (() => {
                  if (shownStatus !== 'cancelled' && shownStatus !== 'completed' && !driverId) return 'Assign driver';
                  const action = bookingNextAction(booking);
                  return action.label === 'Done' || action.code === 'none' ? 'Open booking' : action.label;
                })();
                const returnJourney = isReturnBooking(booking);
                const badgeLabel = shownStatus === 'needs_review' ? 'Needs review' : workflowStatusLabel(shownStatus);
                const badgeClass = shownStatus === 'needs_review' ? 'badge-awaiting' : workflowBadgeClass(shownStatus);
                const driverLabel = driver?.name || (leg?.leg === 'return' ? 'Driver not confirmed' : 'Unassigned');
                const selectionKey = booking.id ? jobSelectionKey(booking.id, resolveJobCardLeg(leg)) : '';
                const cardLeg = resolveJobCardLeg(leg);
                return (
                  <div key={rowKey} className="booking-mobile-card">
                    <label className="booking-mobile-select">
                      <input className="booking-select" type="checkbox" aria-label={`Select ${booking.bookingNumber}${leg?.leg === 'return' ? ' return' : ''}`} checked={Boolean(selectionKey && selectedKeys.includes(selectionKey))} onChange={() => selectionKey && toggleSelected(selectionKey)} />
                      Select
                    </label>
                    {googleAdsToggle(booking)}
                    {leg?.leg === 'return' ? null : <EnquiryQueueActions booking={booking} />}
                    <div className="booking-mobile-topline">
                      <span>{londonWhen(when)}</span>
                      <button type="button" className="booking-customer-link" onClick={() => openBooking(booking)} aria-label={`Open booking for ${booking.hirerName}`}>{booking.hirerName}</button>
                      <span>{leg?.leg === 'return' ? 'Return: ' : ''}{routeFrom} → {routeTo}</span>
                      <JobCardStatusControls
                        booking={booking}
                        leg={cardLeg}
                        badgeLabel={badgeLabel}
                        badgeClass={badgeClass}
                        paymentLabel={paymentLabel(booking)}
                        paymentPaid={booking.paymentStatus === 'paid'}
                      />
                      <span>{driverLabel}</span>
                    </div>
                    <details>
                    <summary>Job details</summary>
                    <div className="booking-mobile-body">
                      <p>{booking.bookingNumber}{leg?.leg === 'return' ? ' · Return' : ''}</p>
                      {leg?.needsReview ? <p>Needs review. The return was not marked completed.</p> : null}
                      {leg?.leg !== 'return' && hasExtraStops(normaliseStops(ext.stops, booking.pickupLocation, booking.destination)) ? <p>{describeStops(normaliseStops(ext.stops, booking.pickupLocation, booking.destination))}. Extra stops. Agree the fare.</p> : null}
                      {leg?.leg === 'return' || (!leg && returnJourney) ? <p>{leg?.leg === 'return' ? `${routeFrom} → ${routeTo}.` : ext.openReturn ? openReturnSummary(ext) : `Return ${londonWhen(ext.returnPickupTime)}. ${ext.returnPickupLocation} → ${ext.returnDestination}.`} Included in the booking total.</p> : null}
                      <p>{shownRows.slice(0, rowIndex).some((row) => (row.booking.id || row.booking.bookingNumber) === (booking.id || booking.bookingNumber)) ? 'Included in the booking total' : bookingTotalLabel(booking.actualFare)}</p>
                      {legacyPaidWithoutAmount(booking.paymentStatus, booking.amountReceivedPence) ? <p>Paid flag, amount not recorded.</p> : null}
                      <details className="booking-more-actions">
                        <summary className="btn btn-secondary btn-sm">Allocate or record payment</summary>
                        <QuickBookingActions booking={booking} leg={leg?.leg || 'booking'} drivers={drivers} vehicles={vehicles} bookings={bookings} />
                      </details>
                      <button type="button" onClick={() => openBooking(booking)} className="btn btn-primary btn-sm">{nextAction}</button>
                      <details className="booking-more-actions">
                        <summary className="btn btn-secondary btn-sm">More actions</summary>
                        <div className="booking-actions-menu">
                          <button type="button" onClick={() => handleSendDriverReminder(booking, leg)} className="btn btn-secondary btn-sm" aria-label="Send Driver Reminder">Send Driver Reminder</button>
                          <button type="button" onClick={() => onCreateReturnBooking(booking)} className="btn btn-secondary btn-sm" aria-label="Add return journey to this booking">Add return</button>
                          <button type="button" onClick={() => onDuplicateBooking(booking)} className="btn btn-secondary btn-sm">Duplicate</button>
                          <button type="button" onClick={() => onGeneratePDF(booking)} className="btn btn-success btn-sm">Download PDF</button>
                          <button type="button" onClick={() => void handleSendCustomerPdf(booking)} className="btn btn-success btn-sm">{customerPdfActionLabel(booking)}</button>
                          <button type="button" onClick={() => onDeleteBooking(booking.id!, booking.bookingNumber)} className="btn btn-danger btn-sm">Delete</button>
                        </div>
                      </details>
                    </div>
                    </details>
                  </div>
                );
              })}
            </div>
            )}
          </>
        )}
      </div>
    </div>
    </div>
  );
};

export default Bookings;
