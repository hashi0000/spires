import React, { useState, useEffect } from "react";
import { signOut } from "firebase/auth";
import { auth, db } from "./firebase";
import { collection, query, where, onSnapshot, orderBy, doc, getDoc } from "firebase/firestore";
import { useNavigate } from "react-router-dom";
import BookingForm from "./components/BookingForm";
import ShareHeathrow from "./components/ShareHeathrow";
import Profile from "./components/Profile";
import { generateBookingPDF } from "./pdfGenerator";
import { agreedFarePence, effectiveReceivedPence } from './generatedDocuments/paymentAmount';
import {
  SPIRES_BANK_DETAILS,
  formatPaymentMethodLabel,
  isBankTransferMethod,
} from "./bankDetails";
import { formatVehicleTypeLabel, vehicleClassExamples } from "./vehicleTypes";
import { airportWaitingTextForBooking } from "./airportWaitingPolicy";
import { formatLondon } from "./londonTime";
import { resolveCustomerDocument } from "./generatedDocuments/documentType";
import "./styles.css";

function portalPaymentRows(booking) {
  const farePence = agreedFarePence(booking);
  const paidPence = effectiveReceivedPence(booking);
  const fareRecorded = farePence > 0;
  const waived = booking.depositWaived === true || booking.depositStatus === "waived";
  const depositRequiredPence = !waived && booking.depositRequired === true ? Math.max(0, Math.round((Number(booking.depositAmount) || 0) * 100)) : 0;
  const depositReceivedPence = depositRequiredPence > 0 ? (booking.depositStatus === "paid" ? depositRequiredPence : Math.min(depositRequiredPence, paidPence)) : 0;
  const outstanding = fareRecorded ? Math.max(0, farePence - paidPence) : 0;
  const depositStillDue = Math.max(0, depositRequiredPence - depositReceivedPence);
  const money = (pence) => "£" + (Math.max(0, pence) / 100).toFixed(2);
  const fareLabel = fareRecorded ? money(farePence) : (["pending", "awaiting_customer_confirmation", "customer_accepted", "quote_rejected"].includes(String(booking.status || "")) ? "Awaiting Quotation" : "Fare Not Set");
  return [
    { label: "Total agreed fare", value: fareLabel },
    { label: "Deposit required", value: depositRequiredPence > 0 ? money(depositRequiredPence) : "No deposit required" },
    { label: "Deposit paid", value: money(depositReceivedPence) },
    { label: "Amount paid", value: money(paidPence) },
    { label: "Amount currently due", value: fareRecorded ? money(depositStillDue > 0 ? Math.min(outstanding, depositStillDue) : outstanding) : fareLabel },
    { label: "Balance due", value: fareRecorded ? money(outstanding) : fareLabel },
    { label: "Balance after required deposit", value: fareRecorded ? money(Math.max(0, outstanding - depositStillDue)) : fareLabel },
  ];
}

function portalJourneyStatus(booking) {
  const values = [booking.status, booking.adminStatus, booking.customerStatus].map((value) => String(value || ""));
  if (values.includes("cancelled")) return "cancelled";
  if (values.includes("disputed")) return "disputed";
  if (booking.status === "completed") return "completed";
  const hasReturn = booking.bookingType === "return" || booking.returnTrip === true;
  if (!hasReturn && booking.outboundStatus === "completed") return "completed";
  return String(booking.status || "pending").toLowerCase();
}

