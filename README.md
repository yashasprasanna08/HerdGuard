# HerdGuard — Cattle Monitoring & Theft-Prevention Web App

HerdGuard is a responsive, outdoor-ready web application that helps farmers monitor cattle locations, manage virtual fencing and anti-theft alerts, review behavioral health & calving indicators, maintain role-controlled herd records, work offline in low-signal pastures, and export CSV/PDF reports.

## Architecture & Stack

- **Backend**: Zero-dependency Python 3 (`server.py` + `backend/`) using `ThreadingHTTPServer`, `sqlite3`, salted PBKDF2-HMAC-SHA256 password hashing, HMAC-hashed `HttpOnly; SameSite=Lax` session cookies, server-side RBAC (`owner`, `worker`, `vet`), optimistic-concurrency offline sync, and pure-Python PDF 1.4 & CSV report generation.
- **Frontend**: Modern native ES Modules SPA (`public/`) with a calm, high-contrast agricultural design system (`tokens.css`, `base.css`, `app.css`), interactive Canvas GeoMap with online tile loading + procedural offline agricultural fallback, Service Worker app-shell cache, and IndexedDB/localStorage offline storage.
- **Clean Integration Boundaries** (`public/js/services/`):
  - `authService.js` — Server-backed auth (no credentials or secrets in client-side JS)
  - `mapService.js` — Projection, Street/Terrain/Satellite tile providers, trail math, grazing heatmaps
  - `sensorService.js` — Simulated collar telemetry stream + device GPS/compass/camera adapters
  - `notificationService.js` — In-app alerts, Browser Notification API, and external Push/SMS/Voice integration metadata
  - `storageService.js` — IndexedDB + localStorage offline cache

## How to Run

### Start the App

From this workspace folder, run:

```powershell
.\run.ps1
```

Or run directly with Python 3:

```powershell
python server.py
```

Then open **http://127.0.0.1:8080** in your browser.

### Run Automated Checks & End-to-End Tests

```powershell
python check.py
```

## Cloud, Static & Installable PWA Deployment

HerdGuard is an **installable Progressive Web App (PWA)** with a complete web app manifest (`public/manifest.json`), PNG/maskable/Apple icons (`public/icons/`), an HTTPS-ready Service Worker (`public/sw.js`), an in-app **Install App** prompt and browser menu guide, clear offline/reconnecting sync states, and automatic local farm-data cleanup on sign-out or account change.

For full HTTPS hosting, security headers, browser install verification, and optional future app-store packaging guidance, see **[docs/PWA_PUBLISHING.md](docs/PWA_PUBLISHING.md)**.

HerdGuard is configured to run cleanly across both backend PaaS hosts and static frontends:

- **Render / Railway / Fly.io**: Uses `Procfile` (`web: python server.py`) and `render.yaml`, automatically binding to `0.0.0.0:$PORT` with `HEAD /api/health` support.
- **Vercel**: Includes `vercel.json` (`outputDirectory: "public"`) and `api/index.py` (Python serverless handler storing SQLite in `/tmp/herdguard_data` with HMAC-signed session cookies). Set `HERDGUARD_SESSION_SECRET` in Vercel environment variables for persistent cross-instance sessions.
- **Netlify / Cloudflare Pages / GitHub Pages (Static Hosting)**: Uses `netlify.toml` (`publish = "public"`). When no `/api/*` backend server is attached, real account sign-in/sign-up connects directly to Supabase (`fqnggonsrnyjofxsspbo`) using the publishable key + PostgreSQL RLS, while one-click Demo Role buttons run in **Standalone Browser Demo Mode** (with localStorage persistence and client-side CSV & PDF downloads).

## Supabase Database

The PostgreSQL schema, foreign-key indexes, strict Row-Level Security (RLS) policies, and simulated demo seed are pushed to Supabase project `fqnggonsrnyjofxsspbo` (`https://fqnggonsrnyjofxsspbo.supabase.co`) and tracked in:
- `supabase/migrations/202612230001_herdguard_initial_schema.sql`
- `supabase/seed.sql`
- `supabase/config.toml`

## Demo Access & Roles

When `HERDGUARD_DEMO_MODE` is enabled (default `true`), the Sign-In page offers one-click **Owner**, **Farm Worker**, and **Veterinarian** demo sessions backed by server-side authentication, as well as full account registration, farm setup wizard, and password reset flows.

- **Owner**: Full farm management, virtual fencing create/edit/delete, staged firmware updates, team management, clinical & daily records, reports.
- **Veterinarian**: Full herd read access, clinical treatments, vaccinations, deworming, pregnancy checks, medication withdrawal holds, animal profile edits, follow-ups, reports.
- **Farm Worker**: Locate animals, acknowledge alerts, assign/complete follow-ups, log daily observations, milk yields, and hoof care; restricted from clinical treatments, fence deletion, and team settings.

## Simulated Demo Data vs. External Integrations Needed

All simulated readings, coordinates, weather THI values, and alerts are clearly labeled in the UI. Never treat demo telemetry as live hardware.

| Capability | Current State | External Service / Hardware Needed for Production |
| --- | --- | --- |
| GPS Collar Locations & Telemetry | Simulated demo data | LoRaWAN (ChirpStack / The Things Network) or NB-IoT collar webhook → backend ingestion |
| Satellite / Terrain / Street Tiles | Live OSM / OpenTopoMap / Esri tiles when online + procedural offline pasture fallback | Optional commercial tile API key (Mapbox / MapTiler / Sentinel) for high-volume SLA |
| SMS & Phone Call Escalations | Settings & rules persisted; delivery not connected | Twilio / Vonage SMS & Programmable Voice API credentials on server |
| Background Mobile / Browser Push | Browser Notification permission check included | VAPID Web Push keys or Firebase Cloud Messaging (FCM) |
| Password Reset & Team Invite Emails | Time-limited reset code shown in demo mode | SMTP or transactional email provider (Postmark / SendGrid / SES) |
| Weather & Heat-Stress THI | Simulated weather feed | Open-Meteo, NOAA, or on-farm weather station API |
| Milking, Registry & Feed Integrations | Connection status & setup guides stored per farm | Parlor ISOagriNET/ADIS bridge, USDA/NLIS/BCMS registry API, TMR Tracker/FeedWatch |
| AR "Find Cow" Compass / Camera | Uses real browser camera/GPS/compass if granted, with labeled simulated compass/walk fallback | Mobile device with magnetometer, GPS, and HTTPS origin |
