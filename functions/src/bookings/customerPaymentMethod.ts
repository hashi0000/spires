/** Payment methods a customer may choose on the portal or website booking form. */
export const CUSTOMER_PAYMENT_METHODS = ["cash", "card", "bank transfer", "undecided"] as const;

export type CustomerPaymentMethod = (typeof CUSTOMER_PAYMENT_METHODS)[number];

export const CUSTOMER_PAYMENT_REQUIRED_MESSAGE = "Please choose how you'd like to pay.";

export function normaliseCustomerPaymentMethod(
  value: unknown
): { ok: true; method: CustomerPaymentMethod } | { ok: false; error: string } {
  const raw = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (!raw) return { ok: false, error: CUSTOMER_PAYMENT_REQUIRED_MESSAGE };
  if ((CUSTOMER_PAYMENT_METHODS as readonly string[]).includes(raw)) {
    return { ok: true, method: raw as CustomerPaymentMethod };
  }
  return { ok: false, error: CUSTOMER_PAYMENT_REQUIRED_MESSAGE };
}
