import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import vm from "node:vm";
import { familyOperationalBooking } from "../familyJobsList";
import { quotePublicJourney } from "./quotePublicJourney";

const ben = {
  bookingNumber: "SPMXTALT3N6A752C01",
  status: "confirmed",
  bookingType: "return",
  returnTrip: true,
  openReturn: true,
  hirerName: "Ben",
  pickupTime: "2027-01-26T13:00:00.000Z",
  dateTime: "2026-12-18T18:24:00.000Z",
  pickupLocation: "69 Waterford Road, Witney, OX28 1GD",
  destination: "Heathrow Terminal 3",
  returnDate: "2027-02-05",
  returnArrivalDate: "2027-02-05",
  returnPickupTime: "",
  returnDateTime: "",
  returnPickupLocation: "Heathrow Terminal 3",
  returnDestination: "69 Waterford Road, Witney, OX28 1GD",
  returnFlightNumber: "CX255",
  returnTerminal: "3",
  returnLandingTime: "06:50",
  returnAirportCollection: true,
  returnCollectionArrangement: "flight_monitored",
  actualFare: 212,
  paymentStatus: "paid",
  amountReceivedPence: 21200,
};

const root = path.resolve(__dirname, "../../..");

function liveQuoteReturnLine(quote: Record<string, unknown>): string {
  if (quote.bookingType !== "return") return "";
  return quote.openReturn
    ? "Open return" + (quote.returnDate ? " on " + quote.returnDate : "")
    : String(quote.returnPickupLocation || "") + " to " + String(quote.returnDestination || "") + (quote.returnPickupTime ? " · " + String(quote.returnPickupTime) : "");
}

function livePortalQuoteReturnLine(quote: Record<string, unknown>): string {
  if (quote.bookingType !== "return") return "";
  return quote.openReturn
    ? "Open return" + (quote.returnDate ? " on " + quote.returnDate : "")
    : "Return: " + String(quote.returnPickupLocation || "") + " to " + String(quote.returnDestination || "") + " " + String(quote.returnPickupTime || "");
}

function updatedQuoteReturnLine(quote: Record<string, unknown>): string {
  const mode = String(quote.returnCollectionMode || "") || (quote.returnAirportCollection && quote.returnCollectionArrangement !== "fixed_time" ? "flight_monitored" : (quote.openReturn ? "flexible" : ""));
  if (mode === "flight_monitored") {
    return String(quote.returnPickupLocation || "") + " to " + String(quote.returnDestination || "")
      + (quote.returnDate ? " · " + quote.returnDate : "")
      + " · Flight-monitored collection"
      + (quote.returnFlightNumber ? " · Flight " + quote.returnFlightNumber : "")
      + (quote.returnLandingTime ? " · Scheduled arrival " + quote.returnLandingTime : "");
  }
  if (mode === "flexible" || quote.openReturn) return "Open return" + (quote.returnDate ? " on " + quote.returnDate : "");
  return String(quote.returnPickupLocation || "") + " to " + String(quote.returnDestination || "") + (quote.returnPickupTime ? " · " + String(quote.returnPickupTime) : (quote.returnDate ? " · " + quote.returnDate : ""));
}

function loadHub(presentFile: string) {
  const context: { globalThis: Record<string, unknown> } = { globalThis: {} };
  vm.runInNewContext(fs.readFileSync(path.join(root, "spires-website/js/london-time.js"), "utf8"), context);
  vm.runInNewContext(fs.readFileSync(presentFile, "utf8"), context);
  return context.globalThis.SpiresDriverHub as {
    expandJobs: (booking: Record<string, unknown>) => Array<{ leg: string; booking: Record<string, unknown> }>;
    presentJob: (job: unknown, lists: unknown, now: Date) => { date: string; time: string };
    collectionDisplay: (booking: Record<string, unknown>, leg: string) => { date: string; time: string };
  };
}

describe("staged quote and Driver Hub compatibility", () => {
  const quote = { bookingType: "return", ...quotePublicJourney(ben) };
  const family = familyOperationalBooking(ben, "VgGN5YBJk0fMMEZxiwXx");

  it("keeps the stored openReturn flag and adds an explicit collection mode", () => {
    assert.equal(quote.openReturn, true);
    assert.equal(quote.returnDate, "2027-02-05");
    assert.equal(quote.returnCollectionMode, "flight_monitored");
    assert.equal(quote.returnFlightNumber, "CX255");
    assert.equal(quote.returnLandingTime, "06:50");
    assert.equal(quote.returnPickupTime, "");
    assert.equal(family.openReturn, true);
    assert.equal(family.returnDate, "2027-02-05");
    assert.equal(family.returnCollectionMode, "flight_monitored");
  });

  it("keeps Ben's return date visible on the currently deployed quote pages", () => {
    assert.match(liveQuoteReturnLine(quote), /2027-02-05/);
    assert.match(livePortalQuoteReturnLine(quote), /2027-02-05/);
    assert.match(liveQuoteReturnLine(quote), /Open return/);
  });

  it("lets updated quote pages prefer the flight-monitored collection mode", () => {
    const line = updatedQuoteReturnLine(quote);
    assert.match(line, /2027-02-05/);
    assert.match(line, /Flight-monitored collection/);
    assert.match(line, /CX255/);
    assert.match(line, /06:50/);
    assert.equal(line.includes("Open return"), false);
  });

  it("keeps the existing Driver Hub usable with the updated Family payload", () => {
    assert.equal(family.returnPickupTime, "");
    assert.equal(family.returnDateTime || "", "");
    assert.equal(family.paymentStatus, "paid");
    assert.equal(family.amountReceivedPence, 21200);
    assert.equal(family.actualFare, 212);
    const liveReturnDate = family.returnPickupTime || family.returnDateTime ? "dated from pickup" : "Date not recorded";
    assert.equal(liveReturnDate, "Date not recorded");
    assert.equal(Boolean(family.returnDate), true);
  });

  it("shows Ben's return date on the updated Driver Hub from the updated Family payload", () => {
    const hub = loadHub(path.join(root, "spires-website/js/office-jobs-present.js"));
    const jobs = hub.expandJobs(family);
    const shown = hub.presentJob(jobs.find((row) => row.leg === "return"), { drivers: [], vehicles: [] }, new Date("2026-12-24T10:00:00Z"));
    assert.match(shown.date, /5 February 2027/);
    assert.equal(shown.time, "Pickup after 06:50 scheduled arrival");
  });

  it("ships london-time.js with the updated Driver Hub and quote page", () => {
    const office = fs.readFileSync(path.join(root, "spires-website/office-jobs.html"), "utf8");
    const quotePage = fs.readFileSync(path.join(root, "spires-website/quote.html"), "utf8");
    assert.match(office, /london-time\.js\?v=1/);
    assert.match(office, /office-jobs-present\.js\?v=17/);
    assert.match(office, /office-jobs\.js\?v=24/);
    assert.match(quotePage, /london-time\.js\?v=1/);
    assert.equal(fs.existsSync(path.join(root, "spires-website/js/london-time.js")), true);
  });
});
