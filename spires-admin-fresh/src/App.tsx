import React, { useState, useEffect, useMemo } from 'react';
import { onAuthStateChanged, signOut, User } from 'firebase/auth';
import { doc, onSnapshot } from 'firebase/firestore';
import { auth, db } from './utils/firebase';

import { Driver, Vehicle, Booking, ExtendedBooking } from './types/types';
import { useDrivers, useVehicles, useBookings } from './hooks/useFirebase';
import { useBookingDesktopReminders } from './hooks/useBookingDesktopReminders';
import { usePendingBookingAlerts } from './hooks/usePendingBookingAlerts';
import { generateBookingConfirmationPDF } from './utils/pdfGenerator';
import { resolveCustomerDocument } from './generatedDocuments/documentType';
import { isPendingIncomingRequest } from './utils/bookingMapper';
import { countUpcomingWithinMs } from './utils/bookingSchedule';
import { buildCustomerSuggestionsFromBookings } from './utils/customerSuggestions';
import { buildBillingAccountSuggestions } from './utils/billingAccounts';
import type { AccountInvoiceDraftHandoff } from './utils/accountBilling';
import { loadGeneralInvoiceVault } from './utils/generalInvoiceStorage';
import type { SavedInvoiceClient } from './utils/generalInvoiceTypes';
import { isAdminEmail } from './utils/staffAccess';
import Login from './components/Login';
import Header from './components/Header';
import Navigation from './components/Navigation';
import Dashboard from './components/Dashboard';
import Drivers from './components/Drivers';
import Vehicles from './components/Vehicles';
import Bookings from './components/Bookings';
import LinkBookings from './components/LinkBookings';
import SchoolRegister from './components/SchoolRegister';
import FollowUps from './components/FollowUps';
import Customers from './components/Customers';
import AccountTrips from './components/AccountTrips';
import CompanyPlacesSettings from './components/CompanyPlacesSettings';
import SchoolInvoices from './components/SchoolInvoices';
import GeneralInvoices from './components/GeneralInvoices';
import SpiresShareAdmin from './components/SpiresShareAdmin';
import AdvertisingResults from './components/AdvertisingResults';
import BusinessReports from './components/BusinessReports';
import CustomerCommunications from './components/CustomerCommunications';
import Loading from './components/Loading';
import DriverModal from './components/DriverModal';
import VehicleModal from './components/VehicleModal';
import BookingModal from './components/BookingModal';
import BookingDialogPreview from './components/BookingDialogPreview';
import ReturnJourneyPreview from './components/ReturnJourneyPreview';
import ReportingPreview from './components/ReportingPreview';
import {
  companyPlaceSuggestionLabel,
  loadCompanyPlaces,
  type CompanyPlace,
} from './utils/companyPlaces';
import './styles.css';
import { navigation } from './utils/constants';

const DESKTOP_REMINDERS_KEY = 'spires_admin_desktop_reminders';
const UPCOMING_SOON_MS = 48 * 60 * 60 * 1000;
const LAST_TAB_KEY = 'spires_admin_last_tab';
const PAGE_TITLES: Record<string, string> = {
  dashboard: 'Today',
  bookings: 'Bookings',
  customers: 'Customers',
  'follow-ups': 'Customer follow-ups',
  'booking-health': 'Booking health',
  'account-trips': 'Billing',
  fleet: 'Fleet',
  drivers: 'Fleet',
  vehicles: 'Fleet',
  invoices: 'Invoices',
  'school-runs': 'School runs',
  'school-invoices': 'School invoices',
  'spires-share': 'Spires Share',
  'link-bookings': 'Link bookings',
  'company-places': 'Company places',
  reports: 'Business reports',
  advertising: 'Advertising results',
  communications: 'Offers and Messages',
};

function initialAdminTab(): string {
  if (typeof window === 'undefined') return 'dashboard';
  const saved = sessionStorage.getItem(LAST_TAB_KEY);
  if (saved === 'drivers' || saved === 'vehicles') return 'fleet';
  return navigation.find(item => item.id === saved)?.id || 'dashboard';
}

