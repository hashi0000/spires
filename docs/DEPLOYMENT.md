# Deployment

Do not deploy from this note alone. Confirm the target project before any command.

| Target | Project | Notes |
| --- | --- | --- |
| Marketing site | Vercel, `www.spires-taxis.com` | Root `spires-website/`. After a production deploy, follow `spires-website/INDEXNOW.md`. |
| Customer portal | Vercel, `customer.spires-taxis.com` | Root `customer-app/`. Domain and Firebase notes: `customer-app/DEPLOYMENT_GUIDE.md`. |
| Office app | Firebase Hosting `spires-taxis` | `firebase.json` `hosting.public` is `spires-admin-fresh/build`. Live bundle on 3 Dec 2026 was last modified 30 Nov 2026, older than local `89aba63`. `booking.spires-taxis.com` served that same bundle. |
| Functions | Firebase `spires-taxis`, `us-central1` | `firebase.json` predeploy runs lint and build in `functions/`. SMTP, Stripe, and the family PIN still read `functions.config()`. |

`spires-international/` had no confirmed production hostname. Do not treat a local file change as live.

Production admin hosting is behind this checkout. A functions or rules deploy was not compared to the deployed source.
