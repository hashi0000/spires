import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { onAuthStateChanged } from "firebase/auth";
import { httpsCallable } from "firebase/functions";
import { doc, getDoc } from "firebase/firestore";
import { auth, db, functions, localCallableUrl } from "./firebase";
import { formatLondon } from "./londonTime";

const QUOTE_API = localCallableUrl("quotePublic");
const acceptQuote = httpsCallable(functions, "acceptQuote");
const rejectQuote = httpsCallable(functions, "rejectQuote");

function formatWhen(value) {
  if (!value) return "";
  return formatLondon(value) || String(value);
}

function moneyFromBooking(data) {
  const quote = data.issuedQuote || {};
  const pence = (value) => `£${(Number(value || 0) / 100).toFixed(2)}`;
  const phone = String(data.hirerPhone || data.phone || "");
  const digits = phone.replace(/\D/g, "");
  return {
    bookingNumber: data.bookingNumber || "",
    status: data.status || "",
    substatus: data.quoteAcceptanceSubstatus || "",
    customerName: data.hirerName || data.name || "",
    vehicle: quote.vehicleType || data.vehicleType || "",
    pickup: quote.pickup || data.pickupLocation || data.pickup || "",
    destination: quote.destination || data.destination || "",
    dateTime: quote.dateTime || data.dateTime || "",
    returnPickupLocation: quote.returnPickupLocation || data.returnPickupLocation || "",
    returnDestination: quote.returnDestination || data.returnDestination || "",
    returnPickupTime: quote.returnPickupTime || data.returnPickupTime || "",
    openReturn: data.openReturn === true,
    returnDate: data.returnDate || data.returnArrivalDate || "",
    returnFlightNumber: data.returnFlightNumber || "",
    returnLandingTime: data.returnLandingTime || "",
    returnTerminal: data.returnTerminal || "",
    returnAirportCollection: data.returnAirportCollection === true,
    returnCollectionArrangement: data.returnCollectionArrangement || "",
    returnCollectionMode: data.returnCollectionMode || "",
    bookingType: quote.bookingType || data.bookingType || "",
    passengers: data.passengers || "",
    luggage: data.luggage,
    flightNumber: data.flightNumber || "",
    collectionArrangement: data.collectionArrangement || "",
    collectionLocation: data.collectionLocation || "",
    airportCollection: data.airportCollection === true,
    phoneMasked: digits.length >= 4 ? `Number ending ${digits.slice(-4)}` : "",
    normalFare: quote.normalFarePence != null ? pence(quote.normalFarePence) : "",
    discount: quote.discountPence != null ? pence(quote.discountPence) : "",
    finalFare: quote.finalFarePence != null ? pence(quote.finalFarePence) : "",
    remainingBalance: pence(Math.max(0, Number(quote.finalFarePence || 0) - Number(data.amountReceivedPence || 0))),
    terms: quote.terms || "",
    paymentRequirement: quote.paymentRequirement || data.paymentRequirement || "later",
    paymentDescription: quote.paymentDescription === "deposit" ? "Deposit" : "Full payment",
    amountRequested: quote.amountRequestedPence != null ? pence(quote.amountRequestedPence) : "",
    depositRequired: (quote.paymentRequirement || data.paymentRequirement) === "advance",
    paymentUrl: data.paymentStatus === "paid" || !String(data.paymentLinkUrl || "").startsWith("https://") ? "" : data.paymentLinkUrl,
    accepted: Number(data.quoteAcceptedVersion) > 0 && Number(data.quoteAcceptedVersion) === Number(data.quoteIssuedVersion),
    rejected: Number(data.quoteRejectedVersion) > 0 && Number(data.quoteRejectedVersion) === Number(data.quoteIssuedVersion),
  };
}

