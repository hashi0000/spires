"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_test_1 = require("node:test");
const pdfGenerator_1 = require("./pdfGenerator");
const testPdfText_1 = require("./testPdfText");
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
(0, node_test_1.describe)("branded booking confirmation PDF", () => {
    (0, node_test_1.it)("formats dates and payment labels like the admin generator", () => {
        strict_1.default.equal(pdfGenerator_1.__pdfTest.formatPdfDate("2026-10-17T04:00:00.000Z"), "17 October 2026");
        strict_1.default.equal(pdfGenerator_1.__pdfTest.formatPdfTime("2026-12-25T08:00:00.000Z"), "08:00");
        strict_1.default.equal(pdfGenerator_1.__pdfTest.formatPdfTime("2026-12-25T08:00"), "08:00");
        strict_1.default.match(pdfGenerator_1.__pdfTest.formatPdfTime("2026-10-17T04:00:00.000Z"), /^\d{2}:\d{2}$/);
        strict_1.default.equal(pdfGenerator_1.__pdfTest.formatPaymentMethod("cash"), "CASH");
        strict_1.default.equal(pdfGenerator_1.__pdfTest.formatPaymentMethod(""), "TO BE CONFIRMED");
    });
    (0, node_test_1.it)("uses the branded confirmation layout instead of a plain text dump", async () => {
        const buf = await (0, pdfGenerator_1.generateBookingPDF)(sample, "confirmation");
        strict_1.default.ok(buf.length > 1500);
        const text = (0, testPdfText_1.pdfText)(buf);
        strict_1.default.match(text, /SPIRES TAXIS/);
        strict_1.default.match(text, /BOOKING CONFIRMATION/);
        strict_1.default.match(text, /Your Oxford Journey Starts Here/);
        strict_1.default.match(text, /CUSTTEST42/);
        strict_1.default.match(text, /Trip Information/);
        strict_1.default.match(text, /Customer Details/);
        strict_1.default.match(text, /Journey Details/);
        strict_1.default.match(text, /Alex Example/);
        strict_1.default.match(text, /Example Centre Oxford/);
        strict_1.default.match(text, /London Heathrow/);
        strict_1.default.match(text, /Standard Car/);
        strict_1.default.match(text, /£87.00/);
        strict_1.default.match(text, /To be paid by CASH/);
        strict_1.default.match(text, /Standard airport charge included/);
        strict_1.default.match(text, /Student rate/);
        strict_1.default.doesNotMatch(text, /Leave a Review on Google/);
        strict_1.default.doesNotMatch(text, /Status: confirmed/);
    });
    (0, node_test_1.it)("does not show the waiting policy for an Oxford to Heathrow drop off", async () => {
        const buf = await (0, pdfGenerator_1.generateBookingPDF)({ ...sample, airportCollection: false, destination: "Heathrow T5" }, "confirmation");
        const text = (0, testPdfText_1.pdfText)(buf);
        strict_1.default.doesNotMatch(text, /actual landing time/);
        strict_1.default.match(text, /Standard airport charge included/);
    });
    (0, node_test_1.it)("shows the waiting policy for an airport collection", async () => {
        const buf = await (0, pdfGenerator_1.generateBookingPDF)({
            ...sample,
            pickupLocation: "Heathrow T5",
            destination: "Oxford",
            airportCollection: true,
            flightNumber: "BA249",
        }, "confirmation");
        const text = (0, testPdfText_1.pdfText)(buf);
        strict_1.default.match(text, /Airport Collection/);
        strict_1.default.match(text, /actual landing time/);
        strict_1.default.match(text, /BA249/);
    });
    (0, node_test_1.it)("prints the journey pickup time rather than the time the booking was made", async () => {
        const buf = await (0, pdfGenerator_1.generateBookingPDF)({
            ...sample,
            dateTime: "2026-11-09T12:13:00.000Z",
            pickupTime: "2026-11-10T18:30:00.000Z",
        }, "payment_receipt");
        const text = (0, testPdfText_1.pdfText)(buf);
        strict_1.default.match(text, /18:30/);
        strict_1.default.match(text, /10 November 2026/);
        strict_1.default.doesNotMatch(text, /12:13/);
    });
    (0, node_test_1.it)("prints every extra pickup and drop off", async () => {
        const buf = await (0, pdfGenerator_1.generateBookingPDF)({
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
        }, "confirmation");
        const text = (0, testPdfText_1.pdfText)(buf);
        strict_1.default.match(text, /Headington Oxford/);
        strict_1.default.match(text, /Summertown Oxford/);
        strict_1.default.doesNotMatch(text, /Extra stops. Agree the fare/);
        strict_1.default.match(text, /Drop off/);
    });
    (0, node_test_1.it)("does not title an unconfirmed request as a booking confirmation", async () => {
        const buf = await (0, pdfGenerator_1.generateBookingPDF)({ ...sample, status: "pending", source: "customer_app", guestRequest: true, actualFare: undefined }, "booking_confirmation");
        const text = (0, testPdfText_1.pdfText)(buf);
        strict_1.default.match(text, /QUOTE REQUEST/);
        strict_1.default.doesNotMatch(text, /BOOKING CONFIRMATION/);
        strict_1.default.doesNotMatch(text, /Leave a Review on Google/);
    });
    (0, node_test_1.it)("invites a review on a completed journey PDF", async () => {
        const buf = await (0, pdfGenerator_1.generateBookingPDF)({ ...sample, status: "completed", paymentStatus: "paid" }, "payment_receipt");
        strict_1.default.match((0, testPdfText_1.pdfText)(buf), /Leave a Review on Google/);
    });
});
