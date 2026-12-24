// types.ts - Put this in a separate file

/** Stored under `documents` on the driver; extra keys reserved for insurance, MOT, etc. */
export interface DriverDocuments {
  driverLicenceUrl?: string;
  privateHireLicenceUrl?: string;
  motDocumentUrl?: string;
  [key: string]: string | undefined;
}

export interface DriverLicensing {
  badgeNumber?: string;
  badgeExpiry?: string;
}

export interface DriverCompliance {
  dbsExpiry?: string;
  safeguardingExpiry?: string;
  /** Subscribed to the DBS Update Service (annual subscription — status checked online). */
  dbsUpdateService?: boolean;
}

export interface Driver {
  id?: string;
  name: string;
  licenseNumber: string;
  phoneNumber: string;
  email: string;
  active: boolean;
  licenseExpiry: string;
  address?: string;
  notes?: string;
  createdAt?: Date;
  updatedAt?: Date;
  licensing?: DriverLicensing;
  compliance?: DriverCompliance;
  documents?: DriverDocuments;
  /** When absent in Firestore, treat as false in UI. */
  isSchoolApproved?: boolean;
  /** Usual fleet vehicle. Bookings copy this at assignment time and keep their own vehicle afterwards. */
  defaultVehicleId?: string;
  /** Second vehicle this driver can use. Allocation asks which one when both are set. */
  secondaryVehicleId?: string;
  /** driver or pa. Missing means driver. */
  staffRole?: "driver" | "pa" | string;
}

export interface VehicleCompliance {
  motExpiry?: string;
  insuranceExpiry?: string;
  phLicenceExpiry?: string;
  taxExpiry?: string;
}

