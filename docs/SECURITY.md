# Security

The repo is public. Do not commit driver codes, payment credentials, customer data, or private operating notes. Private ops stay outside this repo (`docs/ops/README.md`).

Office access is an allow-list of two account emails, copied in `firestore.rules` (`isStaff` and `isAdmin` are the same list), `spires-admin-fresh/src/utils/staffAccess.ts`, and `functions/src/quotes/quoteWorkflow.ts`, plus Share, school invoices, offers, and advertising spend. Production rules were not downloaded on 3 Dec 2026, so the live list was not compared with the checkout.

Staff booking updates must increment `revision`. The staff rule does not restrict which fields change. Quote actions re-check the allow-list inside functions.

Clients cannot read `emailJobs`, `quoteTokens`, `termsTokens`, or `bookings/{id}/audit`.

The customer portal reads bookings whose `uid` is the signed-in user. Customers cannot delete bookings.

Card charging through `createPaymentIntent` still exists as a deployed function. The office screen records a Shift4 link and does not charge the card from that control. A pasted link is not proof of payment until the payment is recorded.

Family-device rules exist. `FamilyJobs.tsx` is not mounted from `spires-admin-fresh/src/App.tsx`.
