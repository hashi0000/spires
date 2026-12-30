import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { generateBookingPDF, __pdfTest } from "./pdfGenerator";

import { pdfText } from "./testPdfText";

const sample = {
  bookingNumber: "CUSTTEST42",
  hirerName: "Alex Example",
  hirerPhone: "07700900421",
  hirerEmail: "alex@example.invalid",
  pickupLocation: "Example Centre Oxford",
  destination: "London Heathrow",
  pickupTime: "2026-10-17T04:00:00.000Z",
  dateTime: "2026-10-17T04:00:00.000Z",
  status: "confirmed",
  vehicleType: "standard",
  passengers: 1,
  paymentMethod: "cash",
  paymentStatus: "pending",
  actualFare: 87,
  notes: "Student rate",
  bookingMethod: "online",
};

describe("branded booking confirmation PDF", () => {
  it("formats dates and payment labels like the admin generator", () => {
    assert.equal(__pdfTest.formatPdfDate("2026-10-17T04:00:00.000Z"), "17 October 2026");
    assert.equal(__pdfTest.formatPdfTime("2026-12-25T08:00:00.000Z"), "08:00");
    assert.equal(__pdfTest.formatPdfTime("2026-12-25T08:00"), "08:00");
    assert.match(__pdfTest.formatPdfTime("2026-10-17T04:00:00.000Z"), /^\d{2}:\d{2}$/);
    assert.equal(__pdfTest.formatPaymentMethod("cash"), "CASH");
    assert.equal(__pdfTest.formatPaymentMethod(""), "TO BE CONFIRMED");
  });

  it("uses the branded confirmation layout instead of a plain text dump", async () => {
    const buf = await generateBookingPDF(sample, "confirmation");
    assert.ok(buf.length > 1500);
    const text = pdfText(buf);
    assert.match(text, /SPIRES TAXIS/);
    assert.match(text, /BOOKING CONFIRMATION/);
    assert.match(text, /Your Oxford Journey Starts Here/);
    assert.match(text, /CUSTTEST42/);
    assert.match(text, /Trip Information/);
    assert.match(text, /Customer Details/);
    assert.match(text, /Journey Details/);
    assert.match(text, /Alex Example/);
    assert.match(text, /Example Centre Oxford/);
    assert.match(text, /London Heathrow/);
    assert.match(text, /Standard Car/);
    assert.match(text, /£87.00/);
    assert.match(text, /To be paid by CASH/);
    assert.match(text, /Standard airport charge included/);
    assert.match(text, /Student rate/);
    assert.doesNotMatch(text, /Leave a Review on Google/);
    assert.doesNotMatch(text, /Status: confirmed/);
  });

  it("does not show the waiting policy for an Oxford to Heathrow drop off", async () => {
    const buf = await generateBookingPDF(
      { ...sample, airportCollection: false, destination: "Heathrow T5" },
      "confirmation"
    );
    const text = pdfText(buf);
    assert.doesNotMatch(text, /actual landing time/);
    assert.match(text, /Standard airport charge included/);
  });

  it("shows the waiting policy for an airport collection", async () => {
    const buf = await generateBookingPDF(
      {
        ...sample,
        pickupLocation: "Heathrow T5",
        destination: "Oxford",
        airportCollection: true,
        flightNumber: "BA249",
      },
      "confirmation"
    );
    const text = pdfText(buf);
    assert.match(text, /Airport Collection/);
    assert.match(text, /actual landing time/);
    assert.match(text, /BA249/);
  });

  it("prints the journey pickup time rather than the time the booking was made", async () => {
    const buf = await generateBookingPDF(
      {
        ...sample,
        dateTime: "2026-11-09T12:13:00.000Z",
        pickupTime: "2026-11-10T18:30:00.000Z",
      },
      "payment_receipt"
    );
    const text = pdfText(buf);
    assert.match(text, /18:30/);
    assert.match(text, /10 November 2026/);
    assert.doesNotMatch(text, /12:13/);
  });

  it("prints every extra pickup and drop off", async () => {
    const buf = await generateBookingPDF(
      {
        ...sample,
        bookingType: "return",
        returnPickupTime: "2026-10-18T16:00:00.000Z",
        returnPickupLocation: "London Heathrow",
        returnDestination: "Example Centre Oxford",
        stops: [
          { type: "pickup", address: "Example Centre Oxford" },
          { type: "pickup", address: "Headington Oxford" },
          { type: "dropoff", address: "London Heathrow" },
        ],
        returnStops: [
          { type: "pickup", address: "London Heathrow" },
          { type: "dropoff", address: "Summertown Oxford" },
          { type: "dropoff", address: "Example Centre Oxford" },
        ],
      },
      "confirmation"
    );
    const text = pdfText(buf);
    assert.match(text, /Headington Oxford/);
    assert.match(text, /Summertown Oxford/);
    assert.doesNotMatch(text, /Extra stops. Agree the fare/);
    assert.match(text, /Drop off/);
  });

  it("does not title an unconfirmed request as a booking confirmation", async () => {
    const buf = await generateBookingPDF(
      { ...sample, status: "pending", source: "customer_app", guestRequest: true, actualFare: undefined },
      "booking_confirmation"
    );
    const text = pdfText(buf);
    assert.match(text, /QUOTE REQUEST/);
    assert.doesNotMatch(text, /BOOKING CONFIRMATION/);
    assert.doesNotMatch(text, /Leave a Review on Google/);
  });

  it("invites a review on a completed journey PDF", async () => {
    const buf = await generateBookingPDF({ ...sample, status: "completed", paymentStatus: "paid" }, "payment_receipt");
    assert.match(pdfText(buf), /Leave a Review on Google/);
  });
});

describe("multi-page invoices", () => {
  it("keeps each line and amount on the invoice across page breaks", async () => {
    const { generateInvoicePDF } = await import("./invoicePdfGenerator");
    const lines = Array.from({ length: 35 }, (_, i) => ({
      description: "Example trip " + (i + 1),
      quantity: "1", unitPence: 1000, netPence: 1000, vatPence: 0, totalPence: 1000,
    }));
    const bytes = await generateInvoicePDF({
      title: "Invoice", number: "TEST-35", invoiceDate: "2026-12-30",
      customerName: "Example Customer", supplierName: "Example Supplier",
      lines, totals: { netPence: 35000, vatPence: 0, totalPence: 35000 },
    });
    const content = pdfText(bytes);
    assert.ok((bytes.toString("latin1").match(/\/Type \/Page\b/g) || []).length > 1);
    assert.equal((content.match(/Example trip \d+/g) || []).length, 35);
    assert.match(content, /350\.00/);
  });
});
