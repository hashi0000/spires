# Driver Hub operational audit

Local work only. Nothing here was deployed, committed, or written to a live booking. No real customer notification was sent. Ben’s `openReturn` flag and all historical booking times were left unchanged.

## Go / no-go

**Go for a staged production release, after explicit authorisation.**

The three release blockers are resolved locally and the regression suites passed. Production is still the previous release. Do not deploy, commit, or write live booking records until that authorisation is given.

## Resolution of the release blockers

### 1. Quote payload compatibility

`quotePublic` again returns the stored `openReturn` flag. Live quote pages still use that flag to show a dated return with no pickup time.

The payload now also includes `collectionMode` and `returnCollectionMode`:

- `fixed_time`
- `flight_monitored`
- `flexible`

Updated quote pages, the customer portal and Driver Hub prefer those fields. They fall back to the stored collection arrangement when an older payload has no mode field.

Ben’s stored shape is unchanged: `openReturn` true, return date 5 February 2027, CX255, scheduled arrival 06:50, no fixed pickup time. The updated payload reports `openReturn: true` and `returnCollectionMode: "flight_monitored"`.

### 2. Family reminder classification

Flight-monitored collections now take precedence over the legacy `openReturn` flag. Ben’s return can produce “Return scheduled arrival in the next hour”, labelled as not a verified landing. It does not produce “Collection time still to be confirmed”.

A genuine flexible return still gets the 08:00 London confirmation follow-up. No pickup time is invented. A scheduled landing is not treated as a verified actual landing.

### 3. Finalised waiting charges

`familyTripAction` and `driverTripAction` now share `finalisedChargesBlock`. Ordinary timing actions are refused after charges are finalised. Closeout and payment remain available. Timing patches do not change the agreed fare, payment ledger or additional charges.

Family Firestore writes of timing fields are also refused after charges are finalised. Staff retain the existing office correction path. Permissions were tightened, not broadened.

## Compatibility test results

Verified locally on 24 December 2026 with Ben’s stored booking shape:

| Stage | Result |
| --- | --- |
| Existing quote page against updated Functions | Return date `2027-02-05` remains visible as `Open return on 2027-02-05`. |
| Existing customer portal quote page against updated Functions | Return date remains visible. |
| Existing Driver Hub against updated Functions | Extra Family payload fields are ignored. Payment remains paid £212. Live dating still depends on a pickup time, so Ben’s return stays undated until the website deploy. That is the current live display, not a new regression. |
| Updated Driver Hub against updated Functions | Return date 5 February 2027, pickup after 06:50 scheduled arrival, not a verified landing. |
| Updated quote pages against updated Functions | Flight-monitored collection, CX255, 06:50, return date visible. |

Local asset check: `office-jobs.html` loads `london-time.js?v=1`, `office-jobs-present.js?v=17` and `office-jobs.js?v=24`. `quote.html` loads `london-time.js?v=1`. Those files returned HTTP 200 from a local static server.

Cached older clients: `/office-jobs` is `private, max-age=0, must-revalidate`. The Driver Hub service worker is network-first. Script query versions were bumped so a reload picks up the new files.

Rollback compatibility:

- Updated Functions with the current live website and portal keep quote dates and Family closeout working.
- Restoring the previous website after a Functions deploy returns to the current live Driver Hub behaviour. Family timing then uses the previous direct write path, which the tightened rules still protect after finalised charges.
- Restoring Functions while the new Driver Hub is still live would break Family timing buttons. Roll the website back first, then Functions.

## Tests

- Functions: 472 passed, 81 suites.
- Driver Hub presentation tests, including Ben’s return.
- London time tests under America/New_York, Asia/Tokyo, Asia/Dubai and Europe/London.
- Admin: 40 suites, 264 tests. Production build succeeded with the existing unused-variable and loop-function warnings.
- Customer portal: 2 signup tests. Production build succeeded.
- Firestore rules emulator: permitted and rejected access passed, including refusal of a Family timing write after finalised charges.
- Quote and Driver Hub contract tests covering the five client and Functions combinations above.
- Reminder tests for Ben before arrival, after arrival, verified landing, delay, passenger ready, passenger onboard, completed, cancelled, and a genuine flexible return.

## Deployment commands and sequence

Do not run these until the release is authorised. Do not commit `functions/lib`, `sitemap.xml`, `firebase.local-emulators.json`, `functions/.secret.local`, helper scripts, or the dry-run correction scripts.

