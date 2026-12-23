# Publishing HerdGuard as an Installable Progressive Web App (PWA)

HerdGuard is an **installable Progressive Web App (PWA)** that farmers can install directly from its HTTPS website on supported Android phones, iPhones/iPads, tablets, and desktop computers.

> **Important scope note:** A Progressive Web App installs directly from the browser — it is **not** a native app-store application and does not appear on Google Play or the Apple App Store unless you complete a separate native packaging and store publishing process (see [Optional Future App-Store Packaging](#optional-future-app-store-packaging) below).

---

## 1. Prerequisites for Browser Installation

Modern browsers only treat a site as an installable PWA when all of the following are true:

1. **HTTPS with a valid TLS certificate** (except `http://localhost` / `http://127.0.0.1` for local testing). Plain `http://` public sites cannot register Service Workers or show the browser install prompt.
2. **Valid Web App Manifest (`/manifest.json`)** served with `Content-Type: application/manifest+json; charset=utf-8`, including `name`, `short_name`, `start_url`, `display: "standalone"`, `theme_color`, `background_color`, and PNG icons (`192x192`, `512x512`, and `maskable` `512x512`).
3. **Registered Service Worker (`/sw.js`)** served from the site root with `Cache-Control: no-cache, no-store, must-revalidate` and `Service-Worker-Allowed: /`.
4. **Offline app-shell response** so opening the installed app without connectivity loads the cached UI cleanly.

All of these are pre-configured in HerdGuard (`public/manifest.json`, `public/sw.js`, `public/icons/`, `server.py`, `vercel.json`, and `netlify.toml`).

---

## 2. Recommended Secure Publishing Steps

### Option A — Deploy to Vercel (Automatic HTTPS + Serverless API)
1. Push your repository to GitHub (never commit `.env.local` or secrets).
2. Import the repository in **Vercel** — Vercel reads `vercel.json`, publishes `public/`, routes `/api/*` to `api/index.py`, and applies the PWA headers automatically.
3. Configure **Environment Variables** in Vercel Project Settings:
   - `HERDGUARD_SESSION_SECRET` — strong random 64-character hex string
   - `HERDGUARD_DEMO_MODE` — `true` (demo) or `false` (production)
   - `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` (server-only)
   - `GOOGLE_MAPS_API_KEY` (optional, restricted in Google Cloud Console to your Vercel HTTPS referrer origin and Maps JavaScript API)
4. Attach your custom domain (e.g., `https://herdguard.yourfarm.com`) and verify HTTPS TLS is active.

### Option B — Deploy to Render / Railway / Fly.io (Persistent Python Server)
1. Connect the GitHub repo using `render.yaml` / `Procfile` (`web: python server.py`).
2. Set the same server environment variables above and attach a persistent disk mounted at `HERDGUARD_DATA_DIR` for SQLite (or sync to Supabase PostgreSQL).
3. Ensure the platform enforces **HTTP → HTTPS redirects** and forwards `X-Forwarded-Proto: https` (so `server.py` automatically appends `; Secure` to `HttpOnly` session cookies).

### Option C — Self-Hosted Reverse Proxy (Caddy or Nginx)
Run `python server.py` bound to `127.0.0.1:8080` behind **Caddy** (automatic Let's Encrypt HTTPS) or **Nginx**:
- Redirect all port 80 HTTP traffic to port 443 HTTPS.
- Pass `X-Forwarded-Proto https` to the backend.
- Enable `Strict-Transport-Security: max-age=31536000; includeSubDomains` once HTTPS is verified.
- Keep `Cache-Control: no-cache, no-store, must-revalidate` on `/sw.js` so clients always check for security and app updates.

---

## 3. Offline Security & Data Hygiene Checklist

Before sharing your published URL with farm staff:

- **No cached secrets:** `public/sw.js` never caches `/api/*`, `/auth/*`, `Authorization` headers, `POST`/`PATCH`/`DELETE` requests, or responses marked `Cache-Control: no-store` / `private` / `Set-Cookie`.
- **Sanitized offline cache:** Only essential non-secret farm data (cattle profiles, zones, alerts, records, and pending edits) is cached in IndexedDB/localStorage while signed in — never passwords or session tokens.
- **Sign-out & account-switch cleanup:** Signing out (`logoutUser()`) or signing in as a different user immediately clears cached farm snapshots, pending sync queues, sync conflicts, and non-shell caches on that device.
- **Role-based access:** Owner, Farm Worker, and Veterinarian permissions are enforced on the server (and in Supabase PostgreSQL RLS), never only in browser UI.

---

## 4. Verifying Installation Across Browsers

After deploying to HTTPS, verify each target platform:

| Platform / Browser | Expected Install Flow | What to Verify |
| --- | --- | --- |
| **Android (Chrome / Edge / Samsung Internet)** | Tap **Install App** in HerdGuard’s top bar or browser menu → **Install** | Launches full-screen (`standalone`) with maskable icon; offline toggle queues edits & auto-syncs on reconnect |
| **iPhone / iPad (Safari)** | Tap **Install App** for guided instructions → Safari **Share** → **Add to Home Screen** → **Add** | Uses `apple-touch-icon-180.png`, opens standalone with dark forest status bar, touch controls ≥ 46px |
| **Desktop (Chrome / Edge)** | Click **Install App** in top bar / Sign-In screen or address-bar install icon | Opens in standalone desktop window; full keyboard (`Tab`, `Enter`, `Esc`) and mouse support |
| **Desktop / Mobile Firefox & macOS Safari** | Click **Install App** to view tailored menu instructions (e.g., Safari **File → Add to Dock…**) | Clear instructions shown without broken buttons |

You can also run **Chrome DevTools → Application → Manifest & Service Workers** and **Lighthouse → Progressive Web App** against your HTTPS URL to confirm zero manifest or Service Worker errors.

---

## 5. Optional Future App-Store Packaging

HerdGuard’s clean ES-module structure, relative asset paths (`./`), standalone manifest, and backend API boundary keep it ready if you later choose to package it for app stores as a separate project:

- **Google Play (Android):** Wrap the published HTTPS PWA using **Bubblewrap** (Trusted Web Activity / TWA) with Digital Asset Links (`/.well-known/assetlinks.json`), signing keys, and Google Play Console review.
- **Apple App Store (iOS):** Wrap `public/` using **Capacitor** (or a dedicated native wrapper), configure native iOS permissions (`NSLocationWhenInUseUsageDescription`, `NSCameraUsageDescription`), and complete Apple App Store review.

Until a dedicated native wrapper is built and approved by the respective store, describe and distribute HerdGuard strictly as an installable Progressive Web App.
