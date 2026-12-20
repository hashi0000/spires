/** Keep in step with functions/src/quotes/quoteWorkflow.ts */

type BookingWorkflow = {
  status?: string | null;
  adminStatus?: string | null;
  customerStatus?: string | null;
  outboundStatus?: string | null;
  returnStatus?: string | null;
  bookingType?: string | null;
  returnTrip?: boolean | null;
};

/** Main status wins. Preserve the historical confirmed/admin-allocated representation. */
export function effectiveWorkflowStatus(data: BookingWorkflow): string {
  const primary = data.status || data.adminStatus || data.customerStatus || "pending";
  if (primary === "cancelled" || data.status === "cancelled" || data.customerStatus === "cancelled" || data.adminStatus === "cancelled") {
    return "cancelled";
  }
  if (primary === "disputed" || data.adminStatus === "disputed" || data.customerStatus === "disputed") return "disputed";
  if (primary === "completed") return "completed";
  const hasReturn = data.bookingType === "return" || data.returnTrip === true;
  if (!hasReturn && data.outboundStatus === "completed") return "completed";
  if (hasReturn && data.outboundStatus === "completed" && (data.returnStatus === "completed" || data.returnStatus === "cancelled")) return "completed";
  if (primary === "paid") return "needs_review";
  if (primary === "confirmed" && ["allocated", "completed"].includes(data.adminStatus || "")) {
    return data.adminStatus!;
  }
  return primary;
}

export function bookingMatchesStatusFilter(booking: BookingWorkflow, filter: string): boolean {
  return !filter || filter === "all" || effectiveWorkflowStatus(booking) === filter;
}

export function workflowStatusLabel(status: string | null | undefined): string {
  switch (status) {
    case "pending":
      return "Pending";
    case "awaiting_customer_confirmation":
      return "Awaiting customer acceptance";
    case "customer_accepted":
      return "Customer accepted";
    case "awaiting_deposit":
      return "Awaiting deposit";
    case "quote_rejected":
      return "Quote declined";
    case "confirmed":
      return "Confirmed";
    case "allocated":
      return "Allocated";
    case "completed":
      return "Completed";
    case "cancelled":
      return "Cancelled";
    case "disputed":
      return "Disputed";
    case "no_show":
      return "No show";
    case "paid":
      return "Paid";
    case "needs_review":
      return "Needs review";
    default:
      return status ? status.charAt(0).toUpperCase() + status.slice(1) : "Pending";
  }
}

export function workflowBadgeClass(status: string | null | undefined): string {
  if (status === "awaiting_customer_confirmation" || status === "awaiting_deposit" || status === "customer_accepted") return "badge-awaiting";
  if (status === "quote_rejected" || status === "disputed" || status === "no_show") return "badge-quote-rejected";
  if (status === "paid" || status === "needs_review") return "badge-awaiting";
  return `badge-${status || "pending"}`;
}