export default function QuotePage() {
  const [params] = useSearchParams();
  const token = params.get("t") || "";
  const bookingId = params.get("booking") || "";
  const [quote, setQuote] = useState(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [phone, setPhone] = useState("");
  const [journeyOk, setJourneyOk] = useState(false);
  const [termsOk, setTermsOk] = useState(false);
  const [declineOpen, setDeclineOpen] = useState(false);
  const [disputeOpen, setDisputeOpen] = useState(false);
  const [formError, setFormError] = useState("");
  const formErrorRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    async function load(user) {
      setError("");
      try {
        if (token) {
          const res = await fetch(QUOTE_API, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "view", token }),
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || "Could not open this quote.");
          if (!cancelled) setQuote(data.quote);
          return;
        }
        if (!user || !bookingId) {
          if (!cancelled) setError("Open the quote from your email link or sign in to your account.");
          return;
        }
        const snap = await getDoc(doc(db, "bookings", bookingId));
        if (!snap.exists() || snap.data().uid !== user.uid) {
          if (!cancelled) setError("This quote is not on your account.");
          return;
        }
        if (!cancelled) setQuote(moneyFromBooking({ id: snap.id, ...snap.data() }));
      } catch (err) {
        if (!cancelled) setError(err.message || "Could not open this quote.");
      }
    }
    if (token) {
      load(null);
      return () => {
        cancelled = true;
      };
    }
    const stop = onAuthStateChanged(auth, (user) => {
      load(user);
    });
    return () => {
      cancelled = true;
      stop();
    };
  }, [token, bookingId]);

  async function postPublic(payload) {
    const res = await fetch(QUOTE_API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, ...payload }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Could not update this quote.");
    return data;
  }

  async function accept(event) {
    event.preventDefault();
    if (!journeyOk || !termsOk) {
      setFormError("Tick both confirmation boxes before you confirm this booking.");
      return;
    }
    setBusy(true);
    setError("");
    setFormError("");
    setMessage("");
    try {
      const confirm = { phoneConfirmed: phone, journeyConfirmed: true, termsAccepted: true };
      if (token) {
        const data = await postPublic({ action: "accept", ...confirm });
        setQuote(data.quote);
        setMessage(data.substatus === "awaiting_payment" || data.status === "awaiting_deposit"
          ? "Quote accepted. Awaiting payment. Your booking will be confirmed once payment has been received."
          : "Your booking is confirmed.");
      } else {
        const result = await acceptQuote({ bookingId, ...confirm });
        const data = result.data || {};
        setMessage(data.substatus === "awaiting_payment" || data.status === "awaiting_deposit"
          ? "Quote accepted. Awaiting payment. Your booking will be confirmed once payment has been received."
          : data.already
            ? "This quote was already accepted."
            : "Your booking is confirmed.");
        const snap = await getDoc(doc(db, "bookings", bookingId));
        if (snap.exists()) setQuote(moneyFromBooking(snap.data()));
      }
    } catch (err) {
      setFormError(err.message || "Could not accept this quote.");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (formError && formErrorRef.current) {
      formErrorRef.current.scrollIntoView({ block: "nearest" });
    }
  }, [formError]);

  async function reject() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      if (token) {
        const data = await postPublic({ action: "reject", declineConfirmed: true });
        setQuote(data.quote);
        setMessage(data.already ? "This quote was already declined." : "You declined this quote. No booking has been confirmed.");
      } else {
        const result = await rejectQuote({ bookingId, declineConfirmed: true });
        const data = result.data || {};
        setMessage(data.already ? "This quote was already declined." : "You declined this quote. No booking has been confirmed.");
        const snap = await getDoc(doc(db, "bookings", bookingId));
        if (snap.exists()) setQuote(moneyFromBooking(snap.data()));
      }
    } catch (err) {
      setError(err.message || "Could not decline this quote.");
    } finally {
      setBusy(false);
    }
  }

  async function dispute() {
    if (!token) {
      setError("Open the emailed quote link to report that you did not request this booking.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const data = await postPublic({ action: "dispute", disputeConfirmed: true });
      setQuote(data.quote);
      setMessage("Your report was sent. Driver dispatch is paused until the office reviews this booking.");
    } catch (err) {
      setError(err.message || "Could not send this report.");
    } finally {
      setBusy(false);
    }
  }

  const waiting = quote?.status === "awaiting_deposit" || quote?.substatus === "awaiting_payment";
  const rejected = quote?.rejected || quote?.status === "quote_rejected";
  const disputed = quote?.status === "disputed";
  const locked = quote?.accepted || rejected || disputed || quote?.status === "cancelled";
  const returnLine = quote?.bookingType === "return"
    ? ((quote.returnCollectionMode === "flight_monitored" || (!quote.returnCollectionMode && quote.returnAirportCollection && quote.returnCollectionArrangement !== "fixed_time"))
      ? `Return: ${quote.returnPickupLocation} to ${quote.returnDestination}${quote.returnDate ? ` on ${quote.returnDate}` : ""}. Flight-monitored collection${quote.returnFlightNumber ? `. Flight ${quote.returnFlightNumber}` : ""}${quote.returnLandingTime ? `. Scheduled arrival ${quote.returnLandingTime}` : ""}${quote.returnTerminal ? `. Terminal ${quote.returnTerminal}` : ""}.`
      : (quote.returnCollectionMode === "flexible" || quote.openReturn) ? `Open return${quote.returnDate ? ` on ${quote.returnDate}` : ""}` : `Return: ${quote.returnPickupLocation} to ${quote.returnDestination} ${formatWhen(quote.returnPickupTime) || quote.returnDate || ""}`)
    : "";

  return (
    <main style={{ maxWidth: 720, margin: "2rem auto", padding: "0 1rem", color: "#1a2332" }}>
      <p style={{ color: "#b8956a", letterSpacing: "0.04em" }}>SPIRES TAXIS</p>
      <h1 style={{ color: "#002147" }}>Review and confirm booking</h1>
      {!quote && !error ? <p>Loading quote…</p> : null}
      {error ? <p style={{ color: "#991b1b" }}>{error}</p> : null}
      {quote ? (
        <article style={{ background: "#fff", border: "1px solid #e4e9ef", borderRadius: 12, padding: "1.25rem" }}>
          <p><strong>Booking reference</strong> {quote.bookingNumber}</p>
          <p>
            {disputed
              ? "This booking is disputed. No driver will be dispatched until the office reviews it."
              : rejected
                ? "You declined this quote. No booking has been confirmed."
                : quote.accepted && ["confirmed", "allocated", "completed"].includes(quote.status)
                  ? "Your booking is confirmed."
                  : waiting
                    ? "You accepted this quote. The booking will be confirmed once the required payment has been received."
                    : "This is a quote, not a confirmed booking. Opening this page does not accept it."}
          </p>
          {quote.customerName ? <p><strong>Customer name</strong> {quote.customerName}</p> : null}
          {quote.dateTime ? <p><strong>Collection date and time</strong> {formatWhen(quote.dateTime)}</p> : null}
          <p><strong>Pickup</strong> {quote.pickup}</p>
          <p><strong>Destination</strong> {quote.destination}</p>
          {returnLine ? <p>{returnLine}</p> : null}
          {quote.passengers ? <p><strong>Passengers</strong> {quote.passengers}</p> : null}
          {quote.luggage != null && quote.luggage !== "" ? <p><strong>Luggage</strong> {quote.luggage}</p> : null}
          <p><strong>Vehicle category</strong> {/executive/i.test(String(quote.vehicle || "")) ? "Executive Car" : String(quote.vehicle || "").includes("8") ? "8 Seater" : "Standard Car"}</p>
          {quote.airportCollection ? <p><strong>Flight and collection</strong> {quote.collectionArrangement === "fixed_time" ? "Fixed time collection" : "Flight monitored collection"}{quote.flightNumber ? ` · Flight ${quote.flightNumber}` : ""}{quote.collectionLocation ? ` · ${quote.collectionLocation}` : ""}</p> : null}
          {(quote.paymentRows || []).length
            ? quote.paymentRows.map((item) => <p key={item.label}><strong>{item.label}</strong> {item.value}</p>)
            : <><p><strong>Total agreed fare</strong> {quote.fareLabel || quote.finalFare}</p><p><strong>Total outstanding balance</strong> {quote.remainingBalance}</p></>}
          <p><strong>Telephone number</strong> {quote.phoneMasked || "Not recorded"}</p>
          {!locked ? <p>{quote.terms}</p> : null}
          {quote.paymentUrl && !rejected && !disputed ? <p><a href={quote.paymentUrl} target="_blank" rel="noopener noreferrer">Pay securely</a></p> : null}
          {message ? <p style={{ color: "#166534" }}>{message}</p> : null}
          {!locked ? (
            <form onSubmit={accept}>
              <label style={{ display: "block", margin: "0.85rem 0" }}>
                Confirm your telephone number {quote.phoneMasked ? `(${quote.phoneMasked})` : ""}
                <input value={phone} onChange={(e) => setPhone(e.target.value)} type="tel" autoComplete="tel" required style={{ display: "block", width: "100%", minHeight: 44, marginTop: 6 }} />
              </label>
              <label style={{ display: "flex", gap: 8, alignItems: "flex-start", margin: "0.75rem 0" }}>
                <input type="checkbox" checked={journeyOk} onChange={(e) => setJourneyOk(e.target.checked)} />
                <span>I confirm that I have requested this journey and that the booking details shown above are correct.</span>
              </label>
              <label style={{ display: "flex", gap: 8, alignItems: "flex-start", margin: "0.75rem 0" }}>
                <input type="checkbox" checked={termsOk} onChange={(e) => setTermsOk(e.target.checked)} />
                <span>I accept the quoted fare and agree to the booking terms, waiting charges and cancellation policy.</span>
              </label>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "0.75rem" }}>
                <button type="submit" disabled={busy} style={{ background: "#002147", color: "#fff", border: 0, borderRadius: 8, padding: "0.75rem 1rem", minHeight: 44 }}>
                  {busy ? "Working…" : "Confirm My Booking"}
                </button>
                <button type="button" disabled={busy} onClick={() => setDeclineOpen(true)} style={{ background: "transparent", color: "#002147", border: "1px solid #c9d2dc", borderRadius: 8, padding: "0.75rem 1rem", minHeight: 44 }}>
                  Decline quote
                </button>
              </div>
              {formError ? <p ref={formErrorRef} role="alert" style={{ color: "#991b1b", margin: "0.75rem 0 0" }}>{formError}</p> : null}
              {declineOpen ? (
                <p>
                  Decline this quote? No booking will be confirmed.
                  <button type="button" disabled={busy} onClick={reject} style={{ marginLeft: 8 }}>Confirm decline</button>
                </p>
              ) : null}
              <div style={{ marginTop: "1.25rem", paddingTop: "1rem", borderTop: "1px solid #e4e9ef" }}>
                {!disputeOpen ? (
                  <button type="button" onClick={() => setDisputeOpen(true)} style={{ background: "transparent", border: "1px solid #c9d2dc", borderRadius: 8, padding: "0.75rem 1rem" }}>
                    I did not request this booking
                  </button>
                ) : (
                  <p>
                    This will flag the booking as disputed and stop driver dispatch until the office reviews it.
                    <button type="button" disabled={busy} onClick={dispute} style={{ marginLeft: 8 }}>Submit dispute report</button>
                  </p>
                )}
              </div>
            </form>
          ) : null}
        </article>
      ) : null}
    </main>
  );
}
