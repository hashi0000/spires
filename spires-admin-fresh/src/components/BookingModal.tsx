// components/BookingModal.tsx - FIXED CLEAN VERSION
import React, { useEffect, useRef, useState } from 'react';
import { Plus, Minus, Clock } from 'lucide-react';
import { ExtendedBooking, TripExpense, Driver, Vehicle } from '../types/types';
import CotswoldsFields from './CotswoldsFields';
import JourneyAssistance from './JourneyAssistance';
import CollectionChoices from './CollectionChoices';
import { CURRENT_WAITING_VERSION, airportWaitingTextForBooking } from '../utils/airportWaitingPolicy';
import servicePolicy from '../data/servicePolicy.json';
import { paidDepositAlreadyRecorded, paidDepositPaymentFields } from '../utils/bookingMoney';
import { expenseTypes, paymentMethods } from '../utils/constants';
import { SPIRES_BANK_DETAILS, isBankTransferMethod } from '../utils/bankDetails';
import { VEHICLE_TYPE_OPTIONS } from '../utils/vehicleTypes';
import {
  airportWaitingWebsiteBody,
  calculateAirportWaitingCharge,
} from '../utils/airportWaitingPolicy';
import { effectiveWorkflowStatus } from '../utils/bookingWorkflow';
import { completionPrompt } from '../utils/completionTiming';
import { dispatchBlockReason, dispatchWarnings } from '../utils/dispatchGuard';
import BookingActivity from './BookingActivity';
import { applyRequestedLegStatus, hasTimedReturn, proposedLegacyReturnCorrection, reopenCompletedLeg } from '../utils/journeyLegs';
import { airportCollectionNotes, vehicleClassRequiredMessage } from '../utils/bookingOps';
import { getExpiryStatus } from '../utils/driverExpiry';
import { isFlightMonitoredOutbound, outboundScheduleSource, switchToFlightMonitoredOutbound } from '../utils/flightMonitoredSchedule';
import { generateSpiresBookingNumber } from '../utils/bookingNumber';
import { toDatetimeLocalValue, fromDatetimeLocalValue } from '../utils/bookingDateTime';
import {
  combineLocalDateTime,
  parseMoney,
  paymentScheduleValidationError,
  resolveBookingType,
  splitLocalDateTime,
} from '../utils/bookingJourney';
import { auth, db, functions } from '../utils/firebase';
import { getCallableErrorMessage } from '../utils/callableErrorMessage';
import { httpsCallable } from 'firebase/functions';
import { collection, doc, setDoc, runTransaction, serverTimestamp, deleteField } from 'firebase/firestore';
import {
  accountLinkForBooking,
  customerSuggestionLabel,
  matchCustomerSuggestion,
  normaliseCustomerEmail,
  type CustomerProfile,
} from '../utils/customerSuggestions';
import type { BillingAccountSuggestion } from '../utils/billingAccounts';
import type { SavedInvoiceClient } from '../utils/generalInvoiceTypes';
import QuoteEditor from './QuoteEditor';
import JourneyStopsEditor from './JourneyStopsEditor';
import { hasExtraStops, keepStoredItinerary, normaliseStops, OPEN_RETURN_NOTICE, validateStops } from '../utils/journeyStops';
import TermsAcceptance from './TermsAcceptance';
import {
  airportModeLabel,
  emptyAirportCollectionFields,
  inferAirportMode,
  parseKnownTerminal,
  syncOutboundAirportFromAddresses,
  syncReturnAirportFromAddresses,
  terminalSuggestionsFor,
  type AirportMode,
} from '../utils/airportLegFields';

interface BookingModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit?: (booking: any) => void; // ✅ fixed optional prop syntax
  editingBooking?: any | null;
  activeDrivers: Driver[];
  availableVehicles: Vehicle[];
  /** Unique pickup/destination strings from existing bookings (datalist autocomplete) */
  locationSuggestions?: string[];
  /** Past customers from bookings — name autocomplete + phone/address fill */
  customerSuggestions?: CustomerProfile[];
  /** Companies already invoiced or used as billing accounts (legacy names for display only) */
  billingAccountSuggestions?: BillingAccountSuggestion[];
  /** Saved invoice clients — explicit bill to picker for account jobs */
  savedInvoiceClients?: SavedInvoiceClient[];
  /** Company or recent places for address fields (label = Name, postcode) */
  placeSuggestions?: Array<string | { id: string; label: string }>;
  /** Pre-fill a new booking (e.g. return trip); ignored when editing */
  initialDraft?: Partial<ExtendedBooking> | null;
}

type CreateMode = 'choose' | 'enquiry' | 'agreed' | 'account';

const AirportWaitingAdminNote: React.FC = () => {
  const [minutes, setMinutes] = useState('');
  const parsed = Number(minutes);
  const charge = Number.isFinite(parsed) && minutes !== '' ? calculateAirportWaitingCharge(parsed) : null;
  return (
    <div className="mb-6 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-gray-800">
      <h4 className="mb-2 font-semibold text-gray-900">Airport collection waiting</h4>
      {airportWaitingWebsiteBody().split('\n\n').map((para) => (
        <p key={para.slice(0, 48)} className="mb-2">{para}</p>
      ))}
      <p className="mt-2">The standard airport pickup charge is included in the fare. Record extra waiting as a separate charge. Do not mark it paid and do not take a card payment from this screen.</p>
      <label className="mt-3 block text-sm font-medium text-gray-700">New bookings: minutes after the included allowance</label>
      <div className="mt-1 flex items-center gap-3">
        <input
          type="number"
          min="0"
          value={minutes}
          onChange={(e) => setMinutes(e.target.value)}
          className="form-input w-32"
          placeholder="e.g. 16"
        />
        {charge != null && (
          <span>Older 50 minute bookings: £{charge.toFixed(0)}. New bookings: £{parsed <= 0 ? 0 : Math.ceil(parsed / 15) * 5}.</span>
        )}
      </div>
    </div>
  );
};

const HEARD_ABOUT_LABELS: Record<string, string> = {
  google: "Google",
  facebook: "Facebook",
  instagram: "Instagram",
  friend_or_family: "Friend or family",
  used_before: "Used us before",
  website: "Your website",
  other: "Other",
};

function marketingAttributionSummary(attribution: any): string | null {
  if (!attribution || typeof attribution !== 'object') return null;
  if (String(attribution.consent || '') === 'denied') return 'Marketing consent was refused. Click and campaign fields were not stored.';
  const parts: string[] = [];
  const touch = attribution.latest || attribution.first || {};
  const landing = String(touch.landingPath || attribution.landingPath || '').trim();
  const utm = String(touch.utmSource || attribution.utmSource || '').trim();
  const campaign = String(touch.utmCampaign || attribution.utmCampaign || '').trim();
  const hasClick = Boolean(attribution.gclid || attribution.gbraid || attribution.wbraid || touch.gclid || touch.gbraid || touch.wbraid);
  if (landing) parts.push('Landing page ' + landing);
  if (utm) parts.push('Source ' + utm);
  if (campaign) parts.push('Campaign ' + campaign);
  if (hasClick) parts.push('Verified click id present');
  else if (String(attribution.consent || '') === 'granted') parts.push('Consent granted; no Google click id on this booking');
  return parts.length ? parts.join('. ') + '.' : null;
}

function heardAboutText(code?: string, detail?: string): string {
  const label = HEARD_ABOUT_LABELS[code || ""] || "";
  if (!label) return "";
  const extra = String(detail || "").trim();
  return code === "other" && extra ? `${label}: ${extra}` : label;
}