export default function Dashboard() {
  const [bookings, setBookings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showBookingForm, setShowBookingForm] = useState(() => {
    const vehicle = new URLSearchParams(window.location.search).get("vehicle");
    return vehicle === "executive" || vehicle === "standard" || vehicle === "8_seater";
  });
  const [portal, setPortal] = useState(() => new URLSearchParams(window.location.search).get("share") === "1" ? "share" : "hire");
  const [showProfile, setShowProfile] = useState(false);
  const [userName, setUserName] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [drivers, setDrivers] = useState({}); // Store drivers by ID
  const [vehicles, setVehicles] = useState({}); // Store vehicles by ID
  const navigate = useNavigate();

  useEffect(() => {
    const user = auth.currentUser;
    if (!user) {
      navigate("/");
      return;
    }

    // Get user's display name and extract first name
    const displayName = user.displayName;
    if (displayName) {
      // Extract first name (first word before space)
      const firstName = displayName.trim().split(" ")[0];
      setUserName(firstName);
    } else if (user.email) {
      // Fallback: Extract name from email (part before @)
      const emailName = user.email.split("@")[0];
      // Capitalize first letter
      const capitalizedName = emailName.charAt(0).toUpperCase() + emailName.slice(1).split(".")[0];
      setUserName(capitalizedName);
    }

    // Listen for all user's bookings in Firestore (not just pending)
    // Note: We filter by status, but customer app uses "pending"/"confirmed"/"paid"
    // The main workflow status is authoritative; customerStatus is a legacy fallback.
    let q;
    if (statusFilter === "all") {
      q = query(
        collection(db, "bookings"),
        where("uid", "==", user.uid),
        orderBy("createdAt", "desc")
      );
    } else {
      // Filter by status field (customer app uses this)
      q = query(
        collection(db, "bookings"),
        where("uid", "==", user.uid),
        where("status", "==", statusFilter),
        orderBy("createdAt", "desc")
      );
    }
    
    const unsubscribe = onSnapshot(
      q,
      async (snapshot) => {
        const bookingList = snapshot.docs.map((doc) => {
          const data = doc.data();
          // Keep the customer view aligned with the admin workflow.
          const customerStatus = data.status || data.adminStatus || data.customerStatus || "pending";
          return {
            id: doc.id,
            ...data,
            status: customerStatus, // Use customer status for display
          };
        });
        
        // Fetch driver and vehicle details for bookings that have them
        const driverIds = new Set();
        const vehicleIds = new Set();
        bookingList.forEach(booking => {
          if (booking.driverId) driverIds.add(booking.driverId);
          if (booking.vehicleId) vehicleIds.add(booking.vehicleId);
        });
        
        // Fetch all unique drivers
        const driversData = {};
        for (const driverId of driverIds) {
          try {
            const driverDoc = await getDoc(doc(db, "drivers", driverId));
            if (driverDoc.exists()) {
              driversData[driverId] = driverDoc.data();
            }
          } catch (err) {
            console.error(`Error fetching driver ${driverId}:`, err);
          }
        }
        
        // Fetch all unique vehicles
        const vehiclesData = {};
        for (const vehicleId of vehicleIds) {
          try {
            const vehicleDoc = await getDoc(doc(db, "vehicles", vehicleId));
            if (vehicleDoc.exists()) {
              vehiclesData[vehicleId] = vehicleDoc.data();
            }
          } catch (err) {
            console.error(`Error fetching vehicle ${vehicleId}:`, err);
          }
        }
        
        setDrivers(driversData);
        setVehicles(vehiclesData);
        setBookings(bookingList);
        setLoading(false);
      },
      (error) => {
        console.error("Error fetching bookings:", error);
        // If orderBy fails, try without it
        const fallbackQ = query(
          collection(db, "bookings"),
          where("uid", "==", user.uid)
        );
        onSnapshot(fallbackQ, async (snapshot) => {
          const bookingList = snapshot.docs.map((doc) => ({
            id: doc.id,
            ...doc.data(),
          })).sort((a, b) => {
            const aTime = a.createdAt?.toDate?.() || new Date(a.createdAt || 0);
            const bTime = b.createdAt?.toDate?.() || new Date(b.createdAt || 0);
            return bTime - aTime;
          });
          
          // Fetch driver and vehicle details
          const driverIds = new Set();
          const vehicleIds = new Set();
          bookingList.forEach(booking => {
            if (booking.driverId) driverIds.add(booking.driverId);
            if (booking.vehicleId) vehicleIds.add(booking.vehicleId);
          });
          
          const driversData = {};
          for (const driverId of driverIds) {
            try {
              const driverDoc = await getDoc(doc(db, "drivers", driverId));
              if (driverDoc.exists()) {
                driversData[driverId] = driverDoc.data();
              }
            } catch (err) {
              console.error(`Error fetching driver ${driverId}:`, err);
            }
          }
          
          const vehiclesData = {};
          for (const vehicleId of vehicleIds) {
            try {
              const vehicleDoc = await getDoc(doc(db, "vehicles", vehicleId));
              if (vehicleDoc.exists()) {
                vehiclesData[vehicleId] = vehicleDoc.data();
              }
            } catch (err) {
              console.error(`Error fetching vehicle ${vehicleId}:`, err);
            }
          }
          
          setDrivers(driversData);
          setVehicles(vehiclesData);
          setBookings(bookingList);
          setLoading(false);
        });
      }
    );

    return unsubscribe;
  }, [navigate, statusFilter]);

  const handleLogout = async () => {
    try {
      await signOut(auth);
      navigate("/");
    } catch (error) {
      console.error("Logout error:", error);
    }
  };

  const handleBookingCreated = () => {
    setShowBookingForm(false);
  };

  const resolvePdfType = (booking) => resolveCustomerDocument(booking).type;

  const handleDownloadPDF = (booking) => {
    // Generate filename: "Name - BookingReference"
    const customerName = (booking.name || "Customer").replace(/[^a-zA-Z0-9\s]/g, "").trim();
    const bookingRef = booking.id ? `CUST${booking.id.slice(0, 6).toUpperCase()}` : "N/A";
    const pdfType = resolvePdfType(booking);
    const fileName = `${customerName} - ${bookingRef} - ${resolveCustomerDocument(booking).filenamePrefix}`;
    
    // Get driver and vehicle data for the booking
    const driver = booking.driverId && drivers[booking.driverId] ? drivers[booking.driverId] : null;
    const vehicle = booking.vehicleId && vehicles[booking.vehicleId] ? vehicles[booking.vehicleId] : null;
    
    // Call PDF generator which will handle download/print with proper filename
    generateBookingPDF(booking, fileName, driver, vehicle, pdfType);
  };

  // Format date/time for display
  const formatDateTime = (dateTime) => {
    if (!dateTime) return "N/A";
    
    // Handle Firestore Timestamp
    if (dateTime.toDate) {
      const date = dateTime.toDate();
      return date.toLocaleString("en-GB", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
    }
    
    // Handle string dateTime
    if (typeof dateTime === "string") {
      return formatLondon(dateTime, { day: "2-digit", month: "short" }) || dateTime;
    }
    
    return dateTime;
  };

  // Format created date
  const formatCreatedDate = (createdAt) => {
    if (!createdAt) return "N/A";
    
    if (createdAt.toDate) {
      const date = createdAt.toDate();
      return date.toLocaleDateString("en-GB", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      });
    }
    
    if (typeof createdAt === "string") {
      const date = new Date(createdAt);
      return date.toLocaleDateString("en-GB", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      });
    }
    
    return createdAt;
  };

  const filteredBookings = bookings;

  return (
    <div className="dashboard-wrapper">
      <header className="dashboard-navbar">
        <div className="navbar-left">
          <img src="/images/spireslogo-white.svg" alt="Spires Taxis" className="navbar-logo" />
        </div>
        <div className="navbar-center">
          <span className="welcome-text">
            Welcome back, {userName}
          </span>
        </div>
        <div className="navbar-right">
          <button onClick={() => setShowProfile(true)} className="btn-profile">
            Profile
          </button>
          <button onClick={handleLogout} className="btn-logout">
            Logout
          </button>
        </div>
      </header>

      <main className="dashboard-main">
        <div className="portal-switch" role="tablist" aria-label="Booking type">
          <button
            type="button"
            role="tab"
            aria-selected={portal === "hire"}
            className={portal === "hire" ? "is-active" : ""}
            onClick={() => setPortal("hire")}
          >
            Private hire
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={portal === "share"}
            className={`portal-share${portal === "share" ? " is-active" : ""}`}
            onClick={() => setPortal("share")}
          >
            Spires Share
          </button>
        </div>

        {portal === "share" ? (
          <ShareHeathrow />
        ) : (
          <>
        <div className="dashboard-header-section">
          <div>
            <p className="share-pilot-kicker">Private hire</p>
            <h2 className="dashboard-title">Your taxi bookings</h2>
          </div>
          <button
            onClick={() => setShowBookingForm(true)}
            className="btn-new-booking"
          >
            + New Booking
          </button>
        </div>

        <article className="share-compact-card">
          <p className="share-pilot-kicker">Spires Share</p>
          <h3>Going the same way as someone else?</h3>
          <p>Spires Share is separate from a private taxi booking. Register interest in a shared journey and we will try to match you with other passengers.</p>
          <div className="share-app-actions">
            <button type="button" className="btn-secondary" onClick={() => setPortal("share")}>Open Spires Share</button>
          </div>
        </article>

        <div className="filter-section">
          <button
            className={`filter-btn ${statusFilter === "all" ? "active" : ""}`}
            onClick={() => setStatusFilter("all")}
          >
            All
          </button>
          <button
            className={`filter-btn ${statusFilter === "pending" ? "active" : ""}`}
            onClick={() => setStatusFilter("pending")}
          >
            Request received
          </button>
          <button
            className={`filter-btn ${statusFilter === "awaiting_customer_confirmation" ? "active" : ""}`}
            onClick={() => setStatusFilter("awaiting_customer_confirmation")}
          >
            Quote awaiting acceptance
          </button>
          <button
            className={`filter-btn ${statusFilter === "confirmed" ? "active" : ""}`}
            onClick={() => setStatusFilter("confirmed")}
          >
            Confirmed
          </button>
          <button
            className={`filter-btn ${statusFilter === "allocated" ? "active" : ""}`}
            onClick={() => setStatusFilter("allocated")}
          >
            Allocated
          </button>
          <button
            className={`filter-btn ${statusFilter === "completed" ? "active" : ""}`}
            onClick={() => setStatusFilter("completed")}
          >
            Completed
          </button>
          <button
            className={`filter-btn ${statusFilter === "paid" ? "active" : ""}`}
            onClick={() => setStatusFilter("paid")}
          >
            Paid
          </button>
        </div>

        {loading ? (
          <div className="empty-state">
            <p>Loading bookings...</p>
          </div>
        ) : filteredBookings.length === 0 ? (
          <div className="empty-state">
            <p>No bookings found.</p>
            <p className="empty-state-subtitle">
              {statusFilter === "all" 
                ? "Create a new booking to get started."
                : `No ${statusFilter === "pending" ? "request received" : statusFilter === "awaiting_customer_confirmation" ? "quote awaiting acceptance" : statusFilter} bookings.`}
            </p>
          </div>
        ) : (
          <div className="booking-list">
            {filteredBookings.map((booking) => (
              <div key={booking.id} className="booking-card">
                <div className="booking-card-header">
                  <div className="booking-route">
                    <span className="route-pickup">{booking.pickup || "N/A"}</span>
                    <span className="route-arrow">→</span>
                    <span className="route-destination">{booking.destination || "N/A"}</span>
                  </div>
                  <span className={`status-badge status-${portalJourneyStatus(booking)}`}>
                    {portalJourneyStatus(booking) === "disputed"
                      ? "Disputed"
                      : portalJourneyStatus(booking) === "cancelled"
                      ? "Cancelled"
                      : booking.status === "awaiting_deposit" || booking.quoteAcceptanceSubstatus === "awaiting_payment"
                      ? "Quote accepted. Balance due"
                      : booking.status === "quote_rejected"
                        ? "Quote declined"
                      : booking.status === "awaiting_customer_confirmation"
                        ? "Quote awaiting acceptance"
                        : booking.status === "pending"
                          ? "Request received"
                          : portalJourneyStatus(booking) === "confirmed"
                            ? "Confirmed"
                          : portalJourneyStatus(booking) === "allocated"
                          ? "Allocated"
                          : portalJourneyStatus(booking) === "completed"
                            ? "Completed"
                            : booking.status
                              ? booking.status.charAt(0).toUpperCase() + booking.status.slice(1)
                              : "Request received"}
                  </span>
                </div>
                
                <div className="booking-card-body">
                  {Array.isArray(booking.stops) && booking.stops.length > 2 ? (
                    <div className="booking-info-row">
                      <span className="info-label">Stops:</span>
                      <span className="info-value">{booking.stops.map((stop, index) => `${index + 1}. ${stop.type === "dropoff" ? "Drop off" : "Pickup"}: ${stop.address}${stop.notes ? ` (${stop.notes})` : ""}`).join("; ")}</span>
                    </div>
                  ) : null}
                  <div className="booking-info-row">
                    <span className="info-label">Date & Time:</span>
                    <span className="info-value">{formatDateTime(booking.dateTime || (booking.date && booking.time ? `${booking.date} ${booking.time}` : null))}</span>
                  </div>
                  
                  {booking.passengers && (
                    <div className="booking-info-row">
                      <span className="info-label">Passengers:</span>
                      <span className="info-value">{booking.passengers}</span>
                    </div>
                  )}

                  {booking.vehicleType && (
                    <div className="booking-info-row">
                      <span className="info-label">Vehicle class:</span>
                      <span className="info-value">
                        {formatVehicleTypeLabel(booking.vehicleType)}
                        {vehicleClassExamples(booking.vehicleType) ? (
                          <span className="vehicle-examples">{vehicleClassExamples(booking.vehicleType)}</span>
                        ) : null}
                      </span>
                    </div>
                  )}

                  {portalPaymentRows(booking).map((item) => (
                    <div className="booking-info-row" key={item.label}>
                      <span className="info-label">{item.label}:</span>
                      <span className="info-value">{item.value}</span>
                    </div>
                  ))}

                  {booking.createdAt && (
                    <div className="booking-info-row">
                      <span className="info-label">Booked:</span>
                      <span className="info-value">{formatCreatedDate(booking.createdAt)}</span>
                    </div>
                  )}

                  {booking.bookingType === "return" || booking.returnPickupLocation ? (
                    <>
                      <div className="booking-info-row">
                        <span className="info-label">Type:</span>
                        <span className="info-value">Return</span>
                      </div>
                      <div className="booking-info-row">
                        <span className="info-label">Return:</span>
                        <span className="info-value">
                          {booking.returnPickupLocation || booking.destination} → {booking.returnDestination || booking.pickup}
                          {Array.isArray(booking.returnStops) && booking.returnStops.length > 2
                            ? ` · ${booking.returnStops.map((stop, index) => `${index + 1}. ${stop.type === "dropoff" ? "Drop off" : "Pickup"}: ${stop.address}${stop.notes ? ` (${stop.notes})` : ""}`).join("; ")}. Extra stops. Agree the fare.`
                            : ""}
                          {(booking.returnCollectionMode === "flight_monitored" || (!booking.returnCollectionMode && booking.returnAirportCollection && booking.returnCollectionArrangement !== "fixed_time"))
                            ? ` · ${booking.returnArrivalDate || booking.returnDate || "Date not recorded"}. Flight-monitored collection${booking.returnFlightNumber ? `. Flight ${booking.returnFlightNumber}` : ""}${booking.returnLandingTime ? `. Scheduled arrival ${booking.returnLandingTime}` : ""}${booking.returnTerminal ? `. Terminal ${booking.returnTerminal}` : ""}.`
                            : booking.openReturn
                            ? ` · Open return${booking.returnDate ? ` on ${booking.returnDate}` : ""}. ${booking.returnPickupTime || booking.returnDateTime ? `Pickup time now set for ${formatDateTime(booking.returnPickupTime || booking.returnDateTime)}.` : "Return time to be confirmed."}`
                            : (booking.returnPickupTime || booking.returnDateTime
                            ? ` · ${formatDateTime(booking.returnPickupTime || booking.returnDateTime)}`
                            : (booking.returnDate ? ` · ${booking.returnDate}` : ""))}
                        </span>
                      </div>
                    </>
                  ) : (
                    <div className="booking-info-row">
                      <span className="info-label">Type:</span>
                      <span className="info-value">One way</span>
                    </div>
                  )}

                  {(booking.airportCollection || booking.returnAirportCollection) && (
                    <div className="booking-info-row">
                      <span className="info-label">Collection:</span>
                      <span className="info-value">{airportWaitingTextForBooking(booking)}</span>
                    </div>
                  )}

                  {((booking.airportCollection && (booking.flightNumber || booking.terminal)) || (booking.returnAirportCollection && booking.returnFlightNumber)) && (
                    <div className="booking-info-row">
                      <span className="info-label">Flight:</span>
                      <span className="info-value">
                        {[
                          booking.airportCollection ? booking.flightNumber : "",
                          booking.airportCollection && booking.terminal ? `Terminal ${booking.terminal}` : "",
                          booking.returnAirportCollection && booking.returnFlightNumber ? `Return ${booking.returnFlightNumber}` : "",
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </div>
                  )}

                  {booking.quoteIssuedVersion ? (
                    <div className="booking-info-row">
                      <a href={`/quote?booking=${booking.id}`} onClick={(event) => { event.preventDefault(); window.location.assign(`/quote?booking=${booking.id}`); }}>View quote</a>
                    </div>
                  ) : null}
                  {booking.actualFare && (["confirmed", "allocated", "completed", "paid"].includes(booking.status) || booking.paymentStatus === "paid") && (
                    <div className="booking-info-row">
                      <span className="info-label">Fare:</span>
                      <span className="info-value" style={{ color: "#065f46", fontWeight: "600" }}>
                        £{(agreedFarePence(booking) / 100).toFixed(2)}
                      </span>
                    </div>
                  )}

                  {agreedFarePence(booking) > 0 && ["confirmed","allocated","completed","paid"].includes(booking.status) && (
                    <div className="booking-financial-summary">
                      <p>Received: <strong>£{(effectiveReceivedPence(booking)/100).toFixed(2)}</strong></p>
                      <p>Balance due: <strong>£{(Math.max(0,agreedFarePence(booking)-effectiveReceivedPence(booking))/100).toFixed(2)}</strong></p>
                      {Array.isArray(booking.additionalCharges) && booking.additionalCharges.length > 0 && <details><summary>Additional charges</summary><ul>{booking.additionalCharges.map((charge,index)=><li key={charge.id || index}>{charge.reason || 'Additional charge'}: £{(Number(charge.amountPence || 0)/100).toFixed(2)}</li>)}</ul></details>}
                    </div>
                  )}
                  {booking.paymentMethod && (
                    <div className="booking-info-row">
                      <span className="info-label">Pay by:</span>
                      <span className="info-value">{formatPaymentMethodLabel(booking.paymentMethod)}</span>
                    </div>
                  )}

                  {booking.paymentStatus === "paid" && (
                    <div className="booking-info-row">
                      <span className="info-label">Payment:</span>
                      <span className="info-value" style={{ color: "#065f46", fontWeight: "600" }}>Paid</span>
                    </div>
                  )}

                  {((isBankTransferMethod(booking.paymentMethod) &&
                    booking.paymentStatus !== "paid" &&
                    (booking.status === "confirmed" || booking.actualFare)) ||
                    (booking.depositRequired &&
                      booking.depositStatus !== "paid" &&
                      booking.status === "confirmed")) && (
                    <div
                      style={{
                        marginTop: "0.75rem",
                        padding: "0.75rem",
                        borderRadius: "8px",
                        border: "1px solid #C5A572",
                        background: "#faf8f4",
                        fontSize: "0.85rem",
                        lineHeight: 1.45,
                      }}
                    >
                      <div style={{ fontWeight: 600, marginBottom: "0.25rem" }}>
                        {booking.depositRequired && booking.depositStatus !== "paid"
                          ? "Bank details for deposit / payment"
                          : "Bank transfer"}
                      </div>
                      <div>{SPIRES_BANK_DETAILS.accountName}</div>
                      <div>Sort code: {SPIRES_BANK_DETAILS.sortCode}</div>
                      <div>Account: {SPIRES_BANK_DETAILS.accountNumber}</div>
                      <div style={{ marginTop: "0.25rem", color: "#555" }}>
                        Use booking ref{" "}
                        <strong>
                          {booking.bookingNumber ||
                            (booking.id ? `CUST${booking.id.slice(0, 6).toUpperCase()}` : "TBC")}
                        </strong>{" "}
                        as the payment reference.
                      </div>
                    </div>
                  )}

                  {/* Show driver and vehicle info when allocated */}
                  {(booking.driverId || booking.vehicleId) && (
                    <>
                      <div className="booking-info-row" style={{ marginTop: '0.75rem', paddingTop: '0.75rem', borderTop: '1px solid #e5e7eb' }}>
                        <span className="info-label" style={{ fontWeight: "600", color: "#1d3c74" }}>Driver & Vehicle:</span>
                      </div>
                      {booking.driverId && drivers[booking.driverId] && (
                        <div className="booking-info-row">
                          <span className="info-label">Driver:</span>
                          <span className="info-value" style={{ fontWeight: "600", color: "#1d3c74" }}>
                            {drivers[booking.driverId].name}
                          </span>
                        </div>
                      )}
                      {booking.vehicleId && vehicles[booking.vehicleId] && (
                        <div className="booking-info-row">
                          <span className="info-label">Vehicle:</span>
                          <span className="info-value" style={{ fontWeight: "500" }}>
                            {vehicles[booking.vehicleId].color} {vehicles[booking.vehicleId].registration}
                          </span>
                        </div>
                      )}
                    </>
                  )}
                </div>

                <div className="booking-card-actions">
                  <button
                    onClick={() => handleDownloadPDF(booking)}
                    className="btn-download"
                  >
                    Download {resolveCustomerDocument(booking).title}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
          </>
        )}
      </main>

      {showBookingForm && (
        <BookingForm
          onClose={() => setShowBookingForm(false)}
          onBookingCreated={handleBookingCreated}
        />
      )}

      {showProfile && (
        <Profile
          onClose={() => setShowProfile(false)}
        />
      )}
    </div>
  );
}
