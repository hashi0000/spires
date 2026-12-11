export const RETAIL_PAYMENT_METHODS = ["cash", "card", "bank transfer", "undecided"] as const;

export const PAYMENT_REQUIRED_MESSAGE = "Please choose how you'd like to pay.";

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function normalisePaymentMethod(value: unknown): string {
  return text(value).toLowerCase().replace(/_/g, " ").replace(/\s+/g, " ");
}

function accountText(record: Record<string, unknown>): string {
  return ["name", "company", "organisation", "organization", "accountName", "billingAccount", "accountCode", "firstName", "lastName", "displayName"]
    .map((key) => text(record[key]))
    .join(" ")
    .toLowerCase();
}

/** UKG and EduGuard are invoiced on their saved account arrangement, not a retail payment choice. */
export function savedAccountBilling(record: Record<string, unknown> | null | undefined): string | null {
  if (!record) return null;
  const label = accountText(record);
  const account = /\bedu\s*guard\b/.test(label) || /\bukg\b/.test(label);
  if (!account) return null;
  return text(record.billingArrangement) || text(record.paymentTerms) || "account";
}

export function resolveRetailPayment(value: unknown): { ok: true; paymentMethod: string } | { ok: false; error: string } {
  const paymentMethod = normalisePaymentMethod(value);
  if (!RETAIL_PAYMENT_METHODS.includes(paymentMethod as (typeof RETAIL_PAYMENT_METHODS)[number])) {
    return { ok: false, error: PAYMENT_REQUIRED_MESSAGE };
  }
  return { ok: true, paymentMethod };
}
