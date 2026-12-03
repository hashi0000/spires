# Local development

Use the Node version in the package you are running (`functions/package.json`, `customer-app/package.json`, `spires-admin-fresh/package.json`).

Firebase emulators are declared in `firebase.json`: Functions 5001, Firestore 8080, Auth 9099, Storage 9199, UI 4000. App Hosting uses `spires-website` in this checkout.

`functions/src` is the source. `functions/lib` is compiled output.

Shared customer numbers start in `service-policy.json` and `customer-facing-labels.json`. Sync with `node tools/sync-service-policy.cjs`. Check with `npm run policy:check` in `spires-website/`. That check does not compare `CURRENT_BOOKING_TERMS` in `spires-admin-fresh/src/utils/bookingTerms.ts` with `functions/src/terms/bookingTerms.ts`.

Do not put secrets in the repo. Local env files are gitignored.
