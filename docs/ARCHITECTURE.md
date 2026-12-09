# Architecture

Verified against production on 3 Dec 2026 where a host is named. Cloud Function and Firestore rule bodies were not downloaded.

| Production host | Directory | Platform |
| --- | --- | --- |
| `https://www.spires-taxis.com` | `spires-website/` | Vercel |
| `https://customer.spires-taxis.com` | `customer-app/` | Vercel |
| `https://spires-taxis.web.app` and `https://booking.spires-taxis.com` | `spires-admin-fresh/` | Firebase Hosting, and the same admin bundle on Vercel at `booking.` |
| `https://us-central1-spires-taxis.cloudfunctions.net` | `functions/` | Firebase, project `spires-taxis` |
| International preview | `spires-international/` | No public host confirmed |

`firebase.json` hosting publishes the admin build only. Do not deploy the marketing site with Firebase Hosting.

`booking-redirect/` did not answer on `booking.spires-taxis.com` during the check. That host served the office app.

One `bookings` document is one job. A return is more fields on that document. Admin create uses `addDoc`. `bookingNumber` is a display reference (`SP` plus base-36 time plus random characters), not the document id.

English and translated taxi forms call `submitWebsiteQuote` and stamp terms `2026-11-19`. The page language and landing path are stored with the request. `business-accounts.html` calls `submitBusinessAccountEnquiry` and does not create a taxi booking.

Admin PDFs and the terms screen use `spires-admin-fresh/src/generatedDocuments/bookingTerms.js`, generated from `functions/src/terms/bookingTerms.ts`. Current terms are `2026-11-19`. Versions `2026-11-15`, `2026-10-25`, and `previous-public` stay addressable. Current waiting is 50 minutes from verified landing, 15 minutes from an agreed pickup time, then £5 per started 15 minutes. A booking stamped `2026-11-15` keeps 60 minutes. Unstamped older bookings keep the legacy £10 per 30 minutes text.

The office payment control is a Shift4 link. Recording a payment does not charge the card. `createPaymentIntent` and `stripeWebhook` still respond on the functions host. Share’s Shift4 online API client is not implemented.

Customer terms, the public terms page, and the office app use version `2026-11-19`. The office app is the Firebase Hosting build of `spires-admin-fresh/`. `booking.spires-taxis.com` serves that same office app.

Workflow status prefers `status`, then `adminStatus`, then `customerStatus`. The customer app lists bookings with `uid` equal to the signed-in user.

Approved customer rules: `docs/policies/README.md`. Share product spec: `docs/share/SPEC.md`.

## Company finance

Office Finance is an admin-only screen in the existing office app. Customer invoices and school invoices stay where they are. Completed booking fares and `amountReceivedPence` remain the source for journey value and customer cash. Driver earnings are calculated from those journeys and stay separate from customer payment status.

Company expenses, commission drafts, settlements, driver National Insurance and bank details, and the finance audit live in `companyExpenses`, `commissionPlans`, `financeSettlements`, `driverPrivate`, and `financeAudit`. Rules allow admin read and write and refuse delete. Family devices cannot read them. A driver payment is not an operating expense, so it is not deducted again when estimated profit is commission minus operating expenses.

Commission drafts do not change agreed earnings. An approved settlement stores its own fare, commission and lines. Later booking edits do not rewrite it. Settlement statements are not tax invoices, self-billed invoices or payslips. Formal invoices stay off until the accountant confirms the arrangement. Management totals are provisional until principal or agent treatment is confirmed. The exports are structured records for the accountant. They are not an HMRC or Making Tax Digital submission.

The financial year selector assumes 1 April until a different company year is confirmed. The four known opening records are inserted only by an office action, and only when their document ids are absent. The ICO fee and Amazon furniture stay out of totals until their missing date or amount is confirmed. `driverOwnSettlements` returns approved statements for the signed-in driver only.
