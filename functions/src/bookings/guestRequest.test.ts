import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CURRENT_BOOKING_TERMS } from '../terms/bookingTerms';
import { CURRENT_WAITING_VERSION } from "../airportWaitingPolicy";
import {
  confirmationBlockReason,
  commitGuestBooking,
  decideGuestClaim,
  guestClaimPatch,
  GuestDb,
  nextGuestRate,
  prepareGuestBooking,
} from "./guestRequest";
import { PAYMENT_REQUIRED_MESSAGE } from "./paymentMethod";

const today = "2026-11-02";
const now = Date.parse("2026-11-02T12:00:00Z");

function body(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    name: "Alex Stone",
    email: "alex@example.com",
    phone: "07776 897772",
    pickup: "1 High Street, Oxford",
    destination: "Heathrow Terminal 5",
    date: "2026-11-10",
    time: "09:30",
    vehicleType: "standard",
    passengers: "2",
    luggage: "1",
    bookingType: "one_way",
    paymentMethod: "cash",
    termsAccepted: true,
    termsVersion: CURRENT_BOOKING_TERMS.version,
    submissionId: "submission-00000001",
    ...overrides,
  };
}

function prepare(overrides: Record<string, unknown> = {}, claim = true) {
  return prepareGuestBooking(body(overrides), {
    now,
    todayYmd: today,
    bookingNumber: "SPTEST1234",
    claimToken: claim ? { token: "claim-token", hash: "claim-hash" } : null,
  });
}

class MemoryGuestDb implements GuestDb {
  bookings = new Map<string, Record<string, unknown>>();
  submissions = new Map<string, { bookingId: string; bookingNumber: string }>();
  rates = new Map<string, { count: number; windowStart: number }>();
  claims: { hash: string; bookingId: string; email: string }[] = [];

  async getSubmission(id: string) {
    return this.submissions.get(id) || null;
  }

  async getRate(key: string) {
    return this.rates.get(key) || null;
  }

  async insert(input: Parameters<GuestDb["insert"]>[0]) {
    if (input.submissionId && this.submissions.has(input.submissionId)) {
      const existing = this.submissions.get(input.submissionId)!;
      return { duplicate: true, ...existing };
    }
    this.bookings.set(input.bookingId, input.record);
    if (input.submissionId) {
      this.submissions.set(input.submissionId, { bookingId: input.bookingId, bookingNumber: input.bookingNumber });
    }
    this.rates.set(`ip:${input.ipHash}`, input.ipRate);
    this.rates.set(`contact:${input.contactHash}`, input.contactRate);
    if (input.claim) this.claims.push(input.claim);
    return { duplicate: false, bookingId: input.bookingId, bookingNumber: input.bookingNumber };
  }
}

describe("guest booking requests", () => {
  it("stores only validated consented attribution without copying contact data", () => {
    const result = prepare({ marketingAttribution: {
      consent: "granted", consentAt: now, capturedAt: now, expiresAt: now + 86400000,
      clientId: "123.456", gclid: "test-click", email: "private@example.com",
    } });
    assert.ok(result.ok && !result.spam);
    if (!result.ok || result.spam) return;
    const attribution = result.record.marketingAttribution as Record<string, unknown>;
    assert.equal(attribution.gclid, "test-click");
    assert.equal(attribution.email, undefined);
    const rejected = prepare({ marketingAttribution: { consent: "denied", gclid: "test-click" } });
    assert.ok(rejected.ok && !rejected.spam);
    if (rejected.ok && !rejected.spam) assert.equal(rejected.record.marketingAttribution, null);
  });

  it("accepts mobile only, landline only, and both, and rejects email only", () => {
    const emailOnly = prepare({ phone: "" });
    const mobile = prepare({ email: "", phone: "07776 897772" }, false);
    const landline = prepare({ email: "", phone: "01865 249000" }, false);
    const both = prepare({ phone: "+44 1865 249000" });
    assert.equal(emailOnly.ok, false);
    if (!emailOnly.ok) assert.match(emailOnly.error, /telephone number is required/i);
    for (const result of [mobile, landline, both]) {
      assert.equal(result.ok, true);
      if (!result.ok || result.spam) return;
      assert.equal(result.record.status, "pending");
      assert.equal(result.record.guestRequest, true);
      assert.equal(result.record.uid, undefined);
      assert.equal("uid" in result.record, false);
    }
    if (!mobile.ok || mobile.spam || !landline.ok || landline.spam || !both.ok || both.spam) {
      return;
    }
    assert.equal(mobile.record.contactBy, "phone");
    assert.equal(mobile.claim, null);
    assert.equal(landline.record.phone, "01865249000");
    assert.equal(both.record.contactBy, "both");
    assert.equal(both.record.phone, "+441865249000");
  });

  it("rejects placeholder telephone numbers and still requires a telephone number when email is missing", () => {
    const placeholder = prepare({ phone: "00000000000" });
    assert.equal(placeholder.ok, false);
    const missing = prepare({ email: "", phone: "" });
    assert.equal(missing.ok, false);
    if (missing.ok) return;
    assert.match(missing.error, /telephone number is required/i);
  });

  it("stores how the customer heard about us and ignores an unknown answer", () => {
    const chosen = prepare({ heardAbout: "google", heardAboutDetail: "should not be kept" });
    assert.equal(chosen.ok, true);
    if (!chosen.ok || chosen.spam) return;
    assert.equal(chosen.record.heardAbout, "google");
    assert.equal(chosen.record.heardAboutDetail, "");
    const other = prepare({ heardAbout: "other", heardAboutDetail: "  Hotel card  " });
    assert.equal(other.ok, true);
    if (!other.ok || other.spam) return;
    assert.equal(other.record.heardAbout, "other");
    assert.equal(other.record.heardAboutDetail, "Hotel card");
    const blank = prepare({ heardAbout: "billboard" });
    assert.equal(blank.ok, true);
    if (!blank.ok || blank.spam) return;
    assert.equal(blank.record.heardAbout, undefined);
  });

  it("requires an explicit passenger count and accepts no luggage", () => {
    const missingPassengers = prepare({ passengers: "" });
    assert.equal(missingPassengers.ok, false);
    const missingLuggage = prepare({ luggage: "" });
    assert.equal(missingLuggage.ok, false);
    const noLuggage = prepare({ luggage: "0", rav4UpgradeRequested: "yes" });
    assert.equal(noLuggage.ok, true);
    if (!noLuggage.ok || noLuggage.spam) return;
    assert.equal(noLuggage.record.luggage, 0);
    assert.equal(noLuggage.record.rav4UpgradeStatus, "requested");
    assert.equal(noLuggage.record.rav4SupplementPence, 1000);
    assert.equal(noLuggage.record.additionalCharges, undefined);
    const tooMany = prepare({ passengers: "5" });
    assert.equal(tooMany.ok, false);
  });

  it("does not create a retail booking until a payment method is chosen", () => {
    const missing = prepare({ paymentMethod: "" });
    assert.equal(missing.ok, false);
    if (missing.ok) return;
    assert.equal(missing.error, PAYMENT_REQUIRED_MESSAGE);
    const placeholder = prepare({ paymentMethod: "Please choose" });
    assert.equal(placeholder.ok, false);
    const chosen = prepare({ paymentMethod: "card" });
    assert.equal(chosen.ok, true);
    if (!chosen.ok || chosen.spam) return;
    assert.equal(chosen.record.paymentMethod, "card");
  });

  it("keeps a request pending and does not invent a login", () => {
    const result = prepare({ vehicleType: "8_seater", passengers: "6", luggage: "4" });
    assert.equal(result.ok, true);
    if (!result.ok || result.spam) return;
    assert.equal(result.record.vehicleType, "8_seater");
    assert.equal(result.record.passengers, 6);
    assert.equal(result.record.paymentStatus, "pending");
    assert.equal(result.record.adminStatus, "pending");
    assert.equal(result.record.accountLinked, false);
    assert.equal(result.record.source, "website");
  });

  it("returns the same booking when the same submission is sent again", async () => {
    const db = new MemoryGuestDb();
    const prepared = prepare();
    assert.equal(prepared.ok, true);
    if (!prepared.ok || prepared.spam) return;
    const first = await commitGuestBooking(db, prepared, { now, ipHash: "ip", bookingId: "booking-1" });
    const second = await commitGuestBooking(db, prepared, { now, ipHash: "ip", bookingId: "booking-2" });
    assert.equal(first.ok && second.ok, true);
    if (!first.ok || !second.ok) return;
    assert.equal(second.duplicate, true);
    assert.equal(second.bookingId, "booking-1");
    assert.equal(second.claimToken, "");
    assert.equal(db.bookings.size, 1);
  });

  it("stops a burst of requests without losing the ones already saved", async () => {
    const db = new MemoryGuestDb();
    let saved = 0;
    for (let i = 0; i < 9; i += 1) {
      const prepared = prepare({ submissionId: `submission-${String(i).padStart(8, "0")}` });
      if (!prepared.ok || prepared.spam) throw new Error("prepare failed");
      const result = await commitGuestBooking(db, prepared, { now, ipHash: "same-ip", bookingId: `booking-${i}` });
      if (result.ok) saved += 1;
      else assert.equal(result.status, 429);
    }
    assert.equal(saved, 8);
    assert.equal(db.bookings.size, 8);
  });

  it("links only the booking on the claim and requires the same email", () => {
    const own = decideGuestClaim({
      claim: { bookingId: "booking-1", email: "alex@example.com", used: false, expiresAt: now + 1000 },
      accountEmail: "Alex@Example.com",
      now,
    });
    const other = decideGuestClaim({
      claim: { bookingId: "booking-2", email: "sam@example.com", used: false, expiresAt: now + 1000 },
      accountEmail: "alex@example.com",
      now,
    });
    const used = decideGuestClaim({
      claim: { bookingId: "booking-1", email: "alex@example.com", used: true, expiresAt: now + 1000 },
      accountEmail: "alex@example.com",
      now,
    });
    assert.deepEqual(own, { ok: true, bookingId: "booking-1" });
    assert.equal(other.ok, false);
    assert.equal(used.ok, false);
    assert.deepEqual(guestClaimPatch("user-1"), { uid: "user-1", accountLinked: true });
    assert.equal(Object.keys(guestClaimPatch("user-1")).includes("email"), false);
  });
});

describe("stops and open returns", () => {
  it("keeps an open return pending without a made up time", () => {
    const result = prepare({
      bookingType: "return",
      openReturn: true,
      returnDate: "2026-11-12",
      returnTime: "00:00",
      returnPickupLocation: "Heathrow Terminal 5",
      returnDestination: "1 High Street, Oxford",
      returnNoticeNote: "Customer will contact the driver when ready",
      stops: [
        { type: "pickup", address: "1 High Street, Oxford" },
        { type: "dropoff", address: "Headington, Oxford" },
        { type: "dropoff", address: "Heathrow Terminal 5" },
      ],
    });
    assert.equal(result.ok, true);
    if (!result.ok || result.spam) return;
    assert.equal(result.record.status, "pending");
    assert.equal(result.record.openReturn, true);
    assert.equal(result.record.returnPickupTime, "");
    assert.equal(result.record.returnDateTime, "");
    assert.equal(result.record.returnDate, "2026-11-12");
    assert.equal(result.record.extraStops, true);
    assert.equal(String(result.record.openReturnNotice).includes("outside Oxford"), true);
    assert.equal(String(result.record.returnPickupTime).includes("00:00"), false);
  });

  it("stores an opaque website reference and drops anything else", () => {
    const kept = prepare({ websiteEnquiryRef: "ST-AB23CD" });
    assert.equal(kept.ok, true);
    if (!kept.ok || kept.spam) return;
    assert.equal(kept.record.websiteEnquiryRef, "ST-AB23CD");
    const dropped = prepare({ websiteEnquiryRef: "gclid=abc" });
    assert.equal(dropped.ok, true);
    if (!dropped.ok || dropped.spam) return;
    assert.equal(dropped.record.websiteEnquiryRef, undefined);
  });
});

describe("executive Heathrow requests", () => {
  function prepareExecutive(overrides: Record<string, unknown> = {}, enabled = true) {
    return prepareGuestBooking(body({ vehicleType: "executive", passengers: "2", ...overrides }), {
      now,
      todayYmd: today,
      bookingNumber: "SPTEST1234",
      claimToken: { token: "claim-token", hash: "claim-hash" },
      executiveEnabled: enabled,
    });
  }

  it("stays closed unless the service is explicitly enabled", () => {
    const closed = prepareExecutive({}, false);
    assert.equal(closed.ok, false);
    if (closed.ok) return;
    assert.match(closed.error, /not open for booking/);
  });

  it("stores a published Oxford one way fare as a request, not a confirmed fare", () => {
    const result = prepareExecutive();
    assert.equal(result.ok, true);
    if (!result.ok || result.spam) return;
    assert.equal(result.record.status, "pending");
    assert.equal(result.record.customerStatus, "awaiting_availability");
    assert.equal(result.record.adminStatus, "awaiting_availability");
    assert.equal(result.record.vehicleType, "executive");
    assert.equal(result.record.serviceType, "executive");
    assert.equal(result.record.airport, "heathrow");
    assert.equal(result.record.executiveAvailability, "awaiting_confirmation");
    assert.equal(result.record.executiveFareStatus, "published");
    assert.equal(result.record.executiveArea, "oxford");
    assert.equal(result.record.proposedFarePounds, 150);
    assert.equal(result.record.actualFare, undefined);
    assert.equal(result.record.paymentStatus, "pending");
    assert.equal(result.record.marketingAttribution, null);
  });

  it("uses the published return total and keeps attribution", () => {
    const result = prepareExecutive({
      bookingType: "return",
      returnDate: "2026-11-12",
      returnTime: "16:00",
      returnPickupLocation: "Heathrow Terminal 5",
      returnDestination: "1 High Street, Oxford",
      marketingAttribution: {
        consent: "granted",
        consentAt: now,
        capturedAt: now,
        expiresAt: now + 86400000,
        gclid: "exec-click",
        email: "private@example.com",
      },
    });
    assert.equal(result.ok, true);
    if (!result.ok || result.spam) return;
    assert.equal(result.record.proposedFarePounds, 290);
    assert.equal(result.record.bookingType, "return");
    const attribution = result.record.marketingAttribution as Record<string, unknown>;
    assert.equal(attribution.gclid, "exec-click");
    assert.equal(attribution.email, undefined);
  });

  it("quotes other Heathrow areas without inventing a fare", () => {
    const result = prepareExecutive({ pickup: "Kidlington, Oxfordshire", destination: "Heathrow Terminal 2" });
    assert.equal(result.ok, true);
    if (!result.ok || result.spam) return;
    assert.equal(result.record.executiveFareStatus, "quote_required");
    assert.equal(result.record.executiveArea, "");
    assert.equal("proposedFarePounds" in result.record, false);
    assert.equal(result.record.actualFare, undefined);
  });

  it("rejects other airports and an oversized passenger count", () => {
    const gatwick = prepareExecutive({ destination: "Gatwick Airport" });
    assert.equal(gatwick.ok, false);
    if (!gatwick.ok) assert.match(gatwick.error, /Heathrow/);
    const tooMany = prepareExecutive({ passengers: "9" });
    assert.equal(tooMany.ok, false);
  });

  it("leaves a Standard Car booking unchanged", () => {
    const result = prepare({ vehicleType: "standard", passengers: "2" });
    assert.equal(result.ok, true);
    if (!result.ok || result.spam) return;
    assert.equal(result.record.vehicleType, "standard");
    assert.equal(result.record.adminStatus, "pending");
    assert.equal(result.record.serviceType, undefined);
    assert.equal(result.record.proposedFarePounds, undefined);
  });
});