export interface Vehicle {
  id?: string;
  registration: string;
  make: string;
  model: string;
  year: string;
  color: string;
  available: boolean;
  notes?: string;
  seats?: number;
  compliance?: VehicleCompliance;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface TripExpense {
  id: number;
  type: 'fuel' | 'parking' | 'tolls' | 'airport' | 'maintenance' | 'cleaning' | 'driver' | 'other';
  amount: number;
  description: string;
}

export interface Booking {
  waitingPolicyVersion?: string;
  collectionArrangement?: string;
  collectionLocationKind?: string;
  additionalCharges?: Array<{ id: string; amountPence: number; reason: string }>;
  id?: string;
  bookingNumber: string;
  dateTime: string;
  hirerName: string;
  hirerAddress: string;
  hirerPhone: string;
  bookingMethod: 'telephone' | 'in person' | 'internet';
  pickupTime: string;
  pickupLocation: string;
  destination: string;
  pickupPlace?: { label: string; placeId?: string; postcode?: string; latitude?: number | null; longitude?: number | null; premise?: string } | null;
  stops?: { id: string; type: 'pickup' | 'dropoff'; address: string; notes?: string; place?: Record<string, unknown> | null }[];
  returnStops?: { id: string; type: 'pickup' | 'dropoff'; address: string; notes?: string; place?: Record<string, unknown> | null }[];
  extraStops?: boolean;
  openReturn?: boolean;
  returnDate?: string;
  returnNoticeNote?: string;
  destinationPlace?: { label: string; placeId?: string; postcode?: string; latitude?: number | null; longitude?: number | null; premise?: string } | null;
  flightNumber?: string;
  driverId?: string;
  /** Driver for the return leg. Empty means the return driver is not confirmed. */
  returnDriverId?: string;
  returnVehicleId?: string;
  vehicleId?: string;
  subContract?: string;
  status: 'pending' | 'awaiting_customer_confirmation' | 'customer_accepted' | 'awaiting_deposit' | 'quote_rejected' | 'confirmed' | 'allocated' | 'completed' | 'cancelled' | 'disputed' | 'no_show';
  /** Increments on every successful save. A stale screen cannot overwrite a newer save. */
  revision?: number;
  /** Workflow status shown to staff when it differs from the stored customer status. */
  adminStatus?: 'pending' | 'awaiting_customer_confirmation' | 'customer_accepted' | 'awaiting_deposit' | 'quote_rejected' | 'confirmed' | 'allocated' | 'completed' | 'cancelled' | 'disputed' | 'no_show';
  /** Set when the outbound is completed separately from the return. Missing on older records. */
  outboundStatus?: 'pending' | 'awaiting_customer_confirmation' | 'awaiting_deposit' | 'quote_rejected' | 'confirmed' | 'allocated' | 'completed' | 'cancelled' | 'needs_review' | 'disputed' | 'no_show';
  /** Set when the return is confirmed separately from the outbound. Missing means it still follows the booking status. */
  returnStatus?: 'pending' | 'awaiting_customer_confirmation' | 'awaiting_deposit' | 'quote_rejected' | 'confirmed' | 'allocated' | 'completed' | 'cancelled' | 'needs_review' | 'disputed' | 'no_show';
  quoteAcceptanceSubstatus?: '' | 'awaiting_payment';
  quoteRejectedVersion?: number;
  quoteRejectedAt?: string;
  quoteRejectedBy?: string;
  notes?: string;
  allocatedTime?: string;
  actualFare?: number;
  paymentMethod?: 'cash' | 'card' | 'bank transfer' | 'account' | 'tbc' | 'undecided';
  /** enquiry | agreed | account — account jobs bill to a saved invoice client. */
  jobKind?: 'enquiry' | 'agreed' | 'account';
  /** Saved invoice client id used to group bookings and invoices. */
  billingAccountId?: string;
  /** Display name for the billing account (may lag a rename of the saved client). */
  billingAccountName?: string;
  /** Traveller name when different from the billing account. */
  passengerName?: string;
  invoiceStatus?: 'unbilled' | 'invoiced' | 'partial';
  invoiceReference?: string;
  /** Vault invoice document id when issued through Invoices. */
  invoiceId?: string;
  /** Billable unit keys already linked to an issued invoice (booking id or bookingId:leg). */
  invoicedBillingKeys?: string[];
  invoiceLinks?: Array<{ key: string; invoiceId: string; invoiceNumber: string }>;
  amountReceivedPence?: number;
  amountRequestedPence?: number;
  outstandingPence?: number;
  quoteEmailStatus?: string;
  paymentLinkEmailStatus?: string;
  quoteIssuedVersion?: number;
  paymentStatus?: 'pending' | 'paid' | 'partial' | 'refunded';
  paymentEntries?: Array<{ clientRequestId?: string; mode?: string; kind?: string; amountPence?: number; paidOn?: string; at?: string; method?: string; note?: string }>;
  vehicleType?: 'standard' | '8_seater' | string;
  depositRequired?: boolean;
  depositAmount?: number;
  depositStatus?: 'not_required' | 'pending' | 'paid' | string;
  /** Same-booking return. Missing on older records = one_way. */
  bookingType?: 'one_way' | 'return';
  /** Outbound/primary leg is an airport collection (not merely an airport drop-off). */
  airportCollection?: boolean;
  returnPickupTime?: string;
  returnDateTime?: string;
  returnTrip?: boolean;
  returnPickupLocation?: string;
  returnDestination?: string;
  returnAirportCollection?: boolean;
  returnFlightNumber?: string;
  dueOnOutbound?: number;
  dueOnReturn?: number;
  expenses?: TripExpense[];
  createdAt?: Date;
  updatedAt?: Date;
  customerId?: string; // Firestore ID of the customer document
  /** Present on website / customer-app bookings. Family jobs omit this. */
  uid?: string;
  linkedAt?: Date; // Timestamp when booking was linked to customer
  linkedBy?: string; // Admin email/uid who linked the booking
  /** family = added from Family Job Manager. Website bookings omit this. */
  source?: 'family' | 'admin' | 'website' | string;
  createdByEmail?: string;
  createdByUid?: string;
  updatedByEmail?: string;
  updatedByUid?: string;
  cancelledAt?: string;
  cancelledByEmail?: string;
  cancelledByUid?: string;
  termsAccepted?: boolean;
  termsVersion?: string;
  termsAcceptedAt?: Date | string | { toDate?: () => Date; seconds?: number };
  acceptanceMethod?: string;
  termsAcceptanceRecordedAt?: Date | string | { toDate?: () => Date; seconds?: number };
  termsAcceptanceRecordedBy?: string;
  termsAcceptanceNote?: string;
  /** Answer from the website booking form. Missing when the customer left it blank. */
  heardAbout?: string;
  heardAboutDetail?: string;
  /** When the customer first enquired, if the office knows it. This is not the record creation time. */
  enquiryAt?: Date | string;
  /** Set once, when the booking first becomes confirmed, allocated or completed. */
  confirmedAt?: Date | string;
  /** Set once, when the booking first becomes completed. */
  completedAt?: Date | string;
  /** Opaque website reference from a WhatsApp prefill. Not a click id. */
  websiteEnquiryRef?: string;
  /** What the customer told the office. This is not tracked advertising. */
  customerReportedSource?: '' | 'google_advert' | 'google_search' | 'recommendation' | 'repeat' | 'other';
  /** Outbound leg is an airport drop off (not a collection). */
  airportDropOff?: boolean;
}

// Extended booking interface for form handling
export interface ExtendedBooking extends Omit<Booking, 'actualFare' | 'depositAmount' | 'dueOnOutbound' | 'dueOnReturn'> {
  collectionArrangement?: string;
  collectionLocationKind?: string;
  collectionLocation?: string;
  arrivalDate?: string;
  pickupTimeToBeConfirmed?: boolean;
  flightDetailsException?: boolean;
  flightDetailsToFollow?: boolean;
  returnFlightDetailsToFollow?: boolean;
  fixedTimeAcknowledged?: boolean;
  precedingFlight?: boolean;
  travellingIndependently?: boolean;
  assistanceRequested?: boolean;
  assistanceNote?: string;
  walkingAid?: boolean;
  wheelchairCarriage?: boolean;
  returnCollectionArrangement?: string;
  returnCollectionLocationKind?: string;
  returnCollectionLocation?: string;
  returnArrivalDate?: string;
  returnFixedTimeAcknowledged?: boolean;
  returnPrecedingFlight?: boolean;
  returnTravellingIndependently?: boolean;
  returnAssistanceRequested?: boolean;
  returnAssistanceNote?: string;
  returnWalkingAid?: boolean;
  returnWheelchairCarriage?: boolean;
  journeyType?: 'transfer' | 'cotswolds';
  hireHours?: string;
  hireItinerary?: string;
  timedHireAccepted?: boolean;
  timedHire?: { policyVersion?: string; startAt?: string; includedMinutes?: number; itinerary?: string; extraRatePounds?: number; extraIntervalMinutes?: number; acceptedAt?: string };
  actualFare?: number | string;
  // Customer booking fields (from customer app)
  uid?: string;
  email?: string;
  /** When set (e.g. admin-entered), used for emailing PDFs alongside `email`. */
  hirerEmail?: string;
  passengers?: number;
  luggage?: number | string;
  landingTime?: string;
  returnTerminal?: string;
  returnLandingTime?: string;
  paymentLinkUrl?: string;
  airportDropOff?: boolean;
  returnAirportDropOff?: boolean;
  jobKind?: 'enquiry' | 'agreed' | 'account';
  billingAccountId?: string;
  billingAccountName?: string;
  passengerName?: string;
  invoiceStatus?: 'unbilled' | 'invoiced' | 'partial';
  invoiceReference?: string;
  invoiceId?: string;
  invoicedBillingKeys?: string[];
  invoiceLinks?: Array<{ key: string; invoiceId: string; invoiceNumber: string }>;
  customerStatus?: 'pending' | 'awaiting_customer_confirmation' | 'customer_accepted' | 'awaiting_deposit' | 'quote_rejected' | 'confirmed' | 'allocated' | 'completed' | 'paid' | 'cancelled' | 'disputed' | 'no_show';
  returnTrip?: boolean;
  returnDateTime?: string;
  flightNumber?: string;
  terminal?: string;
  vehicleType?: 'standard' | '8_seater' | string;
  executiveAvailability?: string;
  depositRequired?: boolean;
  depositAmount?: number | string;
  depositStatus?: 'not_required' | 'pending' | 'paid' | string;
  bookingType?: 'one_way' | 'return';
  airportCollection?: boolean;
  returnPickupTime?: string;
  returnPickupLocation?: string;
  returnDestination?: string;
  returnAirportCollection?: boolean;
  returnFlightNumber?: string;
  dueOnOutbound?: number | string;
  dueOnReturn?: number | string;
}

// Customer interface (from customers collection)
export interface Customer {
  id: string; // Firestore document ID (user uid)
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  dateOfBirth?: string;
  addresses?: Array<{
    firstLine: string;
    postcode?: string;
    county?: string;
    nickname: string;
    createdAt?: Date;
  }>;
  createdAt?: Date;
  updatedAt?: Date;
}
