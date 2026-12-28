# Formdrop

Formdrop is a form backend for static websites. Point a static site's form at `/f/:publicId` and Formdrop filters spam, saves submissions, sends email alerts, and displays messages in a lightweight dashboard.

## Project layout

- `server/` — Node.js, Express, TypeScript, MongoDB (Mongoose), Zod, Resend
- `client/` — React, TypeScript, Vite, React Router, TanStack Query
- `docs/design/` — UI reference mockups
- `LEARNING.md` — Plain-language guide to every file

Requires **Node.js 22.x**.

## Local development

1. Install packages for both apps (includes dev dependencies needed for builds and tests):

   ```bash
   npm run install:all
   ```

2. Create `server/.env` from `server/.env.example` and fill in your values (never commit `server/.env`).
3. Start the server and client in two terminals:

   ```bash
   npm --prefix server run dev
   npm --prefix client run dev
   ```

   - Server: `http://localhost:4000`
   - Client: `http://localhost:5173` (proxies `/api` to `http://localhost:4000`)

4. Run server tests (uses `MONGODB_URI_TEST`, which must be a separate database from `MONGODB_URI`):

   ```bash
   npm test
   ```

## Environment variable names

### Server (`server/.env` or hosting environment)

- `NODE_ENV` — `development`, `test`, or `production`
- `PORT` — HTTP port (default `4000`)
- `MONGODB_URI` — MongoDB connection string for the main database (required when not testing)
- `MONGODB_URI_TEST` — MongoDB connection string for the separate test database (required only when `NODE_ENV=test`)
- `APP_URL` — Public origin of the app (used for CORS, Origin checks, and email links)
- `JWT_SECRET` — Random secret, at least 32 characters
- `RESEND_API_KEY` — Resend API key (required when not testing)
- `EMAIL_FROM` — Verified sender address for Resend (required when not testing)
- `ENCRYPTION_KEY` — 64-character hex string (32 random bytes) used to encrypt Turnstile secrets with AES-256-GCM (required when not testing)
- `TRUST_PROXY` — Number of trusted reverse proxies (`0`–`10`, default `0`)
- `DEBUG_IP` — Set to `true` **temporarily** to enable `GET /api/debug-ip` while configuring `TRUST_PROXY`; remove or set to `false` afterwards

### Client (build time)

- `VITE_PUBLIC_API_URL` — Public base URL where forms post to `/f/:publicId` (defaults to `http://localhost:4000` in development; **required** for production builds)

## Deploying to Render (single web service)

Express serves the built `client/dist` in production, so the dashboard, API, and `/f/:publicId` share one URL.

1. Create a **Web Service** on Render connected to this repository.
2. Configure:
   - **Runtime:** Node (`22.x` via `engines`)
   - **Build Command:** `npm run install:all && npm run build`
   - **Start Command:** `npm start`
   - **Health Check Path:** `/api/health`
3. Set environment variables in Render:
   - `NODE_ENV=production`
   - `MONGODB_URI`
   - `APP_URL` (your Render service URL, e.g. `https://your-service.onrender.com`)
   - `VITE_PUBLIC_API_URL` (the same Render service URL — needed at **build** time)
   - `JWT_SECRET`
   - `RESEND_API_KEY`
   - `EMAIL_FROM`
   - `ENCRYPTION_KEY`
   - `TRUST_PROXY` (start with `1`, then verify using the steps below)

### Verifying `TRUST_PROXY` after deploying

1. Temporarily set `DEBUG_IP=true` in Render's environment variables and let it redeploy.
2. Open `https://your-service.onrender.com/api/debug-ip` in your browser. It returns:

   ```json
   { "ip": "...", "xForwardedForCount": 1 }
   ```

3. Compare `"ip"` with your real public IP (for example, by checking your IP from a trusted lookup site).
   - If `"ip"` matches your real public IP, `TRUST_PROXY` is set correctly.
   - If `"ip"` is a proxy/internal address instead, adjust `TRUST_PROXY` (using `xForwardedForCount` as a guide) and recheck.
4. Optionally test spoofing: send 6 POST requests in a minute to a test `/f/:publicId` with different fake `X-Forwarded-For` headers — the 6th request must return `429`.
5. **Turn `DEBUG_IP` off** (set `DEBUG_IP=false` or delete it) and redeploy so `/api/debug-ip` returns `404`.