describe("return quotation gaps", () => {
  const monitored = {
    bookingType: "return",
    pickup: "Witney",
    destination: "Heathrow Terminal 3",
    date: "2027-01-26",
    time: "13:00",
    returnDate: "2027-02-05",
    returnPickupLocation: "Heathrow Terminal 3",
    returnDestination: "Witney",
    returnAirportCollection: true,
    returnCollectionLocationKind: "terminal",
    returnCollectionArrangement: "flight_monitored",
    waitingPolicyVersion: CURRENT_WAITING_VERSION,
  };

  it("accepts a flight-monitored return landing without inventing a pickup time", () => {
    const result = prepare({
      ...monitored,
      returnTime: "",
      returnFlightNumber: "CX255",
      returnLandingTime: "06:50",
    });
    assert.equal(result.ok, true);
    if (!result.ok || result.spam) return;
    assert.equal(result.record.status, "pending");
    assert.equal(result.record.returnPickupTime, "");
    assert.equal(result.record.returnDateTime, "");
    assert.equal(result.record.returnLandingTime, "06:50");
    assert.equal(result.record.returnFlightNumber, "CX255");
    assert.equal(result.record.returnArrivalDate, "2027-02-05");
    assert.equal(result.record.returnCollectionLocation, "Heathrow Terminal 3");
    assert.equal(result.record.returnCollectionArrangement, "flight_monitored");
    assert.equal(result.record.returnTimeToBeConfirmed, false);
    assert.equal(result.record.returnFlightDetailsToFollow, false);
    assert.equal(result.record.requestFollowUp, "");
    assert.equal(confirmationBlockReason(result.record), "");
    assert.equal(String(result.record.returnPickupTime).includes("00:00"), false);
  });

  it("keeps a same-day landing that is earlier than the outbound pickup off the pickup clock", () => {
    const result = prepare({
      ...monitored,
      date: "2027-02-05",
      returnTime: "06:50",
      returnFlightNumber: "CX255",
    });
    assert.equal(result.ok, true);
    if (!result.ok || result.spam) return;
    assert.equal(result.record.returnPickupTime, "");
    assert.equal(result.record.returnLandingTime, "06:50");
  });

  it("accepts an unknown return time and missing flight details, and blocks confirmation", () => {
    const result = prepare({
      ...monitored,
      openReturn: true,
      returnTime: "",
      returnFlightNumber: "",
    });
    assert.equal(result.ok, true);
    if (!result.ok || result.spam) return;
    assert.equal(result.record.returnPickupTime, "");
    assert.equal(result.record.returnTimeToBeConfirmed, true);
    assert.equal(result.record.returnFlightDetailsToFollow, true);
    assert.match(String(result.record.requestFollowUp), /Return time to be confirmed/);
    assert.match(String(result.record.requestFollowUp), /Flight details to follow/);
    assert.match(confirmationBlockReason(result.record), /stay blocked/);
    assert.equal(String(result.record.returnPickupTime).includes("00:00"), false);
  });

  it("ignores return fields after the journey is changed back to one way", () => {
    const result = prepare({
      ...monitored,
      bookingType: "one_way",
      returnTime: "",
      returnFlightNumber: "",
    });
    assert.equal(result.ok, true);
    if (!result.ok || result.spam) return;
    assert.equal(result.record.bookingType, "one_way");
    assert.equal(result.record.returnPickupTime, "");
    assert.equal(result.record.returnTimeToBeConfirmed, false);
  });

  it("still requires the fixed-time acknowledgement when a return clock time is set", () => {
    const result = prepare({
      ...monitored,
      returnCollectionArrangement: "fixed_time",
      returnTime: "16:00",
      returnFixedTimeAcknowledged: false,
    });
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.match(result.error, /will not be flight monitored/);
  });
});

describe("guest request rate window", () => {
  it("resets after the window", () => {
    const first = nextGuestRate(null, now);
    const blocked = nextGuestRate({ count: 8, windowStart: now }, now + 1000);
    const reset = nextGuestRate({ count: 8, windowStart: now }, now + 60 * 60 * 1000);
    assert.equal(first.allowed, true);
    assert.equal(blocked.allowed, false);
    assert.equal(reset.allowed, true);
    assert.equal(reset.next.count, 1);
  });
});
