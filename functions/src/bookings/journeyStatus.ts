/** One operational journey status for admin, Driver Hub, portal, email and reports. */

export type JourneyRecord = {
  status?: unknown;
  adminStatus?: unknown;
  customerStatus?: unknown;
  outboundStatus?: unknown;
  returnStatus?: unknown;
  bookingType?: unknown;
  returnTrip?: unknown;
  openReturn?: unknown;
  returnPickupTime?: unknown;
  quoteIssuedVersion?: unknown;
  quoteAcceptedVersion?: unknown;
  staffConfirmationReason?: unknown;
  source?: unknown;
  guestRequest?: unknown;
  paymentStatus?: unknown;
};

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function hasReturnLeg(data: JourneyRecord): boolean {
  if (data.openReturn === true && !text(data.returnPickupTime)) return false;
  return data.bookingType === "return" || data.returnTrip === true;
}

/** Cancelled and disputed journeys stay in that state even if older fields still say allocated. */
export function operationalJourneyStatus(data: JourneyRecord): string {
  const status = text(data.status);
  const adminStatus = text(data.adminStatus);
  const customerStatus = text(data.customerStatus);
  if ([status, adminStatus, customerStatus].includes("cancelled") || status === "cancelled") return "cancelled";
  if ([status, adminStatus, customerStatus].includes("disputed")) return "disputed";
  if (status === "completed") return "completed";
  const outbound = text(data.outboundStatus);
  const returning = text(data.returnStatus);
  if (!hasReturnLeg(data) && outbound === "completed") return "completed";
  if (hasReturnLeg(data) && outbound === "completed" && (returning === "completed" || returning === "cancelled")) {
    return "completed";
  }
  const primary = status || adminStatus || customerStatus || "pending";
  if (primary === "paid") return "needs_review";
  if (primary === "confirmed" && (adminStatus === "allocated" || adminStatus === "completed")) return adminStatus;
  return primary;
}

export function quoteAcceptanceRecorded(data: JourneyRecord): boolean {
  const issued = Number(data.quoteIssuedVersion) || 0;
  const accepted = Number(data.quoteAcceptedVersion) || 0;
  return issued > 0 && accepted === issued;
}

export function staffConfirmationRecorded(data: JourneyRecord): boolean {
  return text(data.staffConfirmationReason).length >= 3;
}

/**
 * A journey may be treated as confirmed only after the customer accepted the issued quote,
 * or staff recorded an explicit confirmation reason.
 * Terms acceptance and a vehicle upgrade are not quotation acceptance.
 * Office telephone jobs with no issued quote remain confirmable by the office entry itself.
 */
export function hasAuthorisedConfirmation(data: JourneyRecord): boolean {
  if (quoteAcceptanceRecorded(data) || staffConfirmationRecorded(data)) return true;
  const issued = Number(data.quoteIssuedVersion) || 0;
  const source = text(data.source);
  const guest = data.guestRequest === true || source === "website" || source === "customer_app";
  return !guest && issued === 0;
}

export function confirmationEmailAllowed(data: JourneyRecord): boolean {
  const status = operationalJourneyStatus(data);
  if (status === "cancelled" || status === "disputed" || status === "completed") return false;
  if (!["confirmed", "allocated"].includes(status)) return false;
  return hasAuthorisedConfirmation(data);
}

export function cancellationPatch(data: JourneyRecord & {
  driverId?: unknown;
  returnDriverId?: unknown;
  vehicleId?: unknown;
  returnVehicleId?: unknown;
}): Record<string, string> {
  const patch: Record<string, string> = {
    status: "cancelled",
    adminStatus: "cancelled",
    customerStatus: "cancelled",
    outboundStatus: text(data.outboundStatus) === "completed" ? "completed" : "cancelled",
  };
  if (hasReturnLeg(data)) {
    patch.returnStatus = text(data.returnStatus) === "completed" ? "completed" : "cancelled";
  }
  const driver = text(data.driverId);
  const returnDriver = text(data.returnDriverId);
  const vehicle = text(data.vehicleId);
  const returnVehicle = text(data.returnVehicleId);
  if (driver) patch.previousDriverId = driver;
  if (returnDriver) patch.previousReturnDriverId = returnDriver;
  if (vehicle) patch.previousVehicleId = vehicle;
  if (returnVehicle) patch.previousReturnVehicleId = returnVehicle;
  patch.driverId = "";
  patch.returnDriverId = "";
  patch.vehicleId = "";
  patch.returnVehicleId = "";
  return patch;
}
