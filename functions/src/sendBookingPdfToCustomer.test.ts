import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { staffCustomerPdfPayload, staffPdfEmailGate } from "./sendBookingPdfToCustomer";
import { pdfText } from "./testPdfText";

describe("staff customer PDF email", () => {
  it("requires staff authorisation and a booking id", () => {
    assert.equal(staffPdfEmailGate(null, "booking-1").ok, false);
    assert.equal(staffPdfEmailGate({ token: { email: "guest@example.com" } }, "booking-1").ok, false);
    assert.equal(staffPdfEmailGate({ token: { email: "spirestaxis24@gmail.com" } }, "").ok, false);
    assert.equal(staffPdfEmailGate({ token: { email: "spirestaxis24@gmail.com" } }, "booking-1").ok, true);
  });

  it("keeps subject, PDF title and filename aligned even if a client asked for a confirmation", async () => {
    const payload = await staffCustomerPdfPayload(
      {
        bookingNumber: "SYN-EMAIL",
        hirerName: "Synthetic Passenger",
        status: "pending",
        source: "customer_app",
        guestRequest: true,
      },
      "booking_confirmation"
    );
    const text = pdfText(payload.pdfBuffer);
    assert.equal(payload.resolved.type, "quote_request");
    assert.match(payload.resolved.subject, /Quote Request/);
    assert.equal(payload.filename, "Quote_Request_SYN-EMAIL.pdf");
    assert.match(text, /QUOTE REQUEST/);
    assert.doesNotMatch(text, /BOOKING CONFIRMATION/);
    assert.doesNotMatch(text, /Leave a Review on Google/);
  });

  it("sends a genuine confirmation PDF for a paid confirmed journey when confirmation is requested", async () => {
    const payload = await staffCustomerPdfPayload(
      {
        bookingNumber: "SYN-CONF",
        hirerName: "Synthetic Passenger",
        status: "confirmed",
        source: "admin",
        actualFare: 87,
        paymentStatus: "paid",
      },
      "confirmation"
    );
    const text = pdfText(payload.pdfBuffer);
    assert.equal(payload.resolved.type, "booking_confirmation");
    assert.match(payload.resolved.subject, /Booking Confirmation/);
    assert.equal(payload.filename, "Booking_Confirmation_SYN-CONF.pdf");
    assert.match(text, /BOOKING CONFIRMATION/);
    assert.doesNotMatch(text, /PAYMENT RECEIPT/);
    assert.equal(payload.resolved.showReviewInvite, false);
  });
});