A push to `main` can publish both Vercel projects. Deploy Functions from the authorised commit before that push, so stage 1 is existing website and portal with updated Functions.

1. Review and commit only the intended source files.
2. Deploy Functions:

```
npx --yes firebase-tools@13.35.1 deploy --only functions --project spires-taxis --non-interactive
```

3. Confirm live Family closeout still works on the current Driver Hub, and that a live quote link still shows Ben’s return date. Use read-only checks unless a later approval names a synthetic test booking.
4. Deploy the tightened Firestore rules:

```
npx --yes firebase-tools@13.35.1 deploy --only firestore:rules --project spires-taxis --non-interactive
```

5. Push `main` so Vercel can publish the website and Driver Hub. Confirm `/office-jobs` loads `london-time.js?v=1`, `office-jobs-present.js?v=17` and `office-jobs.js?v=24`.
6. Ask Family devices to reload.
7. Build and deploy Admin:

```
npm run build
npx --yes firebase-tools@13.35.1 deploy --only hosting --project spires-taxis --non-interactive
```

Run the Admin build from `spires-admin-fresh`. Run the Firebase deploy from the repository root.
8. If the customer portal did not already publish with the same `main` push, publish project `spires-2`.
9. Smoke-test with read-only checks and approved test data only.

## Rollback commands and sequence

1. Restore the previous website and customer portal first, either by reverting the release commit and pushing `main`, or by using the Vercel rollback for those two projects.
2. Restore the previous Admin hosting build:

```
npx --yes firebase-tools@13.35.1 deploy --only hosting --project spires-taxis --non-interactive
```

Use the previous authorised Admin build.
3. Restore the previous Functions and Firestore rules from the previous authorised commit:

```
npx --yes firebase-tools@13.35.1 deploy --only functions,firestore:rules --project spires-taxis --non-interactive
```

Do not roll back by editing live booking times. A mistaken Family timestamp can be corrected with a reason. Do not delete the booking.

## Remaining non-critical limitations

- Live Driver Hub still has the old date logic until the website deploy. Family users will not see Ben’s return date until that stage.
- Ben’s record still has `openReturn` true. Display and reminders now follow the flight-monitored arrangement. The dry-run review must not be executed without approval.
- The 25 December Heathrow booking remains stored at 08:00 UK. Historical times must not be rewritten.
- Assigned-driver push is not available. Family devices are not the assigned driver’s phone.
- A real phone notification, physical-phone offline reconnection, and simultaneous live Admin and Driver Hub edits have not been tested.
- Waiting policy numbers are unchanged.
- T Yang and Kristina Liman remain separate read-only data reviews.
- `returnDate` and `returnArrivalDate` equality queries were not production-verified. Firestore normally indexes a single-field equality query automatically.
- After charges are finalised, an office correction still uses the existing staff path. Driver Hub timing buttons now refuse that edit and ask for the office.

## Production smoke tests requiring explicit approval

Read-only unless a later approval names a synthetic test booking:

- Family PIN sign-in still opens Family jobs.
- Driver sign-in still shows only assigned trips.
- After the Functions deploy, a live quote link still shows Ben’s return date.
- After the website deploy, Ben’s return shows 5 February 2027, CX255, terminal 3, and pickup after 06:50 scheduled arrival, not a verified landing.
- Ben’s £212 paid receipt is not shown as outstanding.
- A UK time stored as `08:00Z` still displays as 08:00 on a non-UK device after the website and portal deploys.
- Family closeout on the old website still succeeds against the new Functions, using a synthetic booking only if authorised.
- After the website deploy, Family Driver ready survives reload on a synthetic booking only.
- A Family timing write is refused on a synthetic booking whose waiting charges are already finalised, if such a test record is approved.
- No customer email, SMS or WhatsApp is sent by a timing action.
- Do not press timing, completion or payment buttons on Ben, the Christmas booking, T Yang, or Kristina Liman.
- Do not correct Ben’s legacy flag or any historical booking time as part of this release.

## Proposed commit contents

Include the Driver Hub, quote, portal, Admin, Functions source, tests, tightened `firestore.rules`, and this report.

Leave out `functions/lib`, `sitemap.xml`, emulator configuration, secrets, temporary helper scripts, and the dry-run correction scripts.
