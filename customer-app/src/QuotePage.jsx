import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { httpsCallable } from "firebase/functions";
import { doc, getDoc } from "firebase/firestore";
import { auth, db, functions, localCallableUrl } from "./firebase";

const QUOTE_API = localCallableUrl("quotePublic");
const acceptQuote = httpsCallable(functions, "acceptQuote");
const rejectQuote = httpsCallable(functions, "rejectQuote");

function moneyFromBooking(data) {
  const quote = data.issuedQuote || {};
  const pence = (value) => `£${(Number(value || 0) / 100).toFixed(2)}`;
  return {
    bookingNumber: data.bookingNumber || "",
    status: data.status || "",
    substatus: data.quoteAcceptanceSubstatus || "",
    vehicle: quote.vehicleType || data.vehicleType || "",
    pickup: quote.pickup || data.pickupLocation || data.pickup || "",
    destination: quote.destination || data.destination || "",
    dateTime: quote.dateTime || data.dateTime || "",
    returnPickupLocation: quote.returnPickupLocation || data.returnPickupLocation || "",
    returnDestination: quote.returnDestination || data.returnDestination || "",
    returnPickupTime: quote.returnPickupTime || data.returnPickupTime || "",
    openReturn: data.openReturn === true,
    returnDate: data.returnDate || "",
    returnNoticeNote: data.returnNoticeNote || "",
    stops: Array.isArray(data.stops) ? data.stops : [],
    returnStops: Array.isArray(data.returnStops) ? data.returnStops : [],
    bookingType: quote.bookingType || data.bookingType || "",
    normalFare: quote.normalFarePence != null ? pence(quote.normalFarePence) : "",
    discount: quote.discountPence != null ? pence(quote.discountPence) : "",
    finalFare: quote.finalFarePence != null ? pence(quote.finalFarePence) : "",
    validUntil: quote.validUntil || "",
    terms: quote.terms || "",
    paymentRequirement: quote.paymentRequirement || data.paymentRequirement || "later",
    paymentDescription: quote.paymentDescription === "deposit" ? "Deposit" : "Full payment",
    amountRequested: quote.amountRequestedPence != null ? pence(quote.amountRequestedPence) : "",
    paymentUrl: data.paymentStatus === "paid" || !String(data.paymentLinkUrl || "").startsWith("https://") ? "" : data.paymentLinkUrl,
    paymentLinkPending: (quote.paymentRequirement === "advance" || data.paymentRequirement === "advance") && data.paymentStatus !== "paid" && !data.paymentLinkUrl,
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

  useEffect(() => {
    let cancelled = false;
    async function load() {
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
        const user = auth.currentUser;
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
    load();
    return () => {
      cancelled = true;
    };
  }, [token, bookingId]);

  async function accept() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      if (token) {
        const res = await fetch(QUOTE_API, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "accept", token }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Could not accept this quote.");
        setQuote(data.quote);
        setMessage(data.substatus === "awaiting_payment"
          ? "Quote accepted — awaiting payment. Your booking will be confirmed once payment has been received."
          : "Your booking is confirmed.");
      } else {
        const result = await acceptQuote({ bookingId });
        const data = result.data || {};
        setMessage(data.substatus === "awaiting_payment"
          ? "Quote accepted — awaiting payment. Your booking will be confirmed once payment has been received."
          : data.already
            ? "This quote was already accepted."
            : "Your booking is confirmed.");
        const snap = await getDoc(doc(db, "bookings", bookingId));
        if (snap.exists()) setQuote(moneyFromBooking(snap.data()));
      }
    } catch (err) {
      setError(err.message || "Could not accept this quote.");
    } finally {
      setBusy(false);
    }
  }

  async function reject() {
    if (!window.confirm("Decline this quote? No booking will be confirmed.")) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      if (token) {
        const res = await fetch(QUOTE_API, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "reject", token }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Could not decline this quote.");
        setQuote(data.quote);
        setMessage(data.already
          ? "This quote was already declined."
          : "You declined this quote. No booking has been confirmed.");
      } else {
        const result = await rejectQuote({ bookingId });
        const data = result.data || {};
        setMessage(data.already
          ? "This quote was already declined."
          : "You declined this quote. No booking has been confirmed.");
        const snap = await getDoc(doc(db, "bookings", bookingId));
        if (snap.exists()) setQuote(moneyFromBooking(snap.data()));
      }
    } catch (err) {
      setError(err.message || "Could not decline this quote.");
    } finally {
      setBusy(false);
    }
  }

  const waiting = quote?.substatus === "awaiting_payment" || quote?.status === "awaiting_customer_confirmation";
  const rejected = quote?.rejected || quote?.status === "quote_rejected";
  const locked = quote?.accepted || rejected;
  return (
    <main style={{ maxWidth: 720, margin: "2rem auto", padding: "0 1rem", fontFamily: "Georgia, serif", color: "#1a2332" }}>
      <p style={{ color: "#b8956a", letterSpacing: "0.04em" }}>SPIRES TAXIS</p>
      <h1 style={{ color: "#002147" }}>Your quote</h1>
      {!quote && !error ? <p>Loading quote…</p> : null}
      {error ? <p style={{ color: "#991b1b" }}>{error}</p> : null}
      {quote ? (
        <article style={{ background: "#fff", border: "1px solid #e4e9ef", borderRadius: 12, padding: "1.25rem" }}>
          <p><strong>Booking reference</strong> {quote.bookingNumber}</p>
          <p>
            {rejected
              ? "You declined this quote. No booking has been confirmed."
              : "This is a quote, not a confirmed booking, until we confirm it."}
          </p>
          <p>{quote.pickup} to {quote.destination}</p>
          {Array.isArray(quote.stops) && quote.stops.length > 2 ? <p>Stops: {quote.stops.map((stop, index) => `${index + 1}. ${stop.type === "dropoff" ? "Drop off" : "Pickup"}: ${stop.address}${stop.notes ? ` (${stop.notes})` : ""}`).join("; ")}. Extra stops. Agree the fare.</p> : null}
          {quote.dateTime ? <p>When: {quote.dateTime}</p> : null}
          {quote.bookingType === "return" ? (
            <p>{quote.openReturn ? `Open return${quote.returnDate ? ` on ${quote.returnDate}` : ""}. ${quote.returnPickupTime ? `Pickup time now set for ${quote.returnPickupTime}.` : "Return time to be confirmed."} For a return pickup in Oxford, please give your driver at least 30 minutes' notice. For pickups outside Oxford, contact us to confirm the notice needed. ${quote.returnNoticeNote || ""}` : `Return: ${quote.returnPickupLocation} to ${quote.returnDestination} ${quote.returnPickupTime}`}</p>
          ) : null}
          {Array.isArray(quote.returnStops) && quote.returnStops.length > 2 ? <p>Return stops: {quote.returnStops.map((stop, index) => `${index + 1}. ${stop.type === "dropoff" ? "Drop off" : "Pickup"}: ${stop.address}${stop.notes ? ` (${stop.notes})` : ""}`).join("; ")}. Extra stops. Agree the fare.</p> : null}
          <p>Vehicle: {/executive/i.test(String(quote.vehicle || "")) ? "Executive Car" : String(quote.vehicle || "").includes("8") ? "8 Seater" : "Standard Car"}</p>
          <p>Normal fare {quote.normalFare}</p>
          <p>Promotion discount {quote.discount}</p>
          <p><strong>Final total {quote.finalFare}</strong></p>
          {quote.validUntil ? <p>Valid until {quote.validUntil}</p> : null}
          <p>{quote.paymentRequirement === "advance" ? `${quote.paymentDescription} of ${quote.amountRequested} is required in advance.` : "Payment can be made later."}</p>
          {waiting && quote.paymentRequirement === "advance" && !rejected ? (
            <p>Your booking will be confirmed once payment has been received.</p>
          ) : null}
          {quote.substatus === "awaiting_payment" && !rejected ? <p><strong>Quote accepted — awaiting payment</strong></p> : null}
          {rejected ? <p><strong>Quote declined</strong></p> : null}
          {!locked ? (
            <div style={{ margin: "1rem 0", padding: "0.85rem 1rem", border: "1px solid #e4e9ef", borderRadius: 8, background: "#fbfaf7" }}>
              <p style={{ margin: "0 0 0.5rem", fontWeight: 600 }}>Before you confirm or pay a deposit</p>
              <p style={{ margin: "0 0 0.5rem" }}>Agreed pickup time: {quote.dateTime || "As shown on this quote"}.</p>
              <p style={{ margin: "0 0 0.5rem" }}>Contact us as soon as possible to change a pickup time. Changes need driver availability and stay at the original time until we confirm the new time in writing. Allow 5 minutes after your confirmed pickup time before contacting us if your driver has not arrived.</p>
              <p style={{ margin: 0 }}>Full terms: <a href="https://www.spires-taxis.com/terms/2026-12-09" target="_blank" rel="noopener noreferrer">Terms and Conditions</a>.</p>
            </div>
          ) : null}
          {!locked ? <p>{quote.terms}</p> : null}
          {quote.paymentUrl && !rejected ? (
            <p><a href={quote.paymentUrl} target="_blank" rel="noopener noreferrer">Pay securely</a></p>
          ) : null}
          {quote.paymentLinkPending && !rejected ? <p>The payment link will follow.</p> : null}
          {message ? <p style={{ color: "#166534" }}>{message}</p> : null}
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.75rem", alignItems: "center" }}>
            <button type="button" onClick={accept} disabled={busy || locked} style={{ background: "#002147", color: "#fff", border: 0, borderRadius: 8, padding: "0.75rem 1rem" }}>
              {quote.accepted ? "Quote accepted" : rejected ? "Quote declined" : busy ? "Working…" : "Accept quote"}
            </button>
            {!locked ? (
              <button type="button" onClick={reject} disabled={busy} style={{ background: "transparent", color: "#002147", border: "1px solid #c9d2dc", borderRadius: 8, padding: "0.75rem 1rem" }}>
                Decline quote
              </button>
            ) : null}
          </div>
        </article>
      ) : null}
    </main>
  );
}
