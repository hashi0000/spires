export type DispatchBooking = {
  status?: string | null;
  adminStatus?: string | null;
  customerStatus?: string | null;
  phone?: string | null;
  hirerPhone?: string | null;
  guestRequest?: boolean;
  source?: string | null;
  quoteIssuedVersion?: number | null;
  quoteAcceptedVersion?: number | null;
  paymentRequirement?: string | null;
  amountRequestedPence?: number | null;
  amountReceivedPence?: number | null;
  issuedQuote?: { paymentRequirement?: string | null; amountRequestedPence?: number | null } | null;
  depositWaived?: boolean;
  dispatchOverrideReason?: string | null;
  quoteAcceptanceSubstatus?: string | null;
};

function workflowStatus(data: DispatchBooking): string {
  const values = [data.status, data.adminStatus, data.customerStatus].map((value) => String(value || ""));
  if (values.includes("cancelled")) return "cancelled";
  if (values.includes("disputed")) return "disputed";
  return String(data.status || data.adminStatus || data.customerStatus || "pending");
}

function storedPhone(data: DispatchBooking): string {
  return String(data.hirerPhone || data.phone || "").trim();
}

function paymentRequired(data: DispatchBooking): boolean {
  if (data.depositWaived === true) return false;
  return String(data.issuedQuote?.paymentRequirement || data.paymentRequirement || "") === "advance";
}

function paymentSatisfied(data: DispatchBooking): boolean {
  if (!paymentRequired(data)) return true;
  const required = Number(data.issuedQuote?.amountRequestedPence || data.amountRequestedPence || 0);
  return required > 0 && Number(data.amountReceivedPence || 0) >= required;
}

function quoteAccepted(data: DispatchBooking): boolean {
  const issued = Number(data.quoteIssuedVersion) || 0;
  return issued > 0 && Number(data.quoteAcceptedVersion) === issued;
}

function historicalConfirmed(data: DispatchBooking): boolean {
  return ["confirmed", "allocated", "completed"].includes(workflowStatus(data));
}

export function dispatchWarnings(data: DispatchBooking): string[] {
  const warnings: string[] = [];
  const status = workflowStatus(data);
  if (!storedPhone(data)) warnings.push("Missing telephone number.");
  if (paymentRequired(data) && !paymentSatisfied(data)) warnings.push("Outstanding deposit.");
  if (Number(data.quoteIssuedVersion) > 0 && !quoteAccepted(data) && status !== "quote_rejected" && status !== "cancelled") {
    warnings.push("Customer acceptance is not verified.");
  }
  if (status === "disputed") warnings.push("This booking is disputed and needs manual review.");
  if (status === "awaiting_deposit" || data.quoteAcceptanceSubstatus === "awaiting_payment") {
    warnings.push("The customer accepted. The booking is awaiting deposit.");
  }
  return warnings;
}

export function dispatchBlockReason(data: DispatchBooking): string {
  const status = workflowStatus(data);
  if (status === "cancelled" || status === "no_show") {
    return "This booking is cancelled or marked as a no show. Driver allocation stays blocked.";
  }
  if (status === "disputed") {
    return "This booking is disputed. Driver dispatch stays blocked until an admin reviews it.";
  }
  if (String(data.dispatchOverrideReason || "").trim().length >= 3) return "";
  if (historicalConfirmed(data)) return "";
  if (Number(data.quoteIssuedVersion) > 0 && !quoteAccepted(data) && status !== "quote_rejected") {
    return "Customer acceptance is not verified. Driver allocation stays blocked.";
  }
  if (paymentRequired(data) && !paymentSatisfied(data) && quoteAccepted(data)) {
    return "The required deposit has not been recorded. Driver allocation stays blocked.";
  }
  if (["pending", "awaiting_customer_confirmation", "awaiting_deposit", "customer_accepted", "quote_rejected"].includes(status)) {
    return "This booking is not confirmed. Driver allocation stays blocked.";
  }
  const guest = data.guestRequest === true || data.source === "website";
  if (guest && !storedPhone(data)) {
    return "A telephone number is required before a driver can be allocated.";
  }
  return "";
}