const BookingModal: React.FC<BookingModalProps> = ({
  isOpen,
  onClose,
  onSubmit,
  editingBooking,
  activeDrivers,
  availableVehicles,
  locationSuggestions = [],
  customerSuggestions = [],
  billingAccountSuggestions = [],
  savedInvoiceClients = [],
  placeSuggestions = [],
  initialDraft = null
}) => {
  const placeSuggestionRows = placeSuggestions.map((row, index) =>
    typeof row === 'string'
      ? { id: `place-${index}`, label: row.trim() }
      : { id: row.id || `place-${index}`, label: String(row.label || '').trim() }
  ).filter((row) => row.label);
  const locationDatalist = Array.from(
    new Set([
      ...placeSuggestionRows.map((row) => row.label),
      ...locationSuggestions.map((s) => s.trim()),
    ].filter(Boolean))
  );
  const applyKnownCustomer = (rawName: string) => {
    const match = matchCustomerSuggestion(rawName, customerSuggestions);
    if (!match) return;
    const existingUid = String(editingBooking?.uid || '');
    if (existingUid && match.uid && match.uid !== existingUid) return;
    setFormData((prev) => ({
      ...prev,
      hirerName: match.displayName,
      hirerPhone: match.phone || prev.hirerPhone,
      hirerAddress: match.address || prev.hirerAddress,
      email: match.email || prev.email || '',
      hirerEmail: match.email || prev.hirerEmail || '',
      uid: match.uid || prev.uid || '',
    }));
  };
  const applySavedInvoiceClient = (clientId: string) => {
    const client = savedInvoiceClients.find((row) => row.id === clientId);
    if (!client) {
      setFormData((prev) => ({
        ...prev,
        billingAccountId: '',
      }));
      return;
    }
    setFormData((prev) => ({
      ...prev,
      billingAccountId: client.id,
      billingAccountName: client.name,
      hirerPhone: prev.hirerPhone || client.phone || '',
      hirerAddress: prev.hirerAddress || client.address || '',
      email: prev.email || client.email || '',
      hirerEmail: prev.hirerEmail || client.email || '',
    }));
  };

  const [formError, setFormError] = useState('');
  const [undoBusy, setUndoBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [previewNote, setPreviewNote] = useState('');
  const [moreOptionsOpen, setMoreOptionsOpen] = useState(false);
  const [createMode, setCreateMode] = useState<CreateMode>('choose');
  const [airportManualOverride, setAirportManualOverride] = useState(false);
  const [returnAirportManualOverride, setReturnAirportManualOverride] = useState(false);
  const [terminalUnlocked, setTerminalUnlocked] = useState(false);
  const [returnTerminalUnlocked, setReturnTerminalUnlocked] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const moreOptionsRef = useRef<HTMLDetailsElement>(null);
  const [formData, setFormData] = useState<ExtendedBooking>({
    bookingNumber: '',
    dateTime: '',
    hirerName: '',
    hirerAddress: '',
    hirerPhone: '',
    bookingMethod: 'telephone',
    enquiryAt: '',
    customerReportedSource: '',
    pickupTime: '',
    pickupLocation: '',
    destination: '',
    driverId: '',
    returnDriverId: '',
    vehicleId: '',
    subContract: '',
    status: 'pending',
    notes: '',
    actualFare: '',
    paymentMethod: 'cash',
    paymentStatus: 'pending',
    executiveAvailability: '',
    expenses: [],
    vehicleType: '',
    depositRequired: false,
    depositAmount: '',
    depositStatus: 'not_required',
    bookingType: 'one_way',
    airportCollection: false,
    airportDropOff: false,
    flightNumber: '',
    returnPickupTime: '',
    returnPickupLocation: '',
    returnDestination: '',
    returnAirportCollection: false,
    returnAirportDropOff: false,
    returnFlightNumber: '',
    dueOnOutbound: '',
    dueOnReturn: '',
    jobKind: undefined,
    billingAccountName: '',
    passengerName: '',
    stops: normaliseStops(undefined, '', ''),
    returnStops: normaliseStops(undefined, '', ''),
    openReturn: false,
    returnDate: '',
    returnNoticeNote: '',
  });

  const [newExpense, setNewExpense] = useState<{
    type: TripExpense['type'];
    amount: string;
    description: string;
  }>({
    type: 'fuel',
    amount: '',
    description: ''
  });

  const linkedInvoiceClient =
    savedInvoiceClients.find((row) => row.id === String(formData.billingAccountId || '').trim()) || null;
  const legacyBillingName = String(formData.billingAccountName || '').trim();
  const unmatchedLegacyName =
    legacyBillingName && !linkedInvoiceClient ? legacyBillingName : '';

  // ✅ Pre-fill form for editing or default new booking
  useEffect(() => {
    setDirty(false);
    setAirportManualOverride(false);
    setReturnAirportManualOverride(false);
    setTerminalUnlocked(false);
    setReturnTerminalUnlocked(false);
    setMoreOptionsOpen(false);
    if (editingBooking) {
      setCreateMode('choose');
      // Map customer booking fields to admin format if needed
      const mappedBooking: any = {
        ...editingBooking,
        // Map customer app fields to admin fields
        hirerName: editingBooking.hirerName || (editingBooking as any).name || '',
        hirerPhone: editingBooking.hirerPhone || (editingBooking as any).phone || '',
        status: effectiveWorkflowStatus(editingBooking),
        returnDriverId: editingBooking.returnDriverId || '',
        returnStatus: editingBooking.returnStatus || '',
        outboundStatus: editingBooking.outboundStatus || '',
        hirerAddress: editingBooking.hirerAddress || '',
        pickupLocation: editingBooking.pickupLocation || (editingBooking as any).pickup || '',
        destination: editingBooking.destination || '',
        bookingMethod: editingBooking.bookingMethod || 'internet',
        enquiryAt: toDatetimeLocalValue(editingBooking.enquiryAt || ''),
        customerReportedSource: editingBooking.customerReportedSource || '',
        pickupTime: toDatetimeLocalValue(
          editingBooking.pickupTime || (editingBooking as any).dateTime || editingBooking.dateTime || ''
        ),
        actualFare: editingBooking.actualFare?.toString() || '',
        dateTime: editingBooking.dateTime
          ? toDatetimeLocalValue(editingBooking.dateTime)
          : editingBooking.pickupTime
            ? toDatetimeLocalValue(editingBooking.pickupTime)
            : '',
        vehicleType: editingBooking.vehicleType || (editingBooking as any).vehicleType || '',
        executiveAvailability: (editingBooking as { executiveAvailability?: string }).executiveAvailability
          || ((editingBooking.vehicleType === 'executive') ? 'awaiting_confirmation' : ''),
        depositRequired: editingBooking.depositRequired === true,
        depositAmount:
          editingBooking.depositAmount !== undefined && editingBooking.depositAmount !== null
            ? String(editingBooking.depositAmount)
            : '',
        depositStatus: editingBooking.depositStatus || (editingBooking.depositRequired ? 'pending' : 'not_required'),
        bookingType: resolveBookingType(editingBooking),
        journeyType: editingBooking.journeyType || 'transfer',
        hireHours: editingBooking.timedHire?.includedMinutes ? String(editingBooking.timedHire.includedMinutes / 60) : editingBooking.hireHours || '6',
        hireItinerary: editingBooking.timedHire?.itinerary || editingBooking.hireItinerary || '',
        timedHire: editingBooking.timedHire,
        airportCollection: editingBooking.airportCollection === true,
        airportDropOff: (editingBooking as { airportDropOff?: boolean }).airportDropOff === true,
        flightNumber: editingBooking.flightNumber || '',
        terminal: editingBooking.terminal || '',
        landingTime: (editingBooking as { landingTime?: string }).landingTime || '',
        returnPickupTime: toDatetimeLocalValue(editingBooking.returnPickupTime || ''),
        returnPickupLocation: editingBooking.returnPickupLocation || '',
        returnDestination: editingBooking.returnDestination || '',
        returnAirportCollection: editingBooking.returnAirportCollection === true,
        returnAirportDropOff: (editingBooking as { returnAirportDropOff?: boolean }).returnAirportDropOff === true,
        returnFlightNumber: editingBooking.returnFlightNumber || '',
        returnTerminal: (editingBooking as { returnTerminal?: string }).returnTerminal || '',
        returnLandingTime: (editingBooking as { returnLandingTime?: string }).returnLandingTime || '',
        passengers: editingBooking.passengers,
        luggage: (editingBooking as { luggage?: number | string }).luggage ?? '',
        jobKind: (editingBooking as { jobKind?: ExtendedBooking['jobKind'] }).jobKind,
        billingAccountName: (editingBooking as { billingAccountName?: string }).billingAccountName || '',
        billingAccountId: (editingBooking as { billingAccountId?: string }).billingAccountId || '',
        passengerName: (editingBooking as { passengerName?: string }).passengerName || '',
        invoiceStatus: (editingBooking as { invoiceStatus?: ExtendedBooking['invoiceStatus'] }).invoiceStatus,
        invoiceReference: (editingBooking as { invoiceReference?: string }).invoiceReference || '',
        stops: normaliseStops((editingBooking as any).stops, editingBooking.pickupLocation || (editingBooking as any).pickup || '', editingBooking.destination || ''),
        returnStops: normaliseStops((editingBooking as any).returnStops, editingBooking.returnPickupLocation || '', editingBooking.returnDestination || ''),
        openReturn: (editingBooking as any).openReturn === true,
        returnDate: (editingBooking as any).returnDate || String(editingBooking.returnPickupTime || '').slice(0, 10),
        returnNoticeNote: (editingBooking as any).returnNoticeNote || '',
        dueOnOutbound:
          editingBooking.dueOnOutbound !== undefined && editingBooking.dueOnOutbound !== null
            ? String(editingBooking.dueOnOutbound)
            : '',
        dueOnReturn:
          editingBooking.dueOnReturn !== undefined && editingBooking.dueOnReturn !== null
            ? String(editingBooking.dueOnReturn)
            : '',
        email: (editingBooking as any).email || (editingBooking as any).hirerEmail || '',
        hirerEmail: (editingBooking as any).hirerEmail || (editingBooking as any).email || '',
      };
      setFormError('');
      setFormData(mappedBooking);
    } else {
      setCreateMode('choose');
      const now = new Date();
      now.setMinutes(now.getMinutes() + 30);
      const defaultLocal = toDatetimeLocalValue(now);

      const empty: ExtendedBooking = {
        bookingNumber: '',
        dateTime: defaultLocal,
        hirerName: '',
        hirerAddress: '',
        hirerPhone: '',
        bookingMethod: 'telephone',
        pickupTime: defaultLocal,
        pickupLocation: '',
        destination: '',
        driverId: '',
        vehicleId: '',
        subContract: '',
        status: 'pending',
        notes: '',
        actualFare: '',
        paymentMethod: 'undecided',
        paymentStatus: 'pending',
        expenses: [],
        vehicleType: '',
        depositRequired: false,
        depositAmount: '',
        depositStatus: 'not_required',
        bookingType: 'one_way',
        airportCollection: false,
        airportDropOff: false,
        flightNumber: '',
        returnPickupTime: '',
        returnPickupLocation: '',
        returnDestination: '',
        returnAirportCollection: false,
        returnAirportDropOff: false,
        returnFlightNumber: '',
        dueOnOutbound: '',
        dueOnReturn: '',
        jobKind: undefined,
        billingAccountName: '',
        passengerName: '',
        stops: normaliseStops(undefined, '', ''),
        returnStops: normaliseStops(undefined, '', ''),
        openReturn: false,
        returnDate: '',
        returnNoticeNote: '',
      };

      if (initialDraft) {
        const d = initialDraft;
        setFormData({
          ...empty,
          ...d,
          dateTime: d.dateTime != null && String(d.dateTime).length > 0 ? toDatetimeLocalValue(String(d.dateTime)) : empty.dateTime,
          pickupTime: d.pickupTime != null && String(d.pickupTime).length > 0 ? toDatetimeLocalValue(String(d.pickupTime)) : empty.pickupTime,
          hirerName: d.hirerName ?? empty.hirerName,
          hirerAddress: d.hirerAddress ?? empty.hirerAddress,
          hirerPhone: d.hirerPhone ?? empty.hirerPhone,
          pickupLocation: d.pickupLocation ?? empty.pickupLocation,
          destination: d.destination ?? empty.destination,
          bookingMethod: d.bookingMethod ?? empty.bookingMethod,
          driverId: d.driverId ?? empty.driverId,
          vehicleId: d.vehicleId ?? empty.vehicleId,
          subContract: d.subContract ?? empty.subContract,
          status: (d.status as ExtendedBooking['status']) || empty.status,
          notes: d.notes ?? empty.notes,
          actualFare: d.actualFare !== undefined && d.actualFare !== '' ? String(d.actualFare) : '',
          paymentMethod: d.paymentMethod ?? empty.paymentMethod,
          paymentStatus: (d.paymentStatus as ExtendedBooking['paymentStatus']) || empty.paymentStatus,
          expenses: Array.isArray(d.expenses) ? d.expenses : [],
          vehicleType: (d as any).vehicleType ?? empty.vehicleType,
          depositRequired: (d as any).depositRequired === true,
          depositAmount: (d as any).depositAmount !== undefined && (d as any).depositAmount !== '' ? String((d as any).depositAmount) : '',
          depositStatus: (d as any).depositStatus || empty.depositStatus,
          bookingType: resolveBookingType(d as any),
          airportCollection: (d as any).airportCollection === true,
          airportDropOff: (d as any).airportDropOff === true,
          flightNumber: (d as any).flightNumber || '',
          returnPickupTime: (d as any).returnPickupTime ? toDatetimeLocalValue(String((d as any).returnPickupTime)) : '',
          returnPickupLocation: (d as any).returnPickupLocation || '',
          returnDestination: (d as any).returnDestination || '',
          returnAirportCollection: (d as any).returnAirportCollection === true,
          returnAirportDropOff: (d as any).returnAirportDropOff === true,
          returnFlightNumber: (d as any).returnFlightNumber || '',
          jobKind: (d as any).jobKind,
          billingAccountName: (d as any).billingAccountName || '',
          passengerName: (d as any).passengerName || '',
          stops: normaliseStops((d as any).stops, d.pickupLocation || '', d.destination || ''),
          returnStops: normaliseStops((d as any).returnStops, (d as any).returnPickupLocation || '', (d as any).returnDestination || ''),
          openReturn: (d as any).openReturn === true,
          returnDate: (d as any).returnDate || String((d as any).returnPickupTime || '').slice(0, 10),
          returnNoticeNote: (d as any).returnNoticeNote || '',
          dueOnOutbound: (d as any).dueOnOutbound !== undefined && (d as any).dueOnOutbound !== '' ? String((d as any).dueOnOutbound) : '',
          dueOnReturn: (d as any).dueOnReturn !== undefined && (d as any).dueOnReturn !== '' ? String((d as any).dueOnReturn) : '',
        });
        setFormError('');
      } else {
        setFormData(empty);
        setFormError('');
      }
    }
  }, [editingBooking, isOpen, initialDraft]);

  useEffect(() => {
    if (!isOpen) return;
    panelRef.current?.focus();
  }, [isOpen, editingBooking]);

  // ✅ Expense logic
  const addExpense = () => {
    if (newExpense.amount && parseFloat(newExpense.amount) > 0) {
      setFormData(prev => ({
        ...prev,
        expenses: [
          ...(prev.expenses || []),
          { ...newExpense, amount: parseFloat(newExpense.amount), id: Date.now() }
        ]
      }));
      setNewExpense({ type: 'fuel', amount: '', description: '' });
    }
  };

  const removeExpense = (id: number) => {
    setFormData(prev => ({
      ...prev,
      expenses: (prev.expenses || []).filter((exp: TripExpense) => exp.id !== id)
    }));
  };

  const totalExpenses = (formData.expenses || []).reduce(
    (sum: number, exp: TripExpense) => sum + exp.amount,
    0
  );
  const actualFareNum =
    typeof formData.actualFare === 'string'
      ? parseFloat(formData.actualFare) || 0
      : formData.actualFare || 0;
  const netIncome = actualFareNum - totalExpenses;

  // ✅ Submit booking (create or update)
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (String(editingBooking?.id || '').startsWith('preview-')) {
      setFormError('');
      setDirty(false);
      setPreviewNote('Checked. This preview was not saved to the office.');
      return;
    }
    const newBookingNumber =
      editingBooking && formData.bookingNumber
        ? formData.bookingNumber
        : generateSpiresBookingNumber();
    const bookingId = editingBooking?.id || doc(collection(db, 'bookings')).id;

    const pickupRaw = String(formData.pickupTime || '').trim();
    const dateTimeRaw = String(formData.dateTime || '').trim();
    const pickupIso = pickupRaw ? fromDatetimeLocalValue(pickupRaw) : '';
    const dateTimeIso = pickupRaw ? fromDatetimeLocalValue(pickupRaw) : (dateTimeRaw && !/^\d{4}-\d{2}-\d{2}$/.test(dateTimeRaw) ? fromDatetimeLocalValue(dateTimeRaw) : (String(formData.arrivalDate || '').slice(0, 10) || dateTimeRaw));
    const isReturn = formData.bookingType === 'return';
    const dueOnOutbound = parseMoney(formData.dueOnOutbound);
    const dueOnReturn = parseMoney(formData.dueOnReturn);
    const depositAmountNum = parseMoney(formData.depositAmount);
    const usingSchedule = dueOnOutbound != null || dueOnReturn != null;
    const scheduleError =
      isReturn && usingSchedule
        ? paymentScheduleValidationError(
            actualFareNum > 0 ? actualFareNum : null,
            depositAmountNum ?? 0,
            dueOnOutbound ?? 0,
            dueOnReturn ?? 0
          )
        : null;
    if (scheduleError) {
      failValidation(scheduleError, 'booking-section-fare');
      return;
    }
    const cancellingSavedBooking = Boolean(editingBooking) && (
      formData.status === 'cancelled' || formData.returnStatus === 'cancelled' || formData.outboundStatus === 'cancelled'
    );
    const outboundStops = normaliseStops(formData.stops, formData.pickupLocation, formData.destination || '');
    const outboundStopError = cancellingSavedBooking ? null : validateStops(outboundStops);
    if (outboundStopError) {
      failValidation(outboundStopError, 'booking-section-journey');
      return;
    }
    const returnStops = isReturn ? normaliseStops(formData.returnStops, formData.returnPickupLocation || '', formData.returnDestination || '') : [];
    if (isReturn && !cancellingSavedBooking) {
      const returnStopError = validateStops(returnStops);
      if (returnStopError) {
        failValidation(`Return: ${returnStopError}`, 'booking-section-journey');
        return;
      }
      const returnDate = String(formData.returnDate || '').slice(0, 10) || String(formData.returnPickupTime || '').slice(0, 10);
      if (!returnDate) {
        failValidation('Return bookings need a return date.', 'booking-section-journey');
        return;
      }
    }
    const typedEmail = String(formData.email || formData.hirerEmail || '').trim();
    if (typedEmail && !normaliseCustomerEmail(typedEmail)) {
      failValidation('Enter a valid customer email, or leave it blank.', 'booking-section-customer', '#booking-customer-email');
      return;
    }
    const guestUnclaimed = (editingBooking as { guestRequest?: boolean } | null)?.guestRequest === true && !editingBooking?.uid;
    if (guestUnclaimed && !String(formData.hirerPhone || '').trim() && !normaliseCustomerEmail(typedEmail)) {
      failValidation('Add a phone number or email address before saving this guest request.', 'booking-section-customer');
      return;
    }
    const alreadyConfirmed = Boolean(editingBooking && ['confirmed', 'allocated', 'completed', 'paid'].includes(effectiveWorkflowStatus(editingBooking)));
    const classError = vehicleClassRequiredMessage(String(formData.status || ''), String(formData.vehicleType || ''), alreadyConfirmed);
    if (classError) {
      failValidation(classError, 'booking-section-journey');
      return;
    }
    setFormError('');

    const picked = matchCustomerSuggestion(String(formData.hirerName || ''), customerSuggestions);
    const hirerName = picked?.displayName || String(formData.hirerName || '').trim();
    const link = accountLinkForBooking({
      typedEmail,
      picked: guestUnclaimed ? null : picked,
      existingUid: editingBooking?.uid,
      existingEmail: editingBooking?.email || editingBooking?.hirerEmail,
      suggestions: customerSuggestions,
      skipAutomaticEmailMatch: guestUnclaimed,
    });

    const isOutboundCollection = formData.airportCollection === true;
    const isOutboundDropOff = !isOutboundCollection && formData.airportDropOff === true;
    const isReturnCollection = isReturn && formData.returnAirportCollection === true;
    const isReturnDropOff = isReturn && !isReturnCollection && formData.returnAirportDropOff === true;
    const outboundArrangement =
      formData.collectionLocationKind === 'hotel'
        ? 'fixed_time'
        : (formData.collectionArrangement || 'flight_monitored');
    const returnArrangement =
      formData.returnCollectionLocationKind === 'hotel'
        ? 'fixed_time'
        : (formData.returnCollectionArrangement || 'flight_monitored');
    const flightMonitoredReturn = isReturnCollection && returnArrangement === 'flight_monitored';
    const flightMonitoredOutbound = isOutboundCollection && outboundArrangement === 'flight_monitored';
    const returnLanding = String(formData.returnLandingTime || '').trim();
    const hasReturnPickup = Boolean(String(formData.returnPickupTime || '').trim()) && formData.openReturn !== true;
    const returnTimeToBeConfirmed = isReturn && formData.openReturn === true && !flightMonitoredReturn && !hasReturnPickup;
    const outboundFlightMissing = flightMonitoredOutbound && (!String(formData.flightNumber || '').trim() || !String(formData.landingTime || '').trim());
    const returnFlightMissing = flightMonitoredReturn && (!String(formData.returnFlightNumber || '').trim() || !String(formData.returnLandingTime || '').trim());
    const locking = ['confirmed', 'allocated', 'completed'].includes(String(formData.status || '')) || Boolean(String(formData.driverId || '').trim());
    if (String(formData.driverId || '').trim()) {
      const blocked = dispatchBlockReason({ ...(editingBooking || {}), ...formData } as any);
      if (blocked) {
        failValidation(blocked, 'booking-section-journey');
        return;
      }
    }
    if (isReturn && !cancellingSavedBooking && formData.openReturn !== true && !hasReturnPickup && !flightMonitoredReturn) {
      failValidation('Enter the return pickup time, or choose pickup time to be confirmed.', 'booking-section-journey');
      return;
    }
    const flightException = (formData as { flightDetailsException?: boolean }).flightDetailsException === true;
    if (!cancellingSavedBooking && locking && (outboundFlightMissing || returnFlightMissing) && !flightException) {
      failValidation('Flight number and scheduled arrival are required for a flight-monitored collection. Record an office exception if those details are genuinely unavailable.', 'booking-section-journey');
      return;
    }
    if (!cancellingSavedBooking && locking && returnTimeToBeConfirmed) {
      failValidation('Return time to be confirmed. Confirmation and driver allocation stay blocked until a pickup time is saved, unless this is a flight-monitored collection.', 'booking-section-journey');
      return;
    }
    const effectiveJobKind: ExtendedBooking['jobKind'] =
      formData.jobKind
      || (createMode === 'enquiry' || createMode === 'agreed' || createMode === 'account' ? createMode : undefined)
      || (formData.paymentMethod === 'account' ? 'account' : undefined);
    const isAccountJob = effectiveJobKind === 'account' || formData.paymentMethod === 'account';
    if (isAccountJob && !String(formData.billingAccountId || '').trim()) {
      failValidation('Choose a saved invoice client for this account job.', 'booking-section-customer');
      return;
    }

    const bookingData: any = {
      ...formData,
      ...(formData.journeyType === 'cotswolds' ? { timedHire: {
        policyVersion: servicePolicy.version,
        startAt: pickupIso,
        includedMinutes: Number(formData.hireHours || 6) * 60,
        itinerary: formData.hireItinerary || '',
        extraRatePounds: formData.timedHire?.extraRatePounds ?? servicePolicy.cotswolds.extraRatePounds,
        extraIntervalMinutes: formData.timedHire?.extraIntervalMinutes ?? servicePolicy.cotswolds.extraIntervalMinutes,
        ...(formData.timedHire?.acceptedAt ? { acceptedAt: formData.timedHire.acceptedAt } : {}),
      } } : {}),
      actualFare:
        typeof formData.actualFare === 'string'
          ? (formData.actualFare.trim() ? parseFloat(formData.actualFare) : undefined)
          : formData.actualFare,
      depositRequired: isAccountJob ? false : formData.depositRequired === true,
      depositAmount:
        !isAccountJob && formData.depositRequired === true && formData.depositAmount !== undefined && formData.depositAmount !== ''
          ? (typeof formData.depositAmount === 'string'
              ? parseFloat(formData.depositAmount)
              : formData.depositAmount)
          : undefined,
      depositStatus:
        !isAccountJob && formData.depositRequired === true
          ? (formData.depositStatus === 'paid' ? 'paid' : 'pending')
          : 'not_required',
      dateTime: flightMonitoredOutbound && !pickupIso
        ? (formData.arrivalDate && formData.landingTime
          ? fromDatetimeLocalValue(`${String(formData.arrivalDate).slice(0, 10)}T${String(formData.landingTime).trim()}`)
          : (String(formData.arrivalDate || '').slice(0, 10) || dateTimeIso))
        : dateTimeIso,
      pickupTime: flightMonitoredOutbound || formData.pickupTimeToBeConfirmed === true ? (pickupIso || '') : pickupIso,
      allocatedTime:
        editingBooking && formData.allocatedTime
          ? formData.allocatedTime
          : formData.status === 'allocated' || formData.driverId
            ? new Date().toISOString()
            : undefined,
      bookingNumber: newBookingNumber,
      bookingType: isReturn ? 'return' : 'one_way',
      returnTrip: isReturn,
      jobKind: effectiveJobKind || '',
      billingAccountName: String(formData.billingAccountName || '').trim(),
      billingAccountId: String(formData.billingAccountId || '').trim(),
      passengerName: String(formData.passengerName || '').trim(),
      invoiceStatus: formData.invoiceStatus || (isAccountJob ? 'unbilled' : undefined),
      invoiceReference: String(formData.invoiceReference || '').trim(),
      waitingPolicyVersion: editingBooking
        ? (formData.waitingPolicyVersion || editingBooking.waitingPolicyVersion || '')
        : ((isOutboundCollection || isReturnCollection) ? CURRENT_WAITING_VERSION : ''),
      airportCollection: isOutboundCollection,
      airportDropOff: isOutboundDropOff,
      collectionArrangement: isOutboundCollection ? outboundArrangement : '',
      collectionLocationKind: isOutboundCollection ? (formData.collectionLocationKind || 'terminal') : '',
      collectionLocation: isOutboundCollection
        ? (String(formData.collectionLocation || '').trim() || String(formData.pickupLocation || '').trim())
        : '',
      arrivalDate: isOutboundCollection
        ? (formData.arrivalDate || String(pickupIso).slice(0, 10))
        : '',
      terminal: isOutboundCollection ? String(formData.terminal || '').trim() : '',
      landingTime: isOutboundCollection && outboundArrangement === 'flight_monitored'
        ? String(formData.landingTime || '').trim()
        : '',
      fixedTimeAcknowledged: isOutboundCollection ? formData.fixedTimeAcknowledged === true : false,
      returnCollectionArrangement: isReturnCollection ? returnArrangement : '',
      returnCollectionLocationKind: isReturnCollection ? (formData.returnCollectionLocationKind || 'terminal') : '',
      returnCollectionLocation: isReturnCollection
        ? (String(formData.returnCollectionLocation || '').trim() || String(formData.returnPickupLocation || '').trim())
        : '',
      returnArrivalDate: isReturnCollection
        ? (formData.returnArrivalDate || String(formData.returnDate || formData.returnPickupTime || '').slice(0, 10))
        : '',
      flightNumber: isOutboundCollection ? String(formData.flightNumber || '').trim() : '',
      returnPickupTime: isReturn && hasReturnPickup ? fromDatetimeLocalValue(String(formData.returnPickupTime || '')) : '',
      returnDate: isReturn ? (String(formData.returnDate || '').slice(0, 10) || String(formData.returnPickupTime || '').slice(0, 10) || String(formData.returnArrivalDate || '').slice(0, 10)) : '',
      openReturn: isReturn && formData.openReturn === true && !flightMonitoredReturn,
      returnNoticeNote: isReturn ? String(formData.returnNoticeNote || '').trim() : '',
      openReturnNotice: isReturn && formData.openReturn === true && !flightMonitoredReturn ? OPEN_RETURN_NOTICE : '',
      stops: outboundStops,
      returnStops: isReturn ? returnStops : [],
      extraStops: hasExtraStops(outboundStops) || hasExtraStops(returnStops),
      pickupLocation: outboundStops[0]?.address || formData.pickupLocation,
      destination: outboundStops[outboundStops.length - 1]?.address || formData.destination,
      returnPickupLocation: isReturn ? (returnStops[0]?.address || '') : '',
      returnDestination: isReturn ? (returnStops[returnStops.length - 1]?.address || '') : '',
      returnAirportCollection: isReturnCollection,
      returnAirportDropOff: isReturnDropOff,
      returnFlightNumber: isReturnCollection ? String(formData.returnFlightNumber || '').trim() : '',
      returnTerminal: isReturnCollection ? String(formData.returnTerminal || '').trim() : '',
      returnLandingTime: flightMonitoredReturn ? returnLanding : '',
      returnTimeToBeConfirmed,
      flightDetailsToFollow: outboundFlightMissing,
      returnFlightDetailsToFollow: returnFlightMissing,
      flightDetailsException: flightException && (outboundFlightMissing || returnFlightMissing),
      requestFollowUp: [
        returnTimeToBeConfirmed ? 'Return time to be confirmed.' : '',
        outboundFlightMissing || returnFlightMissing ? 'Flight details to follow.' : '',
      ].filter(Boolean).join(' '),
      returnFixedTimeAcknowledged: isReturnCollection ? formData.returnFixedTimeAcknowledged === true : false,
      returnDateTime: isReturn && hasReturnPickup ? fromDatetimeLocalValue(String(formData.returnPickupTime || '')) : '',
      dueOnOutbound: isReturn && dueOnOutbound != null ? dueOnOutbound : '',
      dueOnReturn: isReturn && dueOnReturn != null ? dueOnReturn : '',
      hirerName,
      paymentMethod: isAccountJob ? 'account' : formData.paymentMethod,
    };
    if (!effectiveJobKind) delete bookingData.jobKind;
    if (!bookingData.billingAccountName) delete bookingData.billingAccountName;
    if (!bookingData.billingAccountId) delete bookingData.billingAccountId;
    if (!bookingData.passengerName) delete bookingData.passengerName;
    if (!bookingData.invoiceStatus) delete bookingData.invoiceStatus;
    if (!bookingData.invoiceReference) delete bookingData.invoiceReference;
    if (link.email) {
      bookingData.email = link.email;
      bookingData.hirerEmail = link.email;
    } else {
      delete bookingData.email;
      delete bookingData.hirerEmail;
    }
    if (link.uid) {
      bookingData.uid = link.uid;
      bookingData.name = hirerName;
      bookingData.phone = bookingData.hirerPhone;
      bookingData.pickup = bookingData.pickupLocation;
      bookingData.customerStatus = bookingData.status || 'pending';
    } else {
      delete bookingData.uid;
    }
    if ((editingBooking as { guestRequest?: boolean } | null)?.guestRequest) {
      bookingData.guestRequest = true;
      bookingData.name = hirerName;
      bookingData.phone = bookingData.hirerPhone || '';
      bookingData.pickup = bookingData.pickupLocation;
    }
    if (bookingData.vehicleType === 'executive' && bookingData.executiveAvailability !== 'accepted') {
      if (['confirmed', 'allocated', 'completed'].includes(String(bookingData.status || ''))) {
        bookingData.status = 'pending';
        bookingData._executiveHold = 'Executive request kept as a request. Accept availability before confirming, allocating, or completing it.';
      }
      if (bookingData.paymentStatus === 'paid' || bookingData.paymentStatus === 'partial') {
        bookingData.paymentStatus = editingBooking?.paymentStatus === 'paid' || editingBooking?.paymentStatus === 'partial'
          ? editingBooking.paymentStatus
          : 'pending';
        bookingData._executiveHold = 'Payment was not recorded. Accept Executive availability first.';
      }
      if (bookingData.driverId || bookingData.vehicleId) {
        bookingData.driverId = '';
        bookingData.vehicleId = '';
        bookingData._executiveHold = `${bookingData._executiveHold || ''} No vehicle was assigned.`.trim();
      }
    }
    if (!bookingData.returnStatus) delete bookingData.returnStatus;
    if (!bookingData.outboundStatus) delete bookingData.outboundStatus;
    if (!bookingData.returnDriverId) delete bookingData.returnDriverId;
    Object.assign(bookingData, applyRequestedLegStatus(editingBooking || null, bookingData));
    const cancellingNow = Boolean(editingBooking) && String(bookingData.status || formData.status || '') === 'cancelled';
    if (cancellingNow && editingBooking) {
      if (editingBooking.driverId) bookingData.previousDriverId = editingBooking.driverId;
      if (editingBooking.returnDriverId) bookingData.previousReturnDriverId = editingBooking.returnDriverId;
      if (editingBooking.vehicleId) bookingData.previousVehicleId = editingBooking.vehicleId;
      if ((editingBooking as { returnVehicleId?: string }).returnVehicleId) {
        bookingData.previousReturnVehicleId = (editingBooking as { returnVehicleId?: string }).returnVehicleId;
      }
      bookingData.status = 'cancelled';
      bookingData.adminStatus = 'cancelled';
      bookingData.customerStatus = 'cancelled';
      bookingData.driverId = '';
      bookingData.returnDriverId = '';
      bookingData.vehicleId = '';
      bookingData.returnVehicleId = '';
      if (String(editingBooking.outboundStatus || '') !== 'completed') bookingData.outboundStatus = 'cancelled';
      if (hasTimedReturn(editingBooking) && String(editingBooking.returnStatus || '') !== 'completed') bookingData.returnStatus = 'cancelled';
    }
    const completingOutbound = String(bookingData.status || '') === 'completed' || String(bookingData.outboundStatus || '') === 'completed';
    const completingReturn = String(bookingData.returnStatus || '') === 'completed';
    const alreadyOutbound = String(editingBooking?.outboundStatus || editingBooking?.status || '') === 'completed';
    const alreadyReturn = String(editingBooking?.returnStatus || '') === 'completed';
    if (editingBooking && ((completingOutbound && !alreadyOutbound) || (completingReturn && !alreadyReturn))) {
      const leg = completingReturn && !alreadyReturn ? 'return' : 'outbound';
      const timing = completionPrompt({
        pickupTime: bookingData.pickupTime || editingBooking.pickupTime,
        dateTime: bookingData.dateTime || editingBooking.dateTime,
        returnPickupTime: bookingData.returnPickupTime || editingBooking.returnPickupTime,
        returnDateTime: bookingData.returnDateTime || (editingBooking as { returnDateTime?: string }).returnDateTime,
        returnDate: bookingData.returnDate || (editingBooking as { returnDate?: string }).returnDate,
        returnArrivalDate: bookingData.returnArrivalDate || (editingBooking as { returnArrivalDate?: string }).returnArrivalDate,
        arrivalDate: bookingData.arrivalDate || (editingBooking as { arrivalDate?: string }).arrivalDate,
      }, leg);
      if (!timing.ok) {
        setFormError(timing.error);
        return;
      }
      if (timing.reason) bookingData.completionOverrideReason = timing.reason;
    }

    const reportedSource = String(formData.customerReportedSource || '');
    if (['google_advert', 'google_search', 'recommendation', 'repeat', 'other'].includes(reportedSource)) {
      bookingData.customerReportedSource = reportedSource as ExtendedBooking['customerReportedSource'];
    } else {
      delete bookingData.customerReportedSource;
    }
    const enquiryLocal = typeof formData.enquiryAt === "string" ? formData.enquiryAt.trim() : "";
    if (enquiryLocal) {
      bookingData.enquiryAt = fromDatetimeLocalValue(enquiryLocal);
    } else {
      delete bookingData.enquiryAt;
    }

    // Only add createdAt for new bookings
    if (!editingBooking) {
      bookingData.createdAt = serverTimestamp();
      if (!bookingData.source) bookingData.source = 'admin';
    }

    const executiveHold = String(bookingData._executiveHold || '');
    delete bookingData._executiveHold;
    try {
      if (executiveHold) window.alert(executiveHold);
      // Check if this is a customer booking (has uid field)
      const isCustomerBooking = !!(editingBooking?.uid || (formData as any)?.uid);
      
      if (editingBooking) {
        // Prepare update data - preserve existing booking data and only update changed fields
        const updateData: any = {
          // Preserve existing fields from editingBooking
          ...editingBooking,
          // Override with form data
          ...bookingData,
          // Always update these
          updatedAt: serverTimestamp(),
          // Preserve the booking ID
          id: bookingId,
        };

        // Keep the workflow status the customer should see. Payment stays on paymentStatus.
        if (isCustomerBooking) {
          const workflow = bookingData.status;
          updateData.status = workflow;
          updateData.customerStatus = workflow;
          updateData.adminStatus = workflow;
        }

        // Clean up updateData - remove undefined values but keep empty strings for optional fields
        const cleanedUpdateData: any = {};
        Object.keys(updateData).forEach(key => {
          const value = updateData[key];
          // Keep the value if it's not undefined or null
          // Empty strings are allowed for optional fields
          if (value !== undefined && value !== null) {
            cleanedUpdateData[key] = value;
          }
        });

        // Ensure we have the booking ID
        if (!bookingId) {
          throw new Error('Booking ID is required for update');
        }

        // Quote/payment functions own these fields. A stale open form must never write them back.
        for (const key of Object.keys(cleanedUpdateData)) {
          if (/^(quote|issuedQuote|quotes$|paymentLink|amountReceived|amountRequested|outstanding|paymentVerified|paymentRecorded|paymentReceipt|paymentEntries|confirmationEmail|normalFarePence|discountPence|finalFarePence|paidAt$|terms)/.test(key)) {
            delete cleanedUpdateData[key];
          }
        }
        const originalStatus = effectiveWorkflowStatus(editingBooking);
        if (bookingData.status === originalStatus) {
          delete cleanedUpdateData.status;
          delete cleanedUpdateData.adminStatus;
          delete cleanedUpdateData.customerStatus;
        } else {
          cleanedUpdateData.adminStatus = bookingData.status;
          cleanedUpdateData.customerStatus = bookingData.status;
        }
        if (String(formData.actualFare || '') === String(editingBooking.actualFare || '')) delete cleanedUpdateData.actualFare;
        if (formData.paymentStatus === editingBooking.paymentStatus || editingBooking.quoteIssuedVersion) delete cleanedUpdateData.paymentStatus;
        if (formData.paymentMethod === editingBooking.paymentMethod) delete cleanedUpdateData.paymentMethod;
        cleanedUpdateData.name = hirerName;
        cleanedUpdateData.phone = bookingData.hirerPhone;
        cleanedUpdateData.pickup = bookingData.pickupLocation;
        // Remove id from updateData as it's not a Firestore field
        delete cleanedUpdateData.id;

        // Drop empty optional assignment fields, except when cancelling.
        // Empty strings must be written so a cancelled journey does not keep its driver or vehicle.
        if (cancellingNow) {
          cleanedUpdateData.driverId = '';
          cleanedUpdateData.returnDriverId = '';
          cleanedUpdateData.vehicleId = '';
          cleanedUpdateData.returnVehicleId = '';
          if (bookingData.previousDriverId) cleanedUpdateData.previousDriverId = bookingData.previousDriverId;
          if (bookingData.previousReturnDriverId) cleanedUpdateData.previousReturnDriverId = bookingData.previousReturnDriverId;
          if (bookingData.previousVehicleId) cleanedUpdateData.previousVehicleId = bookingData.previousVehicleId;
          if (bookingData.previousReturnVehicleId) cleanedUpdateData.previousReturnVehicleId = bookingData.previousReturnVehicleId;
        } else {
          if (!cleanedUpdateData.driverId) delete cleanedUpdateData.driverId;
          if (!cleanedUpdateData.vehicleId) delete cleanedUpdateData.vehicleId;
        }
        if (cleanedUpdateData.allocatedTime === undefined) delete cleanedUpdateData.allocatedTime;
        
        // Ensure required fields are preserved from original booking
        if (!cleanedUpdateData.pickupLocation && editingBooking.pickupLocation) {
          cleanedUpdateData.pickupLocation = editingBooking.pickupLocation;
        }
        if (!cleanedUpdateData.pickupTime && editingBooking.pickupTime) {
          cleanedUpdateData.pickupTime = editingBooking.pickupTime;
        }
        if (!cleanedUpdateData.hirerName && editingBooking.hirerName) {
          cleanedUpdateData.hirerName = editingBooking.hirerName;
        }
        if (!cleanedUpdateData.hirerPhone && editingBooking.hirerPhone) {
          cleanedUpdateData.hirerPhone = editingBooking.hirerPhone;
        }
        if (!cleanedUpdateData.destination && editingBooking.destination) {
          cleanedUpdateData.destination = editingBooking.destination;
        }
        if (!cleanedUpdateData.bookingMethod && editingBooking.bookingMethod) {
          cleanedUpdateData.bookingMethod = editingBooking.bookingMethod;
        }

        console.log('📝 Updating booking:', bookingId);
        console.log('📝 Update data:', cleanedUpdateData);
        let fareNote = '';
        let confirmNote = '';
        const needsPhoneAcceptance = Boolean(editingBooking.quoteIssuedVersion)
          && bookingData.status === 'confirmed'
          && editingBooking.quoteAcceptedVersion !== editingBooking.quoteIssuedVersion;
        if (needsPhoneAcceptance) {
          delete cleanedUpdateData.status;
          delete cleanedUpdateData.adminStatus;
          delete cleanedUpdateData.customerStatus;
        }
        await runTransaction(db, async transaction => {
          const ref = doc(db, 'bookings', bookingId);
          const latest = await transaction.get(ref);
          if (!latest.exists()) throw new Error('This booking no longer exists.');
          const current = latest.data() || {};
          const expectedRevision = Number((editingBooking as { revision?: number }).revision || 0);
          const storedRevision = Number(current.revision || 0);
          if (storedRevision !== expectedRevision) {
            throw new Error('This booking was saved in another session. Your edits are still on this screen. Reload the saved booking, then apply your changes again.');
          }
          const safeUpdate = { ...cleanedUpdateData, revision: storedRevision + 1 };
          if (current.quoteIssuedVersion) {
            for (const key of ['depositRequired', 'depositAmount', 'depositStatus', 'paymentStatus', 'paymentMethod']) delete safeUpdate[key];
            if (safeUpdate.actualFare !== undefined && Number(safeUpdate.actualFare) !== Number(current.actualFare)) {
              delete safeUpdate.actualFare;
              fareNote = 'Other details were saved. Use Save draft or Send quote to change the agreed fare on a quote that was already sent.';
            } else {
              delete safeUpdate.actualFare;
            }
            if (safeUpdate.status === 'confirmed') {
              const accepted = current.quoteAcceptedVersion === current.quoteIssuedVersion;
              const required = Number(current.issuedQuote?.amountRequestedPence || current.amountRequestedPence || 0);
              const advance = (current.issuedQuote?.paymentRequirement || current.paymentRequirement) === 'advance';
              const paidEnough = !advance || (required > 0 && Number(current.amountReceivedPence || 0) >= required);
              if (!accepted || !paidEnough) {
                delete safeUpdate.status;
                delete safeUpdate.adminStatus;
                delete safeUpdate.customerStatus;
                confirmNote = !accepted
                  ? 'The other details were saved. This booking was not confirmed. Set the status to Confirmed and save again so the customer acceptance is recorded.'
                  : 'The other details were saved. The customer acceptance is recorded. Record the required payment in Quote and payment before this booking can be confirmed.';
              }
            }
          }
          delete safeUpdate.createdAt;
          delete safeUpdate.confirmedAt;
          delete safeUpdate.completedAt;
          if (!formData.enquiryAt && current?.enquiryAt) safeUpdate.enquiryAt = deleteField();
          if (!reportedSource && current?.customerReportedSource) safeUpdate.customerReportedSource = deleteField();
          if (current?.websiteEnquiryRef) safeUpdate.websiteEnquiryRef = current.websiteEnquiryRef;
          const previousStatus = String(current?.status || '');
          if (safeUpdate.status && safeUpdate.status !== previousStatus) {
            if (['confirmed', 'allocated', 'completed'].includes(String(safeUpdate.status)) && !current?.confirmedAt) {
              safeUpdate.confirmedAt = serverTimestamp();
            }
            if (safeUpdate.status === 'completed' && !current?.completedAt) {
              safeUpdate.completedAt = serverTimestamp();
            }
          }
          if (cancellingSavedBooking) keepStoredItinerary(safeUpdate, current);
          if (!formData.pickupPlace) safeUpdate.pickupPlace = deleteField();
          if (!formData.destinationPlace) safeUpdate.destinationPlace = deleteField();
          transaction.update(ref, safeUpdate);
        });
        if (needsPhoneAcceptance && !confirmNote) {
          try {
            const reason = window.prompt('Record why staff are confirming this booking.');
            if (!reason || reason.trim().length < 3) {
              confirmNote = 'The other details were saved. This booking was not confirmed because no staff confirmation reason was recorded.';
            } else {
            const recordManualAcceptance = httpsCallable(functions, 'recordManualAcceptance');
            const res = await recordManualAcceptance({ bookingId, reason: reason.trim() });
            const data = res.data as { status?: string; substatus?: string };
            if (data.substatus === 'awaiting_payment' || data.status !== 'confirmed') {
              confirmNote = 'The other details were saved and the customer acceptance is recorded. Record the required payment in Quote and payment before this booking can be confirmed.';
            }
            }
          } catch (acceptError) {
            confirmNote = `The other details were saved. This booking was not confirmed. ${getCallableErrorMessage(acceptError)}`;
          }
        }
        if (confirmNote) setFormData((prev) => ({ ...prev, status: originalStatus as ExtendedBooking['status'] }));
        if (fareNote || confirmNote) window.alert([fareNote, confirmNote].filter(Boolean).join('\n\n'));
        console.log('✅ Booking updated successfully:', bookingId);
        const depositSource = {
          ...editingBooking,
          depositRequired: editingBooking.depositRequired === true || formData.depositRequired === true,
          depositAmount: formData.depositAmount || editingBooking.depositAmount,
          depositStatus:
            formData.depositStatus === 'paid' || editingBooking.depositStatus === 'paid' ? 'paid' : (formData.depositStatus || editingBooking.depositStatus),
          amountReceivedPence: editingBooking.amountReceivedPence,
          paymentEntries: editingBooking.paymentEntries,
        };
        if (
          depositSource.depositRequired === true
          && depositSource.depositStatus === 'paid'
          && !paidDepositAlreadyRecorded(depositSource)
        ) {
          const depositPounds = Number(depositSource.depositAmount) || 0;
          if (depositPounds > 0) {
            try {
              const recordManualPayment = httpsCallable(functions, 'recordManualPayment');
              await recordManualPayment({
                bookingId,
                mode: 'add',
                amountPounds: depositPounds,
                method: formData.paymentMethod || editingBooking.paymentMethod || 'bank transfer',
                clientRequestId: `deposit-${bookingId}`,
                note: 'Deposit',
                expectedRevision: Number((editingBooking as { revision?: number }).revision || 0) + 1,
              });
            } catch (depositError) {
              console.error('Deposit payment recording failed after booking save:', depositError);
              window.alert(`Booking details were saved. The paid deposit still needs recording: ${getCallableErrorMessage(depositError)}`);
            }
          }
        }
      } else {
        const depositPayment = paidDepositPaymentFields(bookingData, bookingId, String(bookingData.paymentMethod || 'bank transfer'));
        if (depositPayment) Object.assign(bookingData, depositPayment);
        const createPayload: Record<string, unknown> = {};
        Object.entries(bookingData).forEach(([key, value]) => {
          if (value !== undefined && value !== null && key !== 'id') {
            createPayload[key] = value;
          }
        });
        createPayload.revision = 1;
        if (!createPayload.driverId) delete createPayload.driverId;
        if (!createPayload.vehicleId) delete createPayload.vehicleId;
        if (createPayload.allocatedTime === undefined) delete createPayload.allocatedTime;

        await setDoc(doc(db, 'bookings', bookingId), createPayload);
        console.log('✅ Booking created:', bookingId);
      }

      onSubmit && onSubmit({ ...bookingData, id: bookingId });
      onClose();
    } catch (err: any) {
      console.error('❌ Error saving booking:', err);
      const errorMessage = err?.message || err?.code || 'Unknown error';
      console.error('Full error details:', {
        message: err?.message,
        code: err?.code,
        stack: err?.stack,
        bookingId,
        isCustomerBooking: !!(editingBooking?.uid || (formData as any)?.uid),
      });
      if (String(errorMessage).includes('saved in another session')) {
        alert(errorMessage);
        return;
      }
      alert(
        `Error saving booking: ${errorMessage}\n\nIf this says permission-denied, deploy the updated Firestore rules (firestore.rules) from the project root.`
      );
    }
  };

  const undoLeg = async (leg: 'outbound' | 'return') => {
    if (!editingBooking?.id || undoBusy) return;
    const decision = reopenCompletedLeg(editingBooking, leg);
    if (!decision.ok) {
      window.alert(decision.error);
      return;
    }
    const legName = leg === 'return' ? 'return' : 'outbound';
    if (!window.confirm(`Undo the ${legName} completion? The fare, payment, route, driver and vehicle stay as they are.`)) return;
    setUndoBusy(true);
    try {
      await runTransaction(db, async (transaction) => {
        const ref = doc(db, 'bookings', editingBooking.id);
        const latest = await transaction.get(ref);
        if (!latest.exists()) throw new Error('This booking no longer exists.');
        const current = latest.data() || {};
        const expected = Number((editingBooking as { revision?: number }).revision || 0);
        const stored = Number(current.revision || 0);
        if (stored !== expected) {
          throw new Error('The office saved this trip first. The status on this screen is unchanged. Reload and try again.');
        }
        const actor = auth.currentUser;
        transaction.update(ref, {
          ...decision.patch,
          revision: stored + 1,
          updatedAt: serverTimestamp(),
          [`${leg}CompletionUndoneAt`]: serverTimestamp(),
          [`${leg}CompletionUndoneByUid`]: actor?.uid || '',
        });
        transaction.set(doc(db, 'bookings', editingBooking.id, 'audit', `undo-${leg}-${stored + 1}`), {
          action: 'leg_completion_undone',
          leg,
          actorUid: actor?.uid || '',
          actorEmail: actor?.email || '',
          at: serverTimestamp(),
          previousStatus: decision.previousStatus,
          nextStatus: decision.nextStatus,
        });
      });
      window.alert('Completion undone.');
      onSubmit?.({ ...editingBooking, ...decision.patch, id: editingBooking.id });
    } catch (error) {
      window.alert(error instanceof Error ? error.message : 'Could not undo the completion. The status is unchanged. Try again.');
    } finally {
      setUndoBusy(false);
    }
  };

  if (!isOpen) return null;

  const isAccountMode =
    (!editingBooking && createMode === 'account')
    || formData.jobKind === 'account'
    || formData.paymentMethod === 'account';
  const showCreateChooser = !editingBooking && createMode === 'choose';

  const pickCreateMode = (mode: 'enquiry' | 'agreed' | 'account') => {
    setCreateMode(mode);
    setDirty(true);
    setFormData((prev) => {
      if (mode === 'enquiry') {
        return {
          ...prev,
          jobKind: 'enquiry',
          status: 'pending',
          paymentMethod: 'undecided',
          actualFare: '',
          depositRequired: false,
          depositAmount: '',
          depositStatus: 'not_required',
        };
      }
      if (mode === 'account') {
        return {
          ...prev,
          jobKind: 'account',
          status: 'confirmed',
          paymentMethod: 'account',
          depositRequired: false,
          depositAmount: '',
          depositStatus: 'not_required',
          invoiceStatus: prev.invoiceStatus || 'unbilled',
        };
      }
      return {
        ...prev,
        jobKind: 'agreed',
        status: 'confirmed',
      };
    });
  };

  const saveButtonLabel = (() => {
    if (editingBooking) return 'Save booking';
    if (createMode === 'enquiry' || formData.jobKind === 'enquiry') return 'Save enquiry';
    if (createMode === 'account' || formData.jobKind === 'account') return 'Save account job';
    if (createMode === 'agreed' || formData.jobKind === 'agreed') return 'Book agreed trip';
    return 'Save booking';
  })();

  const requestClose = () => {
    if (dirty && !window.confirm('You have unsaved changes. Close without saving?')) return;
    onClose();
  };

  const showSection = (id: string, focusSelector?: string) => {
    if (id === 'booking-section-more' || id === 'booking-section-allocation') {
      setMoreOptionsOpen(true);
      if (moreOptionsRef.current) moreOptionsRef.current.open = true;
    }
    window.setTimeout(() => {
      const section = document.getElementById(id);
      section?.scrollIntoView({ block: 'start' });
      if (focusSelector) {
        const field = document.querySelector(focusSelector) as HTMLElement | null;
        field?.focus();
      }
    }, 0);
  };

  const failValidation = (message: string, sectionId?: string, focusSelector?: string) => {
    setFormError(message);
    if (sectionId) showSection(sectionId, focusSelector);
  };
  const airportNotes = airportCollectionNotes({
    airportCollection: Boolean(formData.airportCollection),
    returnAirportCollection: Boolean(formData.returnAirportCollection),
    pickupLocation: formData.pickupLocation,
    destination: formData.destination,
    returnPickupLocation: formData.returnPickupLocation,
    returnDestination: formData.returnDestination,
    hasReturn: formData.bookingType === 'return',
  });
  const pickupWhen = (() => {
    const raw = String(formData.pickupTime || formData.dateTime || '');
    if (!raw) return '';
    const local = toDatetimeLocalValue(raw);
    const date = local ? new Date(fromDatetimeLocalValue(local)) : new Date(raw);
    if (Number.isNaN(date.getTime())) return raw.replace('T', ' ').slice(0, 16);
    return date.toLocaleString('en-GB', {
      timeZone: 'Europe/London',
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  })();
  const selectedVehicle = availableVehicles.find((vehicle) => vehicle.id === formData.vehicleId);
  const vehicleDateNotes = selectedVehicle
    ? ([['MOT', selectedVehicle.compliance?.motExpiry], ['insurance', selectedVehicle.compliance?.insuranceExpiry], ['PH licence', selectedVehicle.compliance?.phLicenceExpiry], ['road tax', selectedVehicle.compliance?.taxExpiry]] as const)
      .filter(([, value]) => getExpiryStatus(value) === 'expired')
      .map(([label]) => `Stored ${label} date needs review. This is the date on file.`)
    : [];

  return (
    <div
      className="modal-overlay booking-drawer"
      onClick={requestClose}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          requestClose();
        }
      }}
    >
      <div
        className="modal-content"
        role="dialog"
        aria-modal="true"
        aria-labelledby="booking-panel-title"
        ref={panelRef}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header booking-dialog-header">
          <button className="modal-close" type="button" onClick={requestClose} aria-label="Close booking">×</button>
          {editingBooking ? (
            <>
              <h3 className="modal-title" id="booking-panel-title">
                <span>{formData.pickupLocation || 'Pickup not set'}</span>
                <span className="booking-route-arrow" aria-hidden="true"> → </span>
                <span>{formData.destination || 'Destination not set'}</span>
              </h3>
              <p className="modal-subtitle">
                {[editingBooking.bookingNumber, pickupWhen].filter(Boolean).join(' · ')}
              </p>
              {String((editingBooking as { requestFollowUp?: string }).requestFollowUp || '') ? (
                <p className="modal-subtitle">{String((editingBooking as { requestFollowUp?: string }).requestFollowUp)}</p>
              ) : null}
            </>
          ) : (
            <>
              <h3 className="modal-title" id="booking-panel-title">
                {showCreateChooser ? 'New booking' : (
                  createMode === 'enquiry' ? 'New enquiry' : createMode === 'account' ? 'New account job' : 'New agreed booking'
                )}
              </h3>
              <p className="modal-subtitle">
                {showCreateChooser
                  ? 'Choose how to record this job'
                  : `${formData.pickupLocation || 'Pickup not set'} → ${formData.destination || 'Destination not set'}`}
              </p>
            </>
          )}
          {!showCreateChooser ? (
          <nav className="booking-section-nav" aria-label="Booking sections">
            <button type="button" onClick={() => showSection('booking-section-customer')}>Customer</button>
            <button type="button" onClick={() => showSection('booking-section-journey')}>Journey</button>
            <button type="button" onClick={() => showSection('booking-section-fare')}>Fare</button>
            <button type="button" onClick={() => showSection('booking-section-more')}>More options</button>
            {editingBooking ? <button type="button" onClick={() => showSection('booking-section-documents')}>Communications</button> : null}
            {editingBooking ? <button type="button" onClick={() => showSection('booking-section-history')}>History</button> : null}
          </nav>
          ) : null}
        </div>

        {showCreateChooser ? (
          <div className="modal-body">
            <section className="booking-panel" aria-label="Choose booking type">
              <h4 className="booking-panel__title">What are you recording?</h4>
              <div className="grid grid-cols-1 gap-3">
                <button
                  type="button"
                  className="btn btn-secondary text-left"
                  style={{ display: 'block', padding: '1rem', borderColor: '#b8956a' }}
                  onClick={() => pickCreateMode('enquiry')}
                >
                  <strong style={{ color: '#002147' }}>Enquiry</strong>
                  <span className="block text-sm text-gray-600 mt-1">Price or availability request. No confirmed fare yet.</span>
                </button>
                <button
                  type="button"
                  className="btn btn-secondary text-left"
                  style={{ display: 'block', padding: '1rem', borderColor: '#b8956a' }}
                  onClick={() => pickCreateMode('agreed')}
                >
                  <strong style={{ color: '#002147' }}>Agreed booking</strong>
                  <span className="block text-sm text-gray-600 mt-1">Customer has agreed the trip. You can change status later if needed.</span>
                </button>
                <button
                  type="button"
                  className="btn btn-secondary text-left"
                  style={{ display: 'block', padding: '1rem', borderColor: '#b8956a' }}
                  onClick={() => pickCreateMode('account')}
                >
                  <strong style={{ color: '#002147' }}>Account job</strong>
                  <span className="block text-sm text-gray-600 mt-1">Charge to a billing account. No deposit or payment request from this screen.</span>
                </button>
              </div>
            </section>
          </div>
        ) : null}

        <form onSubmit={handleSubmit} onChange={() => setDirty(true)} style={showCreateChooser ? { display: 'none' } : undefined}>
          <div className="modal-body">
            {customerSuggestions.length > 0 && (
              <datalist id="booking-past-customers">
                {customerSuggestions.map((c) => (
                  <option key={`${c.uid || c.email || c.phone}-${c.displayName}`} value={customerSuggestionLabel(c)} />
                ))}
              </datalist>
            )}

            <section id="booking-section-customer" className="booking-panel" aria-label="Customer">
            <h4 className="booking-panel__title">{isAccountMode ? 'Account and passenger' : 'Customer'}</h4>
            {!editingBooking && createMode !== 'choose' ? (
              <p className="text-xs text-gray-500 mb-3">
                {createMode === 'enquiry' ? 'Enquiry · pending until you agree the trip.' : null}
                {createMode === 'agreed' ? 'Agreed booking · starts as confirmed. Change status in More options if needed.' : null}
                {createMode === 'account' ? 'Account job · billed to the account, not an individual card or deposit.' : null}
                {' '}
                <button type="button" className="text-xs underline" style={{ color: '#002147' }} onClick={() => setCreateMode('choose')}>Change type</button>
              </p>
            ) : null}
            {isAccountMode ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Bill to invoice client *</label>
                  <select
                    value={formData.billingAccountId || ''}
                    onChange={(e) => applySavedInvoiceClient(e.target.value)}
                    required
                    className="form-input"
                  >
                    <option value="">Choose saved invoice client</option>
                    {savedInvoiceClients.map((client) => (
                      <option key={client.id} value={client.id}>
                        {client.name}
                        {client.invoicePrefix ? ` · ${client.invoicePrefix}` : ''}
                      </option>
                    ))}
                  </select>
                  {unmatchedLegacyName ? (
                    <p className="text-xs text-amber-800 mt-1">
                      Legacy account name on this booking: {unmatchedLegacyName}. Choose the matching saved client explicitly. Names are never merged automatically.
                    </p>
                  ) : (
                    <p className="text-xs text-gray-500 mt-1">
                      Saved clients come from Invoices. Passenger stays separate from the bill to customer.
                    </p>
                  )}
                  {editingBooking && (formData.invoiceStatus === 'invoiced' || formData.invoiceStatus === 'partial' || formData.invoiceReference) ? (
                    <p className="text-xs text-gray-700 mt-1">
                      Invoice state: {formData.invoiceStatus || 'unbilled'}
                      {formData.invoiceReference ? ` · ${formData.invoiceReference}` : ''}
                      . Payment status stays separate ({formData.paymentStatus || 'pending'}).
                    </p>
                  ) : null}
                  {savedInvoiceClients.length === 0 ? (
                    <p className="text-xs text-amber-800 mt-1">No saved invoice clients yet. Add EDUGUARD, DCRB or others under Invoices first.</p>
                  ) : null}
                  {billingAccountSuggestions.some((row) => row.source === 'booking') ? (
                    <p className="text-xs text-gray-500 mt-1">
                      Older account names still appear on past jobs until you link each one to a saved client from Billing.
                    </p>
                  ) : null}
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Passenger name</label>
                  <input
                    type="text"
                    value={formData.passengerName || ''}
                    onChange={(e) => setFormData({ ...formData, passengerName: e.target.value })}
                    className="form-input"
                    placeholder="Traveller if different from the account"
                  />
                </div>
              </div>
            ) : null}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{isAccountMode ? 'Contact name *' : 'Customer Name *'}</label>
                <input
                  type="text"
                  value={formData.hirerName}
                  onChange={(e) => setFormData({ ...formData, hirerName: e.target.value })}
                  onBlur={(e) => applyKnownCustomer(e.target.value)}
                  list={customerSuggestions.length > 0 ? 'booking-past-customers' : undefined}
                  autoComplete="off"
                  placeholder="Type or choose a past customer"
                  required
                  className="form-input"
                />
                {customerSuggestions.length > 0 && (
                  <p className="text-xs text-gray-500 mt-1">Choose the customer row that shows their email. That fills the phone, address and email, and puts the job on their account when they have one.</p>
                )}
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Phone Number *</label>
                <input
                  type="tel"
                  value={formData.hirerPhone}
                  onChange={(e) => setFormData({ ...formData, hirerPhone: e.target.value })}
                  required={!(editingBooking as { guestRequest?: boolean } | null)?.guestRequest}
                  className="form-input"
                  autoComplete="tel"
                />
              </div>
            </div>

            <div className="mb-4">
              <label className="block text-sm font-medium text-gray-700 mb-1">Customer email</label>
              <input
                id="booking-customer-email"
                type="email"
                value={formData.email || ''}
                onChange={(e) => setFormData({ ...formData, email: e.target.value, hirerEmail: e.target.value })}
                className="form-input"
                autoComplete="email"
                placeholder="name@example.com"
              />
              {(editingBooking as { guestRequest?: boolean } | null)?.guestRequest && !editingBooking?.uid ? (
                <p className="text-xs text-gray-500 mt-1">This is a guest website request. Saving it does not add it to a customer account. The customer can claim this request after creating an account with this email. You can quote and confirm it without an account. Leave the email blank if they only gave a phone number.</p>
              ) : (
                <p className="text-xs text-gray-500 mt-1">The job is added to this email. If it matches an existing account, they will see it when they sign in. A confirmation is emailed here when the job is confirmed.</p>
              )}
            </div>

            <div className="mb-0">
              <label className="block text-sm font-medium text-gray-700 mb-1">Customer address</label>
              <textarea
                value={formData.hirerAddress || ''}
                onChange={(e) => setFormData({ ...formData, hirerAddress: e.target.value })}
                rows={2}
                className="form-input"
                placeholder="Optional — filled automatically for known customers when available"
              />
            </div>
            </section>

            {locationDatalist.length > 0 && (
              <datalist id="booking-past-locations">
                {locationDatalist.map((loc) => (
                  <option key={loc} value={loc} />
                ))}
              </datalist>
            )}

            {(() => {
              const outbound = splitLocalDateTime(toDatetimeLocalValue(outboundScheduleSource(formData)));
              const ret = splitLocalDateTime(toDatetimeLocalValue(formData.returnPickupTime || ''));
              const setOutboundDateTime = (date: string, time: string) => {
                setFormData({ ...formData, pickupTime: combineLocalDateTime(date, time) });
              };
              const setReturnDateTime = (date: string, time: string) => {
                setFormData({ ...formData, returnPickupTime: combineLocalDateTime(date, time) });
              };
              return (
                <>
                  <section id="booking-section-journey" className="booking-panel booking-panel--journey">
                    <h4 className="booking-panel__title">
                      {formData.bookingType === 'return' ? 'Journey · Outbound' : 'Journey'}
                    </h4>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
                      <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1" htmlFor="booking-journey-type">Journey type</label>
                        <select id="booking-journey-type"
                          disabled={formData.journeyType === 'cotswolds'}
                          value={formData.bookingType === 'return' ? 'return' : 'one_way'}
                          onChange={(e) => {
                            const nextType = e.target.value === 'return' ? 'return' : 'one_way';
                            setFormData((prev) => ({
                              ...prev,
                              bookingType: nextType,
                              returnTrip: nextType === 'return',
                              returnPickupLocation:
                                nextType === 'return'
                                  ? (prev.returnPickupLocation || prev.destination)
                                  : prev.returnPickupLocation,
                              returnDestination:
                                nextType === 'return'
                                  ? (prev.returnDestination || prev.pickupLocation)
                                  : prev.returnDestination,
                            }));
                          }}
                          className="form-input"
                        >
                          <option value="one_way">One way</option>
                          <option value="return">Return</option>
                        </select>
                      </div>
                    </div>
                    <CotswoldsFields value={formData} vehicleType={formData.vehicleType} onChange={change => setFormData(previous => ({ ...previous, ...change }))} />
                    <JourneyAssistance formData={formData} setFormData={setFormData} />
                    <div className="flex flex-wrap gap-4 mb-3">
                      <label className="flex items-center gap-2 text-sm text-gray-800">
                        <input type="radio" name="outbound-schedule" checked={formData.pickupTimeToBeConfirmed !== true && !(formData.airportCollection && formData.collectionArrangement !== 'fixed_time')} onChange={() => setFormData({ ...formData, pickupTimeToBeConfirmed: false, collectionArrangement: formData.airportCollection ? 'fixed_time' : formData.collectionArrangement })} />
                        Fixed pickup time
                      </label>
                      <label className="flex items-center gap-2 text-sm text-gray-800">
                        <input type="radio" name="outbound-schedule" checked={formData.airportCollection === true && formData.collectionArrangement !== 'fixed_time'} onChange={() => setFormData(switchToFlightMonitoredOutbound(formData, outbound.date))} />
                        Flight-monitored airport collection
                      </label>
                      <label className="flex items-center gap-2 text-sm text-gray-800">
                        <input type="radio" name="outbound-schedule" checked={formData.pickupTimeToBeConfirmed === true && !(formData.airportCollection && formData.collectionArrangement !== 'fixed_time')} onChange={() => setFormData({ ...formData, pickupTimeToBeConfirmed: true, collectionArrangement: formData.airportCollection ? 'fixed_time' : formData.collectionArrangement })} />
                        Pickup time to be confirmed
                      </label>
                    </div>
                    {formData.pickupTimeToBeConfirmed === true && !(formData.airportCollection && formData.collectionArrangement !== 'fixed_time') ? (
                      <p className="text-sm text-gray-700 mb-3">For a pickup in Oxford, please give the driver at least 30 minutes&apos; notice. For pickups outside Oxford, contact the office to confirm the notice needed.</p>
                    ) : null}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
                      <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">Date *</label>
                        <input
                          type="date"
                          value={outbound.date || formData.arrivalDate || ''}
                          onChange={(e) => {
                            const flight = formData.airportCollection === true && formData.collectionArrangement !== 'fixed_time' && formData.collectionLocationKind !== 'hotel';
                            const flexible = formData.pickupTimeToBeConfirmed === true;
                            setFormData({
                              ...formData,
                              arrivalDate: e.target.value,
                              pickupTime: flight || flexible ? (outbound.time ? combineLocalDateTime(e.target.value, outbound.time) : '') : combineLocalDateTime(e.target.value, outbound.time || ''),
                            });
                          }}
                          required
                          className="form-input"
                        />
                      </div>
                      <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">{formData.airportCollection && formData.collectionArrangement !== 'fixed_time' ? 'Pickup time, if agreed' : 'Pickup time *'}</label>
                        <input
                          type="time"
                          value={isFlightMonitoredOutbound(formData) && !formData.pickupTime ? '' : outbound.time}
                          onChange={(e) => setOutboundDateTime(outbound.date || formData.arrivalDate || '', e.target.value)}
                          required={!(formData.airportCollection && formData.collectionArrangement !== 'fixed_time') && formData.pickupTimeToBeConfirmed !== true}
                          className="form-input"
                        />
                      </div>
                    </div>
                    <JourneyStopsEditor
                      addressesRequired={formData.status !== 'cancelled'}
                      placeSuggestions={placeSuggestionRows}
                      extraStopsIncluded={Boolean((formData as { extraStopsIncludedInFare?: boolean }).extraStopsIncludedInFare)}
                      onExtraStopsIncluded={(included) => setFormData((prev) => ({ ...prev, extraStopsIncludedInFare: included }))}
                      stops={formData.stops?.length ? formData.stops : normaliseStops(undefined, formData.pickupLocation, formData.destination || '')}
                      onChange={(stops) => {
                        const pickupLocation = stops[0]?.address || '';
                        const destination = stops[stops.length - 1]?.address || '';
                        if (!airportManualOverride && parseKnownTerminal(pickupLocation)) {
                          setTerminalUnlocked(false);
                        }
                        setFormData((prev) => {
                          const airportPatch = syncOutboundAirportFromAddresses(
                            pickupLocation,
                            destination,
                            prev,
                            { manualOverride: airportManualOverride }
                          );
                          return {
                            ...prev,
                            ...airportPatch,
                            stops,
                            pickupLocation,
                            destination,
                            pickupPlace: (stops[0]?.place as ExtendedBooking['pickupPlace']) || null,
                            destinationPlace: (stops[stops.length - 1]?.place as ExtendedBooking['destinationPlace']) || null,
                          };
                        });
                      }}
                    />
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-4">
                      <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">Vehicle category</label>
                        <select
                          value={formData.vehicleType || ''}
                          onChange={(e) => setFormData({
                            ...formData,
                            vehicleType: e.target.value,
                            executiveAvailability: e.target.value === 'executive'
                              ? ((formData as { executiveAvailability?: string }).executiveAvailability || 'awaiting_confirmation')
                              : '',
                          })}
                          className="form-input"
                        >
                          <option value="">Choose a category</option>
                          {VEHICLE_TYPE_OPTIONS.filter((opt) => ['standard', 'executive', '8_seater'].includes(opt.value)).map((opt) => (
                            <option key={opt.value} value={opt.value}>{opt.label}</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">Passengers</label>
                        <input className="form-input" inputMode="numeric" value={formData.passengers ?? ''} onChange={(e) => setFormData({ ...formData, passengers: e.target.value === '' ? undefined : Number(e.target.value) })} />
                      </div>
                      <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">Luggage</label>
                        <input className="form-input" inputMode="numeric" value={formData.luggage ?? ''} onChange={(e) => setFormData({ ...formData, luggage: e.target.value })} />
                      </div>
                    </div>
                    {formData.vehicleType === 'executive' ? (
                      <p className="text-sm text-gray-700 mb-3">Mercedes E Class or equivalent for Heathrow or Cotswolds trips. Availability must be confirmed.</p>
                    ) : null}
                    {(() => {
                      const outboundMode: AirportMode = formData.airportCollection
                        ? 'collection'
                        : formData.airportDropOff
                          ? 'dropoff'
                          : inferAirportMode(formData.pickupLocation, formData.destination);
                      const knownPickup = parseKnownTerminal(formData.pickupLocation);
                      const knownDest = parseKnownTerminal(formData.destination);
                      const knownForLabel = outboundMode === 'dropoff' ? knownDest : knownPickup;
                      const arrangement = formData.collectionLocationKind === 'hotel'
                        ? 'fixed_time'
                        : (formData.collectionArrangement || 'flight_monitored');
                      const terminalSuggestions = !knownPickup && outboundMode === 'collection'
                        ? terminalSuggestionsFor(formData.pickupLocation)
                        : [];
                      const applyOutboundMode = (mode: AirportMode) => {
                        setAirportManualOverride(true);
                        if (mode === 'none') {
                          setFormData({
                            ...formData,
                            airportCollection: false,
                            airportDropOff: false,
                            ...emptyAirportCollectionFields(),
                            collectionLocationKind: 'terminal',
                          });
                          return;
                        }
                        if (mode === 'dropoff') {
                          setFormData({
                            ...formData,
                            airportCollection: false,
                            airportDropOff: true,
                            ...emptyAirportCollectionFields(),
                            collectionLocationKind: 'terminal',
                          });
                          return;
                        }
                        const known = parseKnownTerminal(formData.pickupLocation);
                        setTerminalUnlocked(!known);
                        const nextArrangement = formData.collectionLocationKind === 'hotel'
                          ? 'fixed_time'
                          : (formData.collectionArrangement || 'flight_monitored');
                        const next = {
                          ...formData,
                          airportCollection: true,
                          airportDropOff: false,
                          terminal: known?.terminal || formData.terminal || '',
                          collectionLocation: known?.label || formData.collectionLocation || formData.pickupLocation || '',
                          collectionLocationKind: formData.collectionLocationKind === 'hotel' ? 'hotel' : 'terminal',
                          collectionArrangement: nextArrangement,
                        };
                        setFormData(nextArrangement === 'flight_monitored' ? switchToFlightMonitoredOutbound(next, outbound.date) : next);
                      };
                      return (
                        <div className="mb-4">
                          <p className="text-sm text-gray-800 mb-2">{airportModeLabel(outboundMode, knownForLabel)}</p>
                          <label className="block text-sm font-medium text-gray-700 mb-1">Airport</label>
                          <select
                            className="form-input mb-3"
                            value={outboundMode}
                            onChange={(e) => applyOutboundMode(e.target.value as AirportMode)}
                          >
                            <option value="none">No airport details</option>
                            <option value="dropoff">Airport drop off</option>
                            <option value="collection">Airport collection</option>
                          </select>
                          {outboundMode === 'dropoff' ? (
                            <p className="text-xs text-gray-600">Drop off only. Flight and waiting fields are not used.</p>
                          ) : null}
                          {outboundMode === 'collection' ? (
                            <>
                              <div className="mb-4">
                                {editingBooking && !formData.waitingPolicyVersion
                                  ? <p>{airportWaitingTextForBooking(editingBooking)} Existing agreed terms are retained.</p>
                                  : <CollectionChoices formData={formData} setFormData={setFormData} />}
                              </div>
                              {knownPickup && !terminalUnlocked ? (
                                <p className="text-sm text-gray-700 mb-3">
                                  Terminal: {knownPickup.terminal} (from address)
                                  {' '}
                                  <button type="button" className="underline text-xs" style={{ color: '#002147' }} onClick={() => setTerminalUnlocked(true)}>Edit</button>
                                </p>
                              ) : (
                                <div className="mb-3 max-w-xs">
                                  <label className="block text-sm font-medium text-gray-700 mb-1">Terminal</label>
                                  <input type="text" value={formData.terminal || ''} onChange={(e) => setFormData({ ...formData, terminal: e.target.value })} className="form-input" />
                                </div>
                              )}
                              {terminalSuggestions.length > 0 ? (
                                <div className="mb-3 flex flex-wrap gap-2">
                                  {terminalSuggestions.map((row) => (
                                    <button
                                      key={row.label}
                                      type="button"
                                      className="btn btn-secondary btn-sm"
                                      onClick={() => setFormData((prev) => {
                                        const stops = [...(prev.stops?.length ? prev.stops : normaliseStops(undefined, prev.pickupLocation, prev.destination || ''))];
                                        if (stops[0]) stops[0] = { ...stops[0], address: row.label, place: null };
                                        return {
                                          ...prev,
                                          stops,
                                          pickupLocation: row.label,
                                          terminal: row.terminal,
                                          collectionLocation: row.label,
                                          airportCollection: true,
                                          airportDropOff: false,
                                        };
                                      })}
                                    >
                                      {row.label}
                                    </button>
                                  ))}
                                </div>
                              ) : null}
                              {arrangement === 'flight_monitored' ? (
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-3">
                                  <div>
                                    <label className="block text-sm font-medium text-gray-700 mb-1">Flight number</label>
                                    <input type="text" value={formData.flightNumber || ''} onChange={(e) => setFormData({ ...formData, flightNumber: e.target.value })} className="form-input" placeholder="BA123" />
                                  </div>
                                  <div>
                                    <label className="block text-sm font-medium text-gray-700 mb-1">Scheduled arrival date</label>
                                    <input type="date" value={formData.arrivalDate || ''} onChange={(e) => setFormData({ ...formData, arrivalDate: e.target.value })} className="form-input" />
                                    <label className="block text-sm font-medium text-gray-700 mb-1 mt-2">Scheduled arrival time</label>
                                    <input type="time" value={formData.landingTime || ''} onChange={(e) => setFormData({ ...formData, landingTime: e.target.value })} className="form-input" />
                                    <p className="text-xs text-gray-600 mt-1">Scheduled arrival date can differ from the flight departure date on overnight flights. A fixed pickup time is only needed when one has been agreed.</p>
                                  </div>
                                </div>
                              ) : (
                                <p className="text-xs text-gray-600 mb-3">Fixed time collection uses the pickup time above. Add meeting instructions in the collection location if needed.</p>
                              )}
                            </>
                          ) : null}
                        </div>
                      );
                    })()}
                  </section>

                  {formData.bookingType === 'return' && (
                    <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 mb-6">
                      <div className="flex items-center mb-3">
                        <Clock className="w-5 h-5 text-blue-700 mr-2" />
                        <h4 className="text-md font-semibold text-blue-900">Return journey *</h4>
                      </div>
                      <div className="flex flex-wrap gap-4 mb-4">
                        <label className="flex items-center gap-2 text-sm text-gray-800">
                          <input type="radio" name="return-time-choice" checked={formData.openReturn !== true && !(formData.returnAirportCollection && formData.returnCollectionArrangement !== 'fixed_time')} onChange={() => setFormData({ ...formData, openReturn: false, returnCollectionArrangement: formData.returnAirportCollection ? 'fixed_time' : formData.returnCollectionArrangement })} />
                          Fixed pickup time
                        </label>
                        <label className="flex items-center gap-2 text-sm text-gray-800">
                          <input type="radio" name="return-time-choice" checked={formData.returnAirportCollection === true && formData.returnCollectionArrangement !== 'fixed_time'} onChange={() => setFormData({ ...formData, openReturn: false, returnAirportCollection: true, returnCollectionArrangement: 'flight_monitored', returnDate: formData.returnDate || ret.date, returnArrivalDate: formData.returnArrivalDate || formData.returnDate || ret.date, returnPickupTime: '' })} />
                          Flight-monitored airport collection
                        </label>
                        <label className="flex items-center gap-2 text-sm text-gray-800">
                          <input type="radio" name="return-time-choice" checked={formData.openReturn === true && !(formData.returnAirportCollection && formData.returnCollectionArrangement !== 'fixed_time')} onChange={() => setFormData({ ...formData, openReturn: true, returnDate: formData.returnDate || ret.date, returnPickupTime: '', returnCollectionArrangement: formData.returnAirportCollection ? 'fixed_time' : formData.returnCollectionArrangement })} />
                          Pickup time to be confirmed
                        </label>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
                        <div>
                          <label className="block text-sm font-medium text-gray-700 mb-1">Journey date *</label>
                          <input
                            type="date"
                            value={formData.returnDate || formData.returnArrivalDate || ret.date}
                            onChange={(e) => setFormData({ ...formData, returnDate: e.target.value, returnArrivalDate: formData.returnAirportCollection ? e.target.value : formData.returnArrivalDate, returnPickupTime: formData.openReturn || (formData.returnAirportCollection && formData.returnCollectionArrangement !== 'fixed_time') || !ret.time ? '' : combineLocalDateTime(e.target.value, ret.time) })}
                            required
                            className="form-input"
                          />
                        </div>
                        {formData.openReturn !== true && !(formData.returnAirportCollection && formData.returnCollectionArrangement !== 'fixed_time') ? (
                          <div>
                            <label className="block text-sm font-medium text-gray-700 mb-1">Pickup time *</label>
                            <input
                              type="time"
                              value={ret.time}
                              onChange={(e) => setReturnDateTime(formData.returnDate || ret.date, e.target.value)}
                              required
                              className="form-input"
                            />
                          </div>
                        ) : (
                          <div>
                            <label className="block text-sm font-medium text-gray-700 mb-1">Pickup time, if agreed</label>
                            <input
                              type="time"
                              value={ret.time}
                              onChange={(e) => setFormData({ ...formData, returnPickupTime: e.target.value ? combineLocalDateTime(formData.returnDate || ret.date, e.target.value) : '' })}
                              className="form-input"
                            />
                          </div>
                        )}
                      </div>
                      {formData.returnAirportCollection === true && formData.returnCollectionArrangement !== 'fixed_time' ? (
                        <p className="text-sm text-blue-900 mb-3">Flight-monitored collection. The journey date, flight number and scheduled arrival are required. A fixed pickup time is not required.</p>
                      ) : null}
                      {formData.openReturn === true && !(formData.returnAirportCollection && formData.returnCollectionArrangement !== 'fixed_time') ? (
                        <>
                          <p className="text-sm text-blue-900 mb-3">{OPEN_RETURN_NOTICE}</p>
                          <label className="block text-sm font-medium text-gray-700 mb-1">Notice note, optional</label>
                          <input className="form-input mb-4" value={formData.returnNoticeNote || ''} placeholder="Customer will contact the driver when ready" onChange={(e) => setFormData({ ...formData, returnNoticeNote: e.target.value })} />
                        </>
                      ) : null}
                      <JourneyStopsEditor
                        addressesRequired={formData.status !== 'cancelled' && formData.returnStatus !== 'cancelled'}
                        placeSuggestions={placeSuggestionRows}
                        extraStopsIncluded={Boolean((formData as { returnExtraStopsIncludedInFare?: boolean }).returnExtraStopsIncludedInFare)}
                        onExtraStopsIncluded={(included) => setFormData((prev) => ({ ...prev, returnExtraStopsIncludedInFare: included }))}
                        stops={formData.returnStops?.length ? formData.returnStops : normaliseStops(undefined, formData.returnPickupLocation || '', formData.returnDestination || '')}
                        onChange={(stops) => {
                          const returnPickupLocation = stops[0]?.address || '';
                          const returnDestination = stops[stops.length - 1]?.address || '';
                          if (!returnAirportManualOverride && parseKnownTerminal(returnPickupLocation)) {
                            setReturnTerminalUnlocked(false);
                          }
                          setFormData((prev) => {
                            const airportPatch = syncReturnAirportFromAddresses(
                              returnPickupLocation,
                              returnDestination,
                              prev,
                              { manualOverride: returnAirportManualOverride }
                            ) as Partial<ExtendedBooking>;
                            return {
                              ...prev,
                              ...airportPatch,
                              returnStops: stops,
                              returnPickupLocation,
                              returnDestination,
                            };
                          });
                        }}
                      />
                      {(() => {
                        const returnMode: AirportMode = formData.returnAirportCollection
                          ? 'collection'
                          : formData.returnAirportDropOff
                            ? 'dropoff'
                            : inferAirportMode(formData.returnPickupLocation, formData.returnDestination);
                        const knownPickup = parseKnownTerminal(formData.returnPickupLocation);
                        const knownDest = parseKnownTerminal(formData.returnDestination);
                        const knownForLabel = returnMode === 'dropoff' ? knownDest : knownPickup;
                        const arrangement = formData.returnCollectionLocationKind === 'hotel'
                          ? 'fixed_time'
                          : (formData.returnCollectionArrangement || 'flight_monitored');
                        const terminalSuggestions = !knownPickup && returnMode === 'collection'
                          ? terminalSuggestionsFor(formData.returnPickupLocation)
                          : [];
                        const applyReturnMode = (mode: AirportMode) => {
                          setReturnAirportManualOverride(true);
                          if (mode === 'none') {
                            setFormData({
                              ...formData,
                              returnAirportCollection: false,
                              returnAirportDropOff: false,
                              returnTerminal: '',
                              returnFlightNumber: '',
                              returnLandingTime: '',
                              returnCollectionLocation: '',
                              returnCollectionArrangement: 'flight_monitored',
                              returnArrivalDate: '',
                              returnFixedTimeAcknowledged: false,
                              returnCollectionLocationKind: 'terminal',
                            });
                            return;
                          }
                          if (mode === 'dropoff') {
                            setFormData({
                              ...formData,
                              returnAirportCollection: false,
                              returnAirportDropOff: true,
                              returnTerminal: '',
                              returnFlightNumber: '',
                              returnLandingTime: '',
                              returnCollectionLocation: '',
                              returnCollectionArrangement: 'flight_monitored',
                              returnArrivalDate: '',
                              returnFixedTimeAcknowledged: false,
                              returnCollectionLocationKind: 'terminal',
                            });
                            return;
                          }
                          const known = parseKnownTerminal(formData.returnPickupLocation);
                          setReturnTerminalUnlocked(!known);
                          setFormData({
                            ...formData,
                            returnAirportCollection: true,
                            returnAirportDropOff: false,
                            returnTerminal: known?.terminal || formData.returnTerminal || '',
                            returnCollectionLocation: known?.label || formData.returnCollectionLocation || formData.returnPickupLocation || '',
                            returnCollectionLocationKind: formData.returnCollectionLocationKind === 'hotel' ? 'hotel' : 'terminal',
                            returnCollectionArrangement: formData.returnCollectionArrangement || 'flight_monitored',
                          });
                        };
                        return (
                          <div className="mt-4">
                            <p className="text-sm text-gray-800 mb-2">{airportModeLabel(returnMode, knownForLabel)}</p>
                            <label className="block text-sm font-medium text-gray-700 mb-1">Arrival airport</label>
                            <select
                              className="form-input mb-3"
                              value={returnMode}
                              onChange={(e) => applyReturnMode(e.target.value as AirportMode)}
                            >
                              <option value="none">No airport details</option>
                              <option value="dropoff">Airport drop off</option>
                              <option value="collection">Airport collection</option>
                            </select>
                            {returnMode === 'dropoff' ? (
                              <p className="text-xs text-gray-600">Return drop off only. Flight and waiting fields are not used.</p>
                            ) : null}
                            {returnMode === 'collection' ? (
                              <>
                                <div className="mb-4">
                                  {editingBooking && !formData.waitingPolicyVersion
                                    ? <p>Existing return waiting terms are retained.</p>
                                    : <CollectionChoices formData={formData} setFormData={setFormData} prefix="return" />}
                                </div>
                                {knownPickup && !returnTerminalUnlocked ? (
                                  <p className="text-sm text-gray-700 mb-3">
                                    Terminal: {knownPickup.terminal} (from address)
                                    {' '}
                                    <button type="button" className="underline text-xs" style={{ color: '#002147' }} onClick={() => setReturnTerminalUnlocked(true)}>Edit</button>
                                  </p>
                                ) : (
                                  <div className="mb-3 max-w-xs">
                                    <label className="block text-sm font-medium text-gray-700 mb-1">Terminal</label>
                                    <input type="text" value={formData.returnTerminal || ''} onChange={(e) => setFormData({ ...formData, returnTerminal: e.target.value })} className="form-input" />
                                  </div>
                                )}
                                {terminalSuggestions.length > 0 ? (
                                  <div className="mb-3 flex flex-wrap gap-2">
                                    {terminalSuggestions.map((row) => (
                                      <button
                                        key={`return-${row.label}`}
                                        type="button"
                                        className="btn btn-secondary btn-sm"
                                        onClick={() => setFormData((prev) => {
                                          const stops = [...(prev.returnStops?.length ? prev.returnStops : normaliseStops(undefined, prev.returnPickupLocation || '', prev.returnDestination || ''))];
                                          if (stops[0]) stops[0] = { ...stops[0], address: row.label, place: null };
                                          return {
                                            ...prev,
                                            returnStops: stops,
                                            returnPickupLocation: row.label,
                                            returnTerminal: row.terminal,
                                            returnCollectionLocation: row.label,
                                            returnAirportCollection: true,
                                            returnAirportDropOff: false,
                                          };
                                        })}
                                      >
                                        {row.label}
                                      </button>
                                    ))}
                                  </div>
                                ) : null}
                                {arrangement === 'flight_monitored' ? (
                                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                    <div>
                                      <label className="block text-sm font-medium text-gray-700 mb-1">Flight number</label>
                                      <input type="text" value={formData.returnFlightNumber || ''} onChange={(e) => setFormData({ ...formData, returnFlightNumber: e.target.value })} className="form-input" />
                                    </div>
                                    <div>
                                      <label className="block text-sm font-medium text-gray-700 mb-1">Scheduled arrival date</label>
                                      <input type="date" value={formData.returnArrivalDate || formData.returnDate || ''} onChange={(e) => setFormData({ ...formData, returnArrivalDate: e.target.value, returnDate: formData.returnDate || e.target.value })} className="form-input" />
                                      <label className="block text-sm font-medium text-gray-700 mb-1 mt-2">Scheduled arrival time</label>
                                      <input type="time" value={formData.returnLandingTime || ''} onChange={(e) => setFormData({ ...formData, returnLandingTime: e.target.value })} className="form-input" />
                                    </div>
                                  </div>
                                ) : (
                                  <p className="text-xs text-gray-600">Fixed time collection uses the return pickup time. Add meeting instructions in the collection location if needed.</p>
                                )}
                              </>
                            ) : null}
                          </div>
                        );
                      })()}
                    </div>
                  )}
                </>
              );
            })()}

            {(formData.airportCollection || formData.returnAirportCollection) && (
              <AirportWaitingAdminNote />
            )}
            {airportNotes.map((note) => <p key={note} className="text-sm text-amber-800 mb-2">{note}</p>)}
            {(formData.flightDetailsToFollow || formData.returnFlightDetailsToFollow || ((formData.airportCollection && formData.collectionArrangement !== 'fixed_time' && !formData.flightNumber) || (formData.returnAirportCollection && formData.returnCollectionArrangement !== 'fixed_time' && !formData.returnFlightNumber))) ? (
              <label className="flex items-start gap-2 text-sm text-amber-900 mb-4">
                <input type="checkbox" checked={(formData as { flightDetailsException?: boolean }).flightDetailsException === true} onChange={(e) => setFormData({ ...formData, flightDetailsException: e.target.checked } as typeof formData)} />
                Office exception: confirm this booking while flight details are still to follow.
              </label>
            ) : null}

            <details
              id="booking-section-more"
              className="booking-panel booking-panel--more mb-6"
              ref={moreOptionsRef}
              open={moreOptionsOpen}
              onToggle={(e) => setMoreOptionsOpen((e.target as HTMLDetailsElement).open)}
            >
              <summary className="booking-panel__title" style={{ cursor: 'pointer' }}>More options</summary>
            <div className="mb-4 mt-3">
              <label className="block text-sm font-medium text-gray-700 mb-1">Recorded booking time</label>
              <input type="datetime-local" value={formData.dateTime} onChange={(e) => setFormData({ ...formData, dateTime: e.target.value })} className="form-input" />
            </div>
            <div className="mb-4">
              <label className="block text-sm font-medium text-gray-700 mb-1">Booking source</label>
              <select
                value={formData.bookingMethod}
                onChange={(e) => setFormData({ ...formData, bookingMethod: e.target.value as any })}
                className="form-input"
              >
                <option value="telephone">Telephone</option>
                <option value="in person">In Person</option>
                <option value="internet">Internet</option>
              </select>
            </div>
            <div className="mb-4">
              <label className="block text-sm font-medium text-gray-700 mb-1">Enquiry date and time</label>
              <input
                type="datetime-local"
                value={typeof formData.enquiryAt === "string" ? formData.enquiryAt : ""}
                onChange={(e) => setFormData({ ...formData, enquiryAt: e.target.value })}
                className="form-input"
              />
              <p className="text-xs text-gray-500 mt-1">When the customer first asked, if you know it. Leave this blank when you do not.</p>
            </div>
            <div className="mb-4">
              <label className="block text-sm font-medium text-gray-700 mb-1">How the customer said they heard about us</label>
              <select
                value={formData.customerReportedSource || ''}
                onChange={(e) => setFormData({ ...formData, customerReportedSource: e.target.value as ExtendedBooking['customerReportedSource'] })}
                className="form-input"
              >
                <option value="">Not recorded</option>
                <option value="google_advert">Google Ads</option>
                <option value="google_search">Google search</option>
                <option value="recommendation">Recommendation</option>
                <option value="repeat">Repeat customer</option>
                <option value="other">Other</option>
              </select>
              <p className="text-xs text-gray-500 mt-1">Use Google Ads for phone and WhatsApp bookings when the customer says they came from an ad. Automatic website attribution stays in place when a Google click is already stored.</p>
              {editingBooking?.websiteEnquiryRef ? <p className="text-xs text-gray-500 mt-1">Website reference: {editingBooking.websiteEnquiryRef}</p> : null}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6 mt-3">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Driver</label>
                <select
                  value={formData.driverId || ''}
                  onChange={(e) => setFormData({ ...formData, driverId: e.target.value })}
                  className="form-input"
                >
                  <option value="">Not assigned</option>
                  {activeDrivers.map(driver => (
                    <option key={driver.id} value={driver.id}>{driver.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Actual vehicle</label>
                <select
                  value={formData.vehicleId || ''}
                  onChange={(e) => setFormData({ ...formData, vehicleId: e.target.value })}
                  className="form-input"
                >
                  <option value="">Not assigned</option>
                  {availableVehicles.map(vehicle => (
                    <option key={vehicle.id} value={vehicle.id}>{vehicle.registration}</option>
                  ))}
                </select>
                {vehicleDateNotes.map((note) => <p key={note} className="text-xs text-amber-800 mt-1">{note}</p>)}
              </div>
              {hasTimedReturn({ ...formData, returnPickupTime: formData.openReturn ? '' : formData.returnPickupTime }) ? (
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Return driver</label>
                  <select
                    value={formData.returnDriverId || ''}
                    onChange={(e) => setFormData({ ...formData, returnDriverId: e.target.value })}
                    className="form-input"
                  >
                    <option value="">Driver not confirmed</option>
                    {activeDrivers.map(driver => (
                      <option key={`return-${driver.id}`} value={driver.id}>{driver.name}</option>
                    ))}
                  </select>
                  <label className="block text-sm font-medium text-gray-700 mb-1 mt-3">Return status</label>
                  <select
                    value={formData.returnStatus || ''}
                    onChange={(e) => setFormData({ ...formData, returnStatus: e.target.value as ExtendedBooking['returnStatus'] })}
                    className="form-input"
                  >
                    <option value="">Not recorded</option>
                    <option value="confirmed">Confirmed</option>
                    <option value="allocated">Allocated</option>
                    <option value="needs_review">Needs review</option>
                    <option value="completed">Completed</option>
                    <option value="cancelled">Cancelled</option>
                  </select>
                  <p className="text-xs text-gray-500 mt-1">Completing the outbound does not complete the return. The fare stays on this booking.</p>
                  {editingBooking && proposedLegacyReturnCorrection(editingBooking) ? (
                    <p className="text-xs text-amber-700 mt-1">This return was not marked completed. Saving other details does not change the stored status until a return status is chosen.</p>
                  ) : null}
                </div>
              ) : null}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Status</label>
                <select
                  value={formData.status}
                  onChange={(e) => setFormData({ ...formData, status: e.target.value as any })}
                  className="form-input"
                >
                  <option value="pending">Pending</option>
                  <option value="awaiting_customer_confirmation">Awaiting customer acceptance</option>
                  <option value="customer_accepted">Customer accepted</option>
                  <option value="awaiting_deposit">Awaiting deposit</option>
                  <option value="quote_rejected">Quote declined</option>
                  <option value="confirmed">Confirmed</option>
                  <option value="allocated">Allocated</option>
                  <option value="completed">Completed</option>
                  <option value="cancelled">Cancelled</option>
                  <option value="disputed">Disputed</option>
                  <option value="no_show">No show</option>
                </select>
                {editingBooking?.id && editingBooking.outboundStatus === 'completed' ? (
                  <>
                    {(editingBooking as { outboundPaymentOutcome?: string }).outboundPaymentOutcome ? (
                      <p className="mt-2 text-sm text-gray-600">Outbound payment outcome: {String((editingBooking as { outboundPaymentOutcome?: string }).outboundPaymentOutcome).replace(/_/g, ' ')}</p>
                    ) : null}
                    <button type="button" className="mt-2 w-full min-h-12 rounded border border-gray-300 px-3 py-2 text-sm" disabled={undoBusy} onClick={() => undoLeg('outbound')}>Undo outbound completion</button>
                  </>
                ) : null}
                {editingBooking?.id && editingBooking.returnStatus === 'completed' ? (
                  <>
                    {(editingBooking as { returnPaymentOutcome?: string }).returnPaymentOutcome ? (
                      <p className="mt-2 text-sm text-gray-600">Return payment outcome: {String((editingBooking as { returnPaymentOutcome?: string }).returnPaymentOutcome).replace(/_/g, ' ')}</p>
                    ) : null}
                    <button type="button" className="mt-2 w-full min-h-12 rounded border border-gray-300 px-3 py-2 text-sm" disabled={undoBusy} onClick={() => undoLeg('return')}>Undo return completion</button>
                  </>
                ) : null}
                <p className="text-sm text-gray-600 mt-1">Confirmed records that the customer accepted, including by phone.</p>
                {editingBooking ? dispatchWarnings(editingBooking as any).map((warning) => (
                  <p key={warning} className="text-sm mt-1" style={{ color: "#9a3412", fontWeight: 600 }}>{warning}</p>
                )) : null}
                {editingBooking && dispatchBlockReason(editingBooking as any) ? (
                  <button type="button" className="mt-2 w-full min-h-12 rounded border border-gray-300 px-3 py-2 text-sm" onClick={async () => {
                    const reason = window.prompt("Record why driver allocation is allowed while a requirement is outstanding.");
                    if (!reason || reason.trim().length < 3) return;
                    try {
                      await httpsCallable(functions, "recordDispatchOverride")({ bookingId: editingBooking.id, reason: reason.trim() });
                      window.alert("Override recorded. Driver allocation can proceed after you reload this booking.");
                    } catch (err) {
                      window.alert(getCallableErrorMessage(err));
                    }
                  }}>Record dispatch override</button>
                ) : null}
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Subcontract operator</label>
                <input
                  type="text"
                  value={formData.subContract || ''}
                  onChange={(e) => setFormData({ ...formData, subContract: e.target.value })}
                  className="form-input"
                />
                <label className="block text-sm font-medium text-gray-700 mb-1 mt-3">Agreed supplier cost (£)</label>
                <input
                  type="number"
                  step="0.01"
                  value={(formData as { supplierCostPence?: number }).supplierCostPence ? ((formData as { supplierCostPence?: number }).supplierCostPence || 0) / 100 : ''}
                  onChange={(e) => setFormData({ ...formData, supplierCostPence: e.target.value === '' ? 0 : Math.round(Number(e.target.value) * 100) } as ExtendedBooking)}
                  className="form-input"
                />
                <label className="block text-sm font-medium text-gray-700 mb-1 mt-3">Supplier reference</label>
                <input
                  type="text"
                  value={(formData as { subcontractReference?: string }).subcontractReference || ''}
                  onChange={(e) => setFormData({ ...formData, subcontractReference: e.target.value } as ExtendedBooking)}
                  className="form-input"
                />
                <label className="flex items-center gap-2 text-sm text-gray-800 mt-3">
                  <input type="checkbox" checked={Boolean((formData as { subcontractAccepted?: boolean }).subcontractAccepted)} onChange={(e) => setFormData({ ...formData, subcontractAccepted: e.target.checked } as ExtendedBooking)} />
                  Supplier accepted
                </label>
              </div>
              <div className="md:col-span-2">
                <label className="block text-sm font-medium text-gray-700 mb-1">Pickup and driver instructions</label>
                <textarea value={formData.notes || ''} onChange={(e) => setFormData({ ...formData, notes: e.target.value })} rows={3} className="form-input" />
              </div>
            </div>
            </details>

            <section id="booking-section-fare" className="booking-panel booking-panel--fare">
              <h4 className="booking-panel__title">Fare</h4>
              {isAccountMode ? (
                <>
                  <p className="text-sm text-gray-800 mb-3">Account job. Fare is optional here. Quotes, deposits and payment requests are not used for account billing.</p>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">Agreed fare (£), optional</label>
                      <input
                        type="number"
                        step="0.01"
                        value={formData.actualFare || ''}
                        onChange={(e) => setFormData({ ...formData, actualFare: e.target.value })}
                        className="form-input"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">Payment method</label>
                      <input className="form-input" value="Account" disabled />
                    </div>
                  </div>
                </>
              ) : editingBooking?.id ? (
                <QuoteEditor
                  bookingId={editingBooking.id}
                  form={{
                    actualFare: String(formData.actualFare || ''),
                    vehicleType: formData.vehicleType || '',
                    paymentMethod: formData.paymentMethod || 'cash',
                    depositRequired: formData.depositRequired === true,
                    depositAmount: String(formData.depositAmount || ''),
                    pickupLocation: formData.pickupLocation || '',
                    destination: formData.destination || '',
                    pickupTime: formData.pickupTime || formData.dateTime || '',
                    bookingType: formData.bookingType || 'one_way',
                    returnPickupLocation: formData.returnPickupLocation || '',
                    returnDestination: formData.returnDestination || '',
                    returnPickupTime: formData.returnPickupTime || '',
                    passengers: (formData as { passengers?: number }).passengers,
                    status: formData.status,
                  }}
                  onChange={(patch) => setFormData((prev) => ({ ...prev, ...patch }) as ExtendedBooking)}
                  onWorkflowStatus={(status) => setFormData((prev) => ({ ...prev, status: status as ExtendedBooking['status'] }))}
                  completionBooking={{
                    ...formData,
                    id: editingBooking.id,
                    revision: editingBooking.revision,
                    paymentEntries: (editingBooking as { paymentEntries?: unknown }).paymentEntries || (formData as { paymentEntries?: unknown }).paymentEntries,
                    amountReceivedPence: (editingBooking as { amountReceivedPence?: number }).amountReceivedPence,
                  }}
                  seedBooking={String(editingBooking.id).startsWith('preview-') ? editingBooking : undefined}
                />
              ) : (
              <>
              <p className="text-sm text-gray-800 mb-3">
                {createMode === 'enquiry'
                  ? 'Leave the fare blank until a price is agreed.'
                  : `This agreed total covers ${formData.bookingType === 'return' ? 'both journeys.' : 'the one way journey.'}`}
              </p>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Actual Fare (£)</label>
                  <input
                    type="number"
                    step="0.01"
                    value={formData.actualFare || ''}
                    onChange={(e) => setFormData({ ...formData, actualFare: e.target.value })}
                    className="form-input"
                  />
                  <details className="text-xs text-gray-500 mt-1">
                    <summary>Fare guidance</summary>
                    {formData.vehicleType === 'executive' ? (
                      <p>Executive Heathrow fares are per vehicle, either direction. Oxford £150 one way or £290 return. Abingdon £165 or £320. Didcot, Bicester and Witney £170 or £330. Other areas are an individual fixed quote. Other airports are not available. The fare stays a proposal until availability is accepted. Do not change a fare that has already been agreed.</p>
                    ) : (
                      <p>Published airport prices are for Oxford only. Quote Abingdon, Kidlington, Witney, Bicester, Didcot and other towns separately. Do not change a fare that has already been agreed.</p>
                    )}
                  </details>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Payment Method</label>
                  <select
                    value={formData.paymentMethod || 'cash'}
                    onChange={(e) => setFormData({ ...formData, paymentMethod: e.target.value as any })}
                    className="form-input"
                  >
                    {paymentMethods.map(method => (
                      <option key={method.value} value={method.value}>{method.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Payment Status</label>
                  <select
                    value={formData.paymentStatus || 'pending'}
                    onChange={(e) => setFormData({ ...formData, paymentStatus: e.target.value as any })}
                    className="form-input"
                  >
                    <option value="pending">Unpaid</option>
                    <option value="partial">Part paid</option>
                    <option value="paid">Paid</option>
                    <option value="refunded">Refunded</option>
                  </select>
                </div>
              </div>
              {isBankTransferMethod(formData.paymentMethod) && formData.paymentStatus !== 'paid' && (
                <div className="mb-4 p-3 rounded-md border border-amber-300 bg-amber-50 text-sm text-gray-800 leading-relaxed">
                  <div className="font-semibold text-gray-900 mb-1">Bank transfer details (shown on customer PDF)</div>
                  <div>{SPIRES_BANK_DETAILS.accountName}</div>
                  <div>Sort code: {SPIRES_BANK_DETAILS.sortCode}</div>
                  <div>Account: {SPIRES_BANK_DETAILS.accountNumber}</div>
                  <div className="mt-1 text-gray-600">Customer should use the booking number as the payment reference.</div>
                </div>
              )}

              {createMode !== 'enquiry' ? (
                <>
              <label className="block text-sm font-medium text-gray-700 mb-1">Shift4 payment link, optional</label>
              <input className="form-input mb-4" value={(formData as { paymentLinkUrl?: string }).paymentLinkUrl || ''} placeholder="https://" onChange={(e) => setFormData({ ...formData, paymentLinkUrl: e.target.value } as ExtendedBooking)} />
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-4">
                {formData.vehicleType === 'executive' && (
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Executive availability</label>
                  <select
                    value={(formData as { executiveAvailability?: string }).executiveAvailability || 'awaiting_confirmation'}
                    onChange={(e) => setFormData({ ...formData, executiveAvailability: e.target.value } as ExtendedBooking)}
                    className="form-input"
                  >
                    <option value="awaiting_confirmation">Awaiting availability confirmation</option>
                    <option value="accepted">Accepted</option>
                  </select>
                  <p className="text-xs text-gray-500 mt-1">
                    {(formData as { executiveFareStatus?: string }).executiveFareStatus === 'quote_required'
                      ? 'No published Executive fare. Quote this journey individually after acceptance.'
                      : (formData as { proposedFarePounds?: number }).proposedFarePounds
                        ? `Published fare £${Number((formData as { proposedFarePounds?: number }).proposedFarePounds).toFixed(0)}. Not agreed until you accept availability.`
                        : 'A request until you accept availability. Do not take payment before then.'}
                  </p>
                </div>
                )}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Deposit required?</label>
                  <select
                    value={formData.depositRequired ? 'yes' : 'no'}
                    onChange={(e) => {
                      const required = e.target.value === 'yes';
                      setFormData({
                        ...formData,
                        depositRequired: required,
                        depositStatus: required
                          ? (formData.depositStatus === 'paid' ? 'paid' : 'pending')
                          : 'not_required',
                        depositAmount: required ? formData.depositAmount : '',
                      });
                    }}
                    className="form-input"
                  >
                    <option value="no">No</option>
                    <option value="yes">Yes</option>
                  </select>
                </div>
                {formData.depositRequired && (
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Deposit status</label>
                    <select
                      value={formData.depositStatus === 'paid' ? 'paid' : 'pending'}
                      onChange={(e) => setFormData({ ...formData, depositStatus: e.target.value })}
                      className="form-input"
                  >
                      <option value="pending">Pending</option>
                      <option value="paid">Paid</option>
                    </select>
                  </div>
                )}
              </div>
              {formData.depositRequired && (
                <div className="mb-4 max-w-xs">
                  <label className="block text-sm font-medium text-gray-700 mb-1">Deposit amount (£)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={formData.depositAmount || ''}
                    onChange={(e) => setFormData({ ...formData, depositAmount: e.target.value })}
                    className="form-input"
                    placeholder="e.g. 50"
                  />
                </div>
              )}
                </>
              ) : null}
              </>
              )}

              {formData.bookingType === 'return' && !isAccountMode && (
                <div className="mb-4 p-3 rounded-md border border-gray-200 bg-white">
                  <div className="font-semibold text-gray-900 mb-1">Payment schedule (optional)</div>
                  <p className="text-xs text-gray-500 mb-3">
                    Leave blank if the booking is paid in full. If used, deposit + outbound + return should equal the total fare.
                  </p>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">Deposit</label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={formData.depositAmount || ''}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            depositAmount: e.target.value,
                            depositRequired: e.target.value !== '' ? true : formData.depositRequired,
                          })
                        }
                        className="form-input"
                        placeholder="e.g. 14"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">Due on outbound journey</label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={formData.dueOnOutbound || ''}
                        onChange={(e) => setFormData({ ...formData, dueOnOutbound: e.target.value })}
                        className="form-input"
                        placeholder="e.g. 120"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">Due on return journey</label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={formData.dueOnReturn || ''}
                        onChange={(e) => setFormData({ ...formData, dueOnReturn: e.target.value })}
                        className="form-input"
                        placeholder="e.g. 40"
                      />
                    </div>
                  </div>
                </div>
              )}

              {actualFareNum > 0 && (
                <div className="bg-white p-3 rounded border">
                  <div className="flex justify-between text-sm">
                    <span>Fare:</span>
                    <span className="font-semibold">£{actualFareNum.toFixed(2)}</span>
                  </div>
                  {totalExpenses > 0 && (
                    <div className="flex justify-between text-sm mt-1">
                      <span>Expenses:</span>
                      <span className="font-semibold text-red-600">-£{totalExpenses.toFixed(2)}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-sm mt-2 pt-2 border-t font-semibold">
                    <span>Net Income:</span>
                    <span className={netIncome >= 0 ? 'text-green-600' : 'text-red-600'}>
                      £{netIncome.toFixed(2)}
                    </span>
                  </div>
                </div>
              )}
            </section>

            {editingBooking ? <div className="booking-panel">
              <h4 className="booking-panel__title">Expenses</h4>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-2 mb-3">
                <select
                  value={newExpense.type}
                  onChange={(e) => setNewExpense({ ...newExpense, type: e.target.value as any })}
                  className="p-2 border rounded"
                >
                  {expenseTypes.map(type => (
                    <option key={type.value} value={type.value}>{type.label}</option>
                  ))}
                </select>
                <input
                  type="number"
                  step="0.01"
                  placeholder="Amount"
                  value={newExpense.amount}
                  onChange={(e) => setNewExpense({ ...newExpense, amount: e.target.value })}
                  className="p-2 border rounded"
                />
                <input
                  type="text"
                  placeholder="Description"
                  value={newExpense.description}
                  onChange={(e) => setNewExpense({ ...newExpense, description: e.target.value })}
                  className="p-2 border rounded"
                />
                <button
                  type="button"
                  onClick={addExpense}
                  className="bg-blue-600 text-white px-4 py-2 rounded hover:bg-blue-700 flex items-center justify-center"
                >
                  <Plus className="h-4 w-4 mr-1" /> Add
                </button>
              </div>
              {formData.expenses && formData.expenses.length > 0 && (
                <div className="space-y-2">
                  {formData.expenses.map((exp: TripExpense) => (
                    <div key={exp.id} className="bg-white p-2 rounded border flex justify-between items-center">
                      <span className="text-sm">{exp.type}: {exp.description} - £{exp.amount.toFixed(2)}</span>
                      <button
                        type="button"
                        onClick={() => removeExpense(exp.id)}
                        className="text-red-600 hover:text-red-800"
                      >
                        <Minus className="h-4 w-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div> : null}

            {editingBooking ? <section id="booking-section-history" className="booking-panel">
              <h4 className="booking-panel__title">History</h4>
              <p className="text-sm text-gray-600">Journey status {effectiveWorkflowStatus(editingBooking)}. Payment {editingBooking.paymentStatus || 'not recorded'}.</p>
              <BookingActivity booking={editingBooking as any} />
            </section> : null}

            {editingBooking ? <section id="booking-section-documents" className="booking-panel">
              <h4 className="booking-panel__title">Communications</h4>
              <p className="text-sm text-gray-600 mb-3">Quotes and payment requests are sent from Fare. The recipient is {formData.email || formData.hirerEmail || 'not recorded yet'}.</p>
              <button type="button" className="btn btn-secondary btn-sm mb-3" onClick={() => showSection('booking-section-fare')}>Open send quote</button>
              {editingBooking?.heardAbout ? (
                <p className="text-sm text-gray-700 mb-3">How they heard about us: {heardAboutText(editingBooking.heardAbout, editingBooking.heardAboutDetail)}. This is what the customer chose on the website form.</p>
              ) : null}
              {marketingAttributionSummary((editingBooking as any)?.marketingAttribution) ? (
                <p className="text-sm text-gray-700 mb-3">Website attribution: {marketingAttributionSummary((editingBooking as any)?.marketingAttribution)} This does not automatically mark the booking as Google Ads.</p>
              ) : null}
              {(editingBooking as any)?.websiteLandingPath ? (
                <p className="text-sm text-gray-700 mb-3">Form submitted from {(editingBooking as any).websiteLandingPath}.</p>
              ) : null}
            </section> : null}
            <TermsAcceptance booking={editingBooking || {}} />
          </div>

          <div className="modal-footer">
            {formError ? (
              <p className="text-sm" style={{ color: '#b91c1c', marginRight: 'auto' }}>{formError}</p>
            ) : null}
            {dirty ? <p className="text-sm" style={{ marginRight: 'auto' }}>Unsaved changes</p> : null}
            {!dirty && previewNote ? <p className="text-sm" style={{ marginRight: 'auto' }}>{previewNote}</p> : null}
            <button
              type="button"
              onClick={requestClose}
              className="btn btn-secondary"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn btn-primary"
            >
              {saveButtonLabel}
            </button>
          </div>
        </form>
        {showCreateChooser ? (
          <div className="modal-footer">
            <button type="button" onClick={requestClose} className="btn btn-secondary">Cancel</button>
          </div>
        ) : null}
      </div>
    </div>
  );
};

export default BookingModal;