const App: React.FC = () => {
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [activeTab, setActiveTab] = useState(initialAdminTab);
  const [shortcut, setShortcut] = useState<'upcoming' | 'enquiries' | null>(null);
  const openQueue = (queue: 'upcoming' | 'enquiries') => {
    setShortcut(queue);
    setActiveTab(queue === 'upcoming' ? 'bookings' : 'dashboard');
    window.scrollTo(0, 0);
  };
  const consumeShortcut = React.useCallback(() => setShortcut(null), []);
  const [navOpen, setNavOpen] = useState(false);
  const [desktopRemindersEnabled, setDesktopRemindersEnabled] = useState(() =>
    typeof window !== 'undefined' && localStorage.getItem(DESKTOP_REMINDERS_KEY) === 'true'
  );
  const [advertisingStartedOn, setAdvertisingStartedOn] = useState<string | null>(null);
  const [advertisingStartConfirmed, setAdvertisingStartConfirmed] = useState(false);
  const [headerNow, setHeaderNow] = useState(() => new Date());
  const [companyPlaces, setCompanyPlaces] = useState<CompanyPlace[]>([]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setAuthLoading(false);
    });
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (!user || !isAdminEmail(user.email)) {
      setAdvertisingStartedOn(null);
      setAdvertisingStartConfirmed(false);
      return undefined;
    }
    return onSnapshot(doc(db, 'marketingSpendSettings', 'manual'), (snapshot) => {
      const data = snapshot.data();
      const started = data?.advertisingStartedOn;
      const recorded = typeof started === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(started) ? started : null;
      setAdvertisingStartedOn(recorded);
      setAdvertisingStartConfirmed(recorded !== null && data?.advertisingStartConfirmed === true);
    }, () => {
      setAdvertisingStartedOn(null);
      setAdvertisingStartConfirmed(false);
    });
  }, [user]);

  useEffect(() => {
    const id = window.setInterval(() => setHeaderNow(new Date()), 60 * 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    sessionStorage.setItem(LAST_TAB_KEY, activeTab);
    window.scrollTo(0, 0);
  }, [activeTab]);

  useEffect(() => {
    if (!user) {
      setCompanyPlaces([]);
      return undefined;
    }
    let cancelled = false;
    loadCompanyPlaces()
      .then((places) => {
        if (!cancelled) setCompanyPlaces(places);
      })
      .catch(() => {
        if (!cancelled) setCompanyPlaces([]);
      });
    return () => {
      cancelled = true;
    };
  }, [user]);

  const driversHook = useDrivers();
  const vehiclesHook = useVehicles();
  const bookingsHook = useBookings();
  const bookingLocationSuggestions = useMemo(() => {
    const seen = new Set<string>();
    for (const b of bookingsHook.bookings) {
      const pickup = (b.pickupLocation || '').trim();
      const dest = (b.destination || '').trim();
      if (pickup.length > 0) seen.add(pickup);
      if (dest.length > 0) seen.add(dest);
    }
    return Array.from(seen).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  }, [bookingsHook.bookings]);

  const placeSuggestions = useMemo(
    () =>
      companyPlaces.map((place) => ({
        id: place.id,
        label: companyPlaceSuggestionLabel(place),
      })),
    [companyPlaces]
  );

  const customerSuggestions = useMemo(
    () => buildCustomerSuggestionsFromBookings(bookingsHook.bookings),
    [bookingsHook.bookings]
  );

  const [invoiceClients, setInvoiceClients] = useState<SavedInvoiceClient[]>([]);
  useEffect(() => {
    let cancelled = false;
    loadGeneralInvoiceVault()
      .then((vault) => {
        if (!cancelled) setInvoiceClients(vault.clients || []);
      })
      .catch(() => {
        if (!cancelled) setInvoiceClients([]);
      });
    return () => {
      cancelled = true;
    };
  }, [user]);

  const billingAccountSuggestions = useMemo(
    () => buildBillingAccountSuggestions(bookingsHook.bookings, invoiceClients),
    [bookingsHook.bookings, invoiceClients]
  );

  const upcomingSoonCount = useMemo(
    () => countUpcomingWithinMs(bookingsHook.bookings, headerNow, UPCOMING_SOON_MS),
    [bookingsHook.bookings, headerNow]
  );
  useBookingDesktopReminders(desktopRemindersEnabled, bookingsHook.bookings);
  usePendingBookingAlerts(true, bookingsHook.bookings);

  const [showDriverModal, setShowDriverModal] = useState(false);
  const [showVehicleModal, setShowVehicleModal] = useState(false);
  const [showBookingModal, setShowBookingModal] = useState(false);
  const [editingItem, setEditingItem] = useState<any>(null);
  const [bookingModalInitialDraft, setBookingModalInitialDraft] = useState<Partial<ExtendedBooking> | null>(null);
  const [invoiceDraftFromBilling, setInvoiceDraftFromBilling] = useState<AccountInvoiceDraftHandoff | null>(null);

  const handleLogout = async () => {
    try {
      await signOut(auth);
    } catch (error) {
      console.error('Error signing out:', error);
    }
  };

  if (
    process.env.NODE_ENV === 'development' &&
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('returnPreview') === '1'
  ) {
    return <ReturnJourneyPreview />;
  }

  if (
    process.env.NODE_ENV === 'development' &&
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('reportingPreview') === '1'
  ) {
    return <ReportingPreview />;
  }

  if (
    process.env.NODE_ENV === 'development' &&
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('bookingPreview') === '1'
  ) {
    return <BookingDialogPreview />;
  }

  if (authLoading) {
    return <Loading />;
  }

  if (!user) {
    return <Login onLoginSuccess={() => {}} />;
  }

  const page = navigation.find(item => item.id === activeTab);
  const currentPage = page && (!page.adminOnly || isAdminEmail(user.email)) ? activeTab : 'dashboard';
  const activeDrivers = driversHook.getActiveDrivers();
  const availableVehicles = vehiclesHook.getAvailableVehicles();
  const todaysBookings = bookingsHook.getTodaysBookings();
  
  // Count pending customer bookings that need review
  const pendingCustomerBookings = bookingsHook.bookings.filter(
    booking => isPendingIncomingRequest(booking)
  );
  const pendingCustomerBookingsCount = pendingCustomerBookings.length;

  const handleDesktopRemindersChange = async (enabled: boolean) => {
    if (enabled && typeof Notification !== 'undefined') {
      if (Notification.permission === 'denied') {
        window.alert(
          'Notifications are blocked for this site. Enable them in your browser settings if you want desktop reminders.'
        );
        return;
      }
      if (Notification.permission === 'default') {
        const permission = await Notification.requestPermission();
        if (permission !== 'granted') {
          window.alert('Notifications were not enabled. You can try again from the dashboard at any time.');
          return;
        }
      }
    }
    setDesktopRemindersEnabled(enabled);
    localStorage.setItem(DESKTOP_REMINDERS_KEY, enabled ? 'true' : 'false');
  };

  const handleAddDriver = async (driver: Omit<Driver, 'id' | 'createdAt'>) => {
    try {
      await driversHook.addDriver(driver);
      setShowDriverModal(false);
      setEditingItem(null);
    } catch (error) {
      alert('Failed to add driver');
    }
  };

  const handleEditDriver = (driver: Driver) => {
    setEditingItem(driver);
    setShowDriverModal(true);
  };

  const handleUpdateDriver = async (driver: Omit<Driver, 'id' | 'createdAt'>) => {
    try {
      await driversHook.updateDriver(editingItem.id!, driver);
      setShowDriverModal(false);
      setEditingItem(null);
    } catch (error) {
      alert('Failed to update driver');
    }
  };

  const handleDeleteDriver = async (id: string, name: string) => {
    if (window.confirm(`Delete ${name}?`)) {
      try {
        await driversHook.deleteDriver(id);
      } catch (error) {
        alert('Failed to delete driver');
      }
    }
  };

  const handleAddVehicle = async (vehicle: Omit<Vehicle, 'id' | 'createdAt'>) => {
    try {
      await vehiclesHook.addVehicle(vehicle);
      setShowVehicleModal(false);
      setEditingItem(null);
    } catch (error) {
      alert('Failed to add vehicle');
    }
  };

  const handleEditVehicle = (vehicle: Vehicle) => {
    setEditingItem(vehicle);
    setShowVehicleModal(true);
  };

  const handleUpdateVehicle = async (vehicle: Partial<Vehicle>) => {
    try {
      await vehiclesHook.updateVehicle(editingItem.id!, vehicle);
      setShowVehicleModal(false);
      setEditingItem(null);
    } catch (error) {
      alert('Failed to update vehicle');
    }
  };

  const handleDeleteVehicle = async (id: string, registration: string) => {
    if (window.confirm(`Delete ${registration}?`)) {
      try {
        await vehiclesHook.deleteVehicle(id);
      } catch (error) {
        alert('Failed to delete vehicle');
      }
    }
  };

  const handleAddBooking = async (booking: any) => {
    try {
      // BookingModal already persisted new bookings via setDoc(bookings/{id})
      if (booking?.id) {
        setShowBookingModal(false);
        setEditingItem(null);
        return;
      }
      await bookingsHook.addBooking({ ...booking, revision: 1 });
      setShowBookingModal(false);
      setEditingItem(null);
    } catch (error) {
      alert('Failed to add booking');
    }
  };

  const handleEditBooking = (booking: Booking) => {
    setBookingModalInitialDraft(null);
    setEditingItem(booking);
    setShowBookingModal(true);
  };

  const handleUpdateBooking = async (_booking: any) => {
    try {
      // BookingModal already persisted edits via updateDoc(bookings/{id})
      setShowBookingModal(false);
      setEditingItem(null);
    } catch (error) {
      alert('Failed to update booking');
    }
  };

  // NEW: For CSV Import - directly saves without opening modal
  const handleSaveBookingDirect = async (booking: any) => {
    try {
      if (booking.id) {
        await bookingsHook.updateBooking(booking.id, { ...booking, revision: Number(booking.revision || 0) + 1 });
      } else {
        await bookingsHook.addBooking({ ...booking, revision: 1 });
      }
    } catch (error) {
      console.error('Failed to save booking:', error);
      throw error;
    }
  };

  const handleDeleteBooking = async (id: string, bookingNumber: string) => {
    if (window.confirm(`Delete booking ${bookingNumber}?`)) {
      try {
        await bookingsHook.deleteBooking(id);
      } catch (error) {
        alert('Failed to delete booking');
      }
    }
  };

  const handleDuplicateBooking = (booking: Booking) => {
    setBookingModalInitialDraft(null);
    const duplicatedBooking = {
      ...booking,
      id: undefined,
      bookingNumber: `SP${Date.now()}`,
      hirerName: '',
      hirerPhone: '',
      dateTime: new Date().toISOString(),
      status: 'pending' as const,
      paymentStatus: 'pending' as const,
      termsAccepted: undefined,
      termsVersion: undefined,
      termsAcceptedAt: undefined,
      acceptanceMethod: undefined,
      termsAcceptanceRecordedAt: undefined,
      termsAcceptanceRecordedBy: undefined,
      termsAcceptanceNote: undefined,
    };
    setEditingItem(duplicatedBooking);
    setShowBookingModal(true);
  };

  const handleCreateReturnTrip = (booking: Booking) => {
    const dest = (booking.destination || '').trim();
    const pickup = (booking.pickupLocation || '').trim();
    const origPickup = new Date(booking.pickupTime || booking.dateTime || Date.now());
    const returnPickup = new Date(origPickup);
    returnPickup.setDate(returnPickup.getDate() + 1);
    setBookingModalInitialDraft(null);
    setEditingItem({
      ...booking,
      bookingType: 'return',
      returnTrip: true,
      returnPickupLocation: booking.returnPickupLocation || dest,
      returnDestination: booking.returnDestination || pickup,
      returnPickupTime: booking.returnPickupTime || returnPickup.toISOString(),
    });
    setShowBookingModal(true);
  };

  const handleGeneratePDF = (booking: Booking) => {
    const driver = driversHook.drivers.find(d => d.id === booking.driverId);
    const vehicle = vehiclesHook.vehicles.find(v => v.id === booking.vehicleId);
    const documentType = resolveCustomerDocument(booking).type;
    generateBookingConfirmationPDF(booking, driver, vehicle, documentType);
  };

  const openDriverModal = () => {
    setEditingItem(null);
    setShowDriverModal(true);
  };

  const openVehicleModal = () => {
    setEditingItem(null);
    setShowVehicleModal(true);
  };

  const openBookingModal = () => {
    setEditingItem(null);
    setBookingModalInitialDraft(null);
    setShowBookingModal(true);
  };

  const closeDriverModal = () => {
    setShowDriverModal(false);
    setEditingItem(null);
  };

  const closeVehicleModal = () => {
    setShowVehicleModal(false);
    setEditingItem(null);
  };

  const closeBookingModal = () => {
    setShowBookingModal(false);
    setEditingItem(null);
    setBookingModalInitialDraft(null);
  };

  if (driversHook.loading || vehiclesHook.loading || bookingsHook.loading) {
    return <Loading />;
  }

  const renderContent = () => {
    switch (currentPage) {
      case 'dashboard':
        return (
          <Dashboard
            showEnquiries={shortcut === "enquiries"} onShortcutHandled={consumeShortcut}
            activeDriversCount={activeDrivers.length}
            availableVehiclesCount={availableVehicles.length}
            totalBookings={bookingsHook.bookings.length}
            todaysBookingsCount={todaysBookings.length}
            pendingCustomerBookingsCount={pendingCustomerBookingsCount}
            bookings={bookingsHook.bookings}
            desktopRemindersEnabled={desktopRemindersEnabled}
            onDesktopRemindersChange={handleDesktopRemindersChange}
            showMarketingPerformance={isAdminEmail(user.email)}
            onOpenAdvertising={() => setActiveTab('advertising')}
            advertisingStartedOn={advertisingStartedOn}
            advertisingStartConfirmed={advertisingStartConfirmed}
            onOpenBooking={(booking) => {
              handleEditBooking(booking);
            }}
          />
        );
      case 'fleet':
      case 'drivers':
      case 'vehicles':
        return (
          <div className="space-y-8">
            <Drivers
              drivers={driversHook.drivers}
              vehicles={vehiclesHook.vehicles}
              onAddDriver={openDriverModal}
              onEditDriver={handleEditDriver}
              onDeleteDriver={handleDeleteDriver}
            />
            <Vehicles
              vehicles={vehiclesHook.vehicles}
              onAddVehicle={openVehicleModal}
              onEditVehicle={handleEditVehicle}
              onDeleteVehicle={handleDeleteVehicle}
            />
          </div>
        );
      case 'account-trips':
        return (
          <AccountTrips
            bookings={bookingsHook.bookings}
            onUpdateBooking={bookingsHook.updateBooking}
            onOpenBooking={(booking) => {
              handleEditBooking(booking);
            }}
            onCreateInvoiceDraft={(draft) => {
              setInvoiceDraftFromBilling(draft);
              setActiveTab('invoices');
            }}
          />
        );
      case 'company-places':
        return <CompanyPlacesSettings />;
      case 'bookings':
        return (
          <Bookings
            showUpcoming={shortcut === "upcoming"} onShortcutHandled={consumeShortcut}
            bookings={bookingsHook.bookings}
            drivers={driversHook.drivers}
            vehicles={vehiclesHook.vehicles}
            onAddBooking={openBookingModal}
            onEditBooking={handleEditBooking}
            onSaveBookingDirect={handleSaveBookingDirect}
            onDeleteBooking={handleDeleteBooking}
            onGeneratePDF={handleGeneratePDF}
            onDuplicateBooking={handleDuplicateBooking}
            onCreateReturnBooking={handleCreateReturnTrip}
          />
        );
      case 'follow-ups':
      case 'booking-health':
        return <FollowUps key={currentPage} bookings={bookingsHook.bookings} health={currentPage === 'booking-health'}
          stale={!!bookingsHook.bookingsError} open={handleEditBooking} />;
      case 'customers':
        return (
          <Customers
            bookings={bookingsHook.bookings}
            onUpdateBooking={bookingsHook.updateBooking}
            onOpenBookingEditor={(booking) => {
              handleEditBooking(booking);
              setActiveTab('bookings');
            }}
          />
        );
      case 'invoices':
        return (
          <GeneralInvoices
            bookings={bookingsHook.bookings}
            invoiceDraft={invoiceDraftFromBilling}
            onDraftConsumed={() => setInvoiceDraftFromBilling(null)}
          />
        );
      case 'school-runs':
        return <SchoolRegister drivers={driversHook.drivers} bookings={bookingsHook.bookings} stale={!!bookingsHook.bookingsError} />;
      case 'school-invoices':
        return <SchoolInvoices />;
      case 'spires-share':
        return <SpiresShareAdmin />;
      case 'link-bookings':
        return <LinkBookings />;
      case 'reports':
        return (
          <BusinessReports
            bookings={bookingsHook.bookings}
            drivers={driversHook.drivers}
            vehicles={vehiclesHook.vehicles}
            onOpenBooking={(booking) => handleEditBooking(booking)}
          />
        );
      case 'advertising':
        return (
          <AdvertisingResults
            bookings={bookingsHook.bookings}
            email={user.email}
            onOpenBooking={(bookingId) => {
              const booking = bookingsHook.bookings.find((row) => row.id === bookingId);
              if (booking) handleEditBooking(booking);
            }}
          />
        );
      case 'communications':
        return <CustomerCommunications />;
      default:
        return <div>Page not found</div>;
    }
  };

  return (
    <div className="admin-shell">
      <a className="office-skip" href="#office-content">Skip to content</a>
      <Navigation
        activeTab={currentPage}
        setActiveTab={setActiveTab}
        open={navOpen}
        onClose={() => setNavOpen(false)}
        isAdmin={isAdminEmail(user.email)}
      />
      <div className="admin-workspace">
      <Header
        pageTitle={PAGE_TITLES[currentPage] || 'Admin dashboard'}
        activeDriversCount={activeDrivers.length}
        availableVehiclesCount={availableVehicles.length}
        pendingCustomerBookingsCount={pendingCustomerBookingsCount}
        upcomingSoonCount={upcomingSoonCount}
        onLogout={handleLogout}
        onOpenMenu={() => setNavOpen(true)}
        menuOpen={navOpen}
        onNewBooking={openBookingModal}
        onViewJobs={() => openQueue("upcoming")}
        onViewRequests={() => openQueue("enquiries")}
      />
      <main className="admin-main" id="office-content" tabIndex={-1} data-page={currentPage}>
        {bookingsHook.bookingsError ? (
          <p className="bg-red-50 border border-red-200 text-red-800 p-3 rounded mb-4" role="alert">{bookingsHook.bookingsError}</p>
        ) : null}
        {renderContent()}
      </main>
      <footer className="admin-footer">
        Licensed private hire operator, Oxford City Council. Private hire operator number 55.
      </footer>
      </div>
      {showDriverModal && (<DriverModal isOpen={showDriverModal} onClose={closeDriverModal} onSubmit={editingItem ? handleUpdateDriver : handleAddDriver} editingDriver={editingItem} vehicles={vehiclesHook.vehicles} />)}
      {showVehicleModal && (<VehicleModal isOpen={showVehicleModal} onClose={closeVehicleModal} onSubmit={editingItem ? handleUpdateVehicle : handleAddVehicle} editingVehicle={editingItem} />)}
      {showBookingModal && (
        <BookingModal
          isOpen={showBookingModal}
          onClose={closeBookingModal}
          onSubmit={editingItem ? handleUpdateBooking : handleAddBooking}
          editingBooking={editingItem}
          activeDrivers={activeDrivers}
          availableVehicles={availableVehicles}
          locationSuggestions={bookingLocationSuggestions}
          placeSuggestions={placeSuggestions}
          customerSuggestions={customerSuggestions}
          billingAccountSuggestions={billingAccountSuggestions}
          savedInvoiceClients={invoiceClients}
          initialDraft={bookingModalInitialDraft}
        />
      )}
    </div>
  );
};

export default App;