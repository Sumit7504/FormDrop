# LEARNING.md

Plain-language guide to every file created in each phase.

## Phase 1: Server skeleton

### Project root

- **`.gitignore`** — Tells Git which files and folders not to track or commit. Keeps secrets (`.env`), installed packages (`node_modules`), and build output (`dist`) out of version control while still allowing `.env.example`.
- **`LEARNING.md`** — This document. Tracks what each file does in plain language as the project grows.

### Server configuration

- **`server/package.json`** — Lists the server's dependencies and defines the `dev`, `build`, `start`, and `test` commands.
- **`server/tsconfig.json`** — Configures the TypeScript compiler with strict mode enabled (`strict: true`, `noImplicitAny: true`) so TypeScript catches bugs early and outputs compiled JavaScript into `server/dist`.
- **`server/vitest.config.ts`** — Tells Vitest to run tests in a Node.js environment and look for `*.test.ts` files inside `server/tests`.
- **`server/.env.example`** — Template listing the environment variable names the server needs (`NODE_ENV`, `PORT`, `MONGODB_URI`, `MONGODB_URI_TEST`) with no real values or secrets.

### Server source code (`server/src/`)

- **`server/src/config/env.ts`** — Loads `server/.env` using `dotenv` and checks environment variables with Zod. Requires `MONGODB_URI` when not testing, and requires `MONGODB_URI_TEST` only when `NODE_ENV` is `test`. Also provides a helper (`getDatabaseIdentity`) that extracts only the host and database name (without credentials) so tests can confirm they are not pointed at the main database.
- **`server/src/config/db.ts`** — Wraps Mongoose with three small helpers: `connectDatabase`, `disconnectDatabase`, and `isDatabaseConnected`. If the initial connection fails, it throws a clear message that never prints the connection string.
- **`server/src/utils/errors.ts`** — Defines `AppError`, a simple custom error class that carries an HTTP status code, a machine-readable error code, and a message.
- **`server/src/middleware/notFound.ts`** — Catch-all handler for unknown routes. Replies with HTTP `404` and `{ "error": { "code": "NOT_FOUND", "message": "Route not found" } }`.
- **`server/src/middleware/errorHandler.ts`** — Central error handler that turns errors into the standard `{ "error": { "code", "message" } }` JSON format. Returns `400` for invalid JSON and `413` for oversized request bodies (over 100 KB), and never exposes stack traces in production.
- **`server/src/routes/health.ts`** — Implements `GET /api/health`. Returns `200` with `{ "status": "ok", "database": "connected" }` when MongoDB is connected, and `503` with `{ "status": "error", "database": "disconnected" }` when it is not.
- **`server/src/app.ts`** — Assembles the Express app (`helmet` security headers, 100 KB JSON parser, health route, 404 handler, and central error handler). Kept separate from `server.ts` so tests can import the app without starting a listening port.
- **`server/src/server.ts`** — Entry point that validates environment variables, connects to MongoDB (exiting with a clear message if that fails), starts the HTTP server on `PORT`, and closes cleanly on `SIGINT`/`SIGTERM`.

### Tests (`server/tests/`)

- **`server/tests/health.test.ts`** — Automated tests using Vitest and Supertest. Refuses to run if `MONGODB_URI_TEST` is missing or points to the same database as `MONGODB_URI`. Checks:
  - `GET /api/health` returns `200` when connected to the test database
  - `GET /api/health` returns `503` when disconnected
  - Unknown routes return `404` in the standard error format
  - Invalid JSON returns `400` in the standard error format

## Phase 2: Sign-up, login, logout

### New source files

- **`server/src/models/User.ts`** — Defines the MongoDB `User` model with `email` (unique, lowercase, trimmed), `passwordHash` (excluded from queries by default via `select: false`), `emailVerifiedAt` (default `null`), and `tokenVersion` (default `0`, used to revoke old sessions on logout and later password resets). Also exports `toPublicUser`, which strips private fields so only `{ id, email, emailVerifiedAt }` is ever returned.
- **`server/src/utils/jwt.ts`** — Signs and verifies 7-day `HS256` session JWTs containing `{ sub, tokenVersion }`. Also defines the shared session cookie name and options (`httpOnly: true`, `sameSite: "lax"`, `secure: true` in production).
- **`server/src/middleware/originCheck.ts`** — Protects state-changing requests (`POST`, `PUT`, `PATCH`, `DELETE`) by requiring the `Origin` header to match `new URL(APP_URL).origin`. Missing or mismatched origins return `403`.
- **`server/src/middleware/auth.ts`** — Provides `requireAuth` middleware. Reads the session cookie, verifies the JWT signature and expiry, loads the user from MongoDB, and checks that `payload.tokenVersion === user.tokenVersion`. Attaches `req.user` (without `passwordHash`) or returns `401`.
- **`server/src/middleware/rateLimit.ts`** — Exports factory functions that create fresh `express-rate-limit` instances per app: one for sign-ups (10 per 15 min) and one for failed logins (10 failed attempts per 15 min, ignoring successful logins). Both reply with `429` in the standard error format.
- **`server/src/routes/auth.ts`** — Implements `POST /api/auth/signup`, `POST /api/auth/login`, `POST /api/auth/logout`, and `GET /api/auth/me`:
  - Validates sign-up passwords to be 8+ characters and at most 72 UTF-8 bytes, hashes them with `bcrypt`, and maps MongoDB duplicate-key errors (`11000`) to `409`.
  - Returns the same `401` message for both wrong email and wrong password.
  - On logout, increments `tokenVersion` (when the cookie contains a valid token matching the current version) so copied cookies stop working across all devices, clears the cookie, and always returns `200`.

### Updated source and config files

- **`server/.env.example`** — Added `APP_URL=` and `JWT_SECRET=` (names only).
- **`server/src/config/env.ts`** — Added Zod validation for `APP_URL` (must be a valid URL) and `JWT_SECRET` (must be at least 32 characters) without printing secret values on failure.
- **`server/src/app.ts`** — Accepts `AppConfig` (`NODE_ENV`, `APP_URL`, `JWT_SECRET`), computes `allowedOrigin = new URL(config.APP_URL).origin` for both `cors` and `originCheck`, creates fresh rate limiters inside `createApp`, adds `cookie-parser`, and mounts `/api/auth`.
- **`server/src/server.ts`** — Calls `await User.init()` at startup so the unique email index exists before accepting requests, and passes validated config into `createApp`.

### Tests

- **`server/tests/helpers/testDb.ts`** — Shared `assertSafeTestDatabase()` helper so every test file refuses to run if `MONGODB_URI_TEST` is missing or points to the same database as `MONGODB_URI`.
- **`server/tests/health.test.ts`** — Updated to reuse `assertSafeTestDatabase()` and pass test config into `createApp`.
- **`server/tests/auth.test.ts`** — Uses random emails and cleans up only the users it creates. Tests sign-up, cookie flags (`HttpOnly`, `SameSite=Lax`, `Secure` in production), password validation (including multibyte >72 bytes), duplicate and concurrent sign-ups, identical login errors, `/api/auth/me` with missing/tampered/wrong-secret cookies, server-side logout revocation (copied cookie gets `401`), logout with missing/invalid cookies, Origin checks, rate limiting, and `loadEnv` checks.

## Phase 3: Forms CRUD

### New source files

- **`server/src/models/Form.ts`** — Defines the MongoDB `Form` model with `ownerId` (indexed reference to `User`), `name`, `publicId` (random, unique, immutable), `websiteUrl`, `notifyEmail`, `notifyVerifiedAt`, `redirectUrl`, `turnstileSecret` (hidden by default with `select: false`), `aiEnabled` (default `false`), `active` (default `true`), and timestamps. Exports `toPublicForm`, which never returns `turnstileSecret`.
- **`server/src/routes/forms.ts`** — Implements login-protected routes under `/api/forms`:
  - `GET /api/forms` — Lists only the logged-in user's forms, newest first.
  - `POST /api/forms` — Strictly accepts only `name`, `websiteUrl`, `redirectUrl`, and `active` (rejecting extra fields with `400`). The server assigns `ownerId`, a random URL-safe `publicId`, and `notifyEmail` (the user's email, not yet verified).
  - `GET /api/forms/:id` — Returns one owned form, or `404` for an invalid ID or another user's form.
  - `PATCH /api/forms/:id` — Strictly updates only the fields provided (with no defaults so omitted fields stay unchanged), using `returnDocument: "after"` and `runValidators: true`. Rejects empty `{}` with `400`.
  - `DELETE /api/forms/:id` — Deletes one owned form, or returns `404` for an invalid ID or another user's form.
  - URLs must be `http` or `https`, at most 2048 characters, and cannot contain a username or password.

### Updated files

- **`server/src/app.ts`** — Mounts `/api/forms` behind `originCheck` and `createFormsRouter`.
- **`server/src/server.ts`** — Calls `await Form.init()` at startup so the unique `publicId` index exists before handling requests.
- **`AGENTS.md`** — Notes that Phase 4 must delete a form's submissions when deleting the form and add unread count, total count, and last received time to the forms list.

### Tests

- **`server/tests/forms.test.ts`** — Uses random emails and deletes only the users and forms it creates. Covers create, list ordering (newest first), view (confirming `turnstileSecret` is never returned even when stored in MongoDB), edit (including keeping `active: false` when renaming and rejecting `PATCH {}`), clearing optional URLs with `null`, keeping `publicId` unchanged, delete, bad input (name bounds, non-http URLs, >2048 char URLs, URLs with credentials), forged/extra fields, missing login (`401`), another user's form (`404`), invalid ID (`404`), and missing/wrong `Origin` (`403`).

## Phase 4: Public submission route, spam checks, and inbox API

### New source files

- **`server/src/models/Submission.ts`** — Defines the MongoDB `Submission` model storing `ownerId` (indexed), `formId` (indexed), `data` as ordered `{ name, value }` pairs (`value` is text or a list of text), `status` (`inbox` or `spam`), `spamReason`, `read`, `notifyStatus`, optional `ai` metadata (for Phase 9), and timestamps. Adds compound indexes for inbox listing and forms-list summary aggregation. Exports `toPublicSubmission`.
- **`server/src/routes/publicSubmit.ts`** — Implements `POST /f/:publicId` (and `OPTIONS` preflight):
  - Open CORS (`*`, no credentials) handled before rate limits so JSON preflights work and do not count toward limits.
  - Uses its own `100kb` JSON and URL-encoded (`extended: false`) parsers; rejects any other `Content-Type` with `415`.
  - Runs the per-IP-per-form limiter (5/min, IPv6-safe via `ipKeyGenerator`) before the per-form limiter (30/min) so blocked IPs don't drain the form's quota.
  - Rejects unknown or inactive forms (`404`), >50 fields (`400`), nested/non-text values (`400`), and empty submissions (`400` unless `_gotcha` is filled).
  - Skips `_` control fields; `_gotcha` filled saves as spam (`honeypot`) and replies as success.
  - Compares `Origin` hostname against `websiteUrl` hostname (ignoring `www.`); treats `"null"` or unreadable `Origin` as no `Origin`.
  - Saves the submission first, then replies with `{ "ok": true }` for JSON or a simple static HTML thank-you page for browser form posts. Browser form errors (`400`, `404`, `413`, `429`, `415`) also return a simple HTML error page.
- **`server/src/routes/submissions.ts`** — Implements login-protected, owner-filtered `GET /api/submissions/:id`, `PATCH /api/submissions/:id` (strictly `read` and/or `status` only; moving back to `inbox` clears `spamReason`), and `DELETE /api/submissions/:id`.

### Updated files

- **`server/src/middleware/rateLimit.ts`** — Added `createSubmitIpRateLimiter` (5/min per IPv6-safe IP + `publicId`) and `createSubmitFormRateLimiter` (30/min per `publicId`).
- **`server/src/routes/forms.ts`** — Added `unreadCount`, `totalCount`, and `lastReceivedAt` (spam excluded) to `GET /api/forms`, cascade deletion of submissions on `DELETE /api/forms/:id`, and `GET /api/forms/:id/submissions?status=&search=&page=` (20/page, newest first, case-insensitive escaped search on field values only capped at 100 chars, bad query values fall back to defaults, returns `page`, `totalPages`, `pageSize`, `total`, and `{ inbox, spam }` counts).
- **`server/src/app.ts`** — Mounts `/f` before dashboard `express.json()` and `/api` CORS with fresh submit limiters inside `createApp`; mounts `/api/submissions` behind `originCheck`.
- **`server/src/server.ts`** — Calls `await Submission.init()` at startup.
- **`AGENTS.md`** — Updates `Submission` model (`ownerId`, ordered `{name, value}` pairs) and notes the HTML error page exception for browser form posts.

### Tests

- **`server/tests/submissions.test.ts`** — Covers public JSON and URL-encoded submissions, ordered `{ name, value }` pairs, skipping `_` fields, CORS preflight not counting toward limits, `415`/`413`/`400`/`404` responses (including HTML error pages for browser form posts), `_gotcha` honeypot, `Origin` mismatch (including `www.` match and `"null"` treated as no Origin), per-IP limiter running before per-form limiter (including IPv6), inbox pagination/search/counts/defaults, `GET`/`PATCH`/`DELETE /api/submissions/:id`, forms list stats excluding spam, form deletion cascading to submissions, auth (`401`), ownership/invalid ID (`404`), and wrong/missing `Origin` (`403`).

## Phase 5: Email verification, password reset, and alerts

### New files

- **`server/src/utils/background.ts`** — Tracks background email tasks with `runInBackground` so HTTP responses are sent first and emails are delivered afterwards without crashing the server. Also exports `waitForBackgroundTasks()` so tests can wait cleanly without fixed sleeps.
- **`server/src/models/EmailToken.ts`** — Stores SHA-256 hashes of random single-use tokens for `email_verify` (24h), `notify_verify` (24h), and `password_reset` (1h), with a MongoDB TTL index on `expiresAt`. Provides `issueEmailToken` (invalidating prior unused tokens for the same target) and atomic `consumeEmailToken`.
- **`server/src/models/EmailQuota.ts`** — Atomic fixed-window counter backed by MongoDB (`EmailQuota` collection with TTL cleanup) enforcing **20 alerts per hour per form** and **3 verification or reset emails per hour per address**, even when requests arrive simultaneously.
- **`server/src/services/email.ts`** — Defines the `EmailSender` interface, `createResendEmailSender` (using Resend, plain text only, never logging secrets or content), and `createEmailService` building verification, notify-email confirmation, password reset (all free of user-typed text), and submission alert emails (CRLF-stripped subject).

### Updated files

- **`server/.env.example`** — Added `RESEND_API_KEY=` and `EMAIL_FROM=` (names only).
- **`server/src/config/env.ts`** — Requires `RESEND_API_KEY` and `EMAIL_FROM` when `NODE_ENV !== "test"` (optional in `test` mode for the fake sender).
- **`server/src/middleware/rateLimit.ts`** — Added per-app limiters for resend verification, forgot password, reset password, and notify-email changes/resends (limited by both IP and user ID).
- **`server/src/routes/auth.ts`** — Schedules verification email after sign-up reply; adds `POST /api/auth/verify-email` (also verifies owned forms using that address), `POST /api/auth/resend-verification`, `POST /api/auth/forgot-password` (identical reply for any email, background send), and `POST /api/auth/reset-password` (single-use token, increases `tokenVersion`, clears cookie).
- **`server/src/routes/forms.ts`** — Adds `POST /api/forms/verify-notify-email` (works without login, placed before `requireAuth`), `POST /api/forms/:id/notify-email`, and `POST /api/forms/:id/notify-email/resend` (verified account required, IP + user rate limited, 3/hour per address quota).
- **`server/src/routes/publicSubmit.ts`** — Sends submission alerts in the background after replying, only for `inbox` messages on forms with a verified `notifyEmail`, using the atomic 20/hour per-form quota and updating `notifyStatus` safely (`pending`, `sent`, `failed`, or `rate_limited`).
- **`server/src/app.ts` & `server/src/server.ts`** — Initializes `EmailToken` and `EmailQuota` at startup, injects the Resend sender in production/dev (and fake sender in tests), and wires the new rate limiters inside `createApp`.
- **`AGENTS.md`** — Adds `EmailToken` and `EmailQuota` models and `notifyStatus` values.

### Tests

- **`server/tests/email.test.ts`** — Uses a fake in-memory `EmailSender` and `waitForBackgroundTasks()` (zero fixed sleeps). Covers sign-up verification, hashed token storage, verify-email also verifying owned forms, single-use/concurrent/expired tokens, resend verification, 3/hour per-address cap, identical forgot-password replies, password reset bumping `tokenVersion`, notify-email changes (verified account required, stale link ignored, verify-notify-email works without login, user-scoped rate limit across different IPs), submission alerts (inbox only, never spam/unverified, failure safety, atomic 20/hour cap under concurrent submissions), and `loadEnv` checks.

## Phase 6: Turnstile, redirects, and CSV export

### New files

- **`server/src/utils/crypto.ts`** — AES-256-GCM encryption and decryption using Node's built-in `node:crypto` with a 32-byte hex `ENCRYPTION_KEY`. Stores values as `v1:<iv>:<authTag>:<ciphertext>` and throws sanitized errors without printing keys or secrets.
- **`server/src/services/turnstile.ts`** — Defines the `TurnstileVerifier` interface (`"passed" | "failed" | "unreachable"`) and `createCloudflareTurnstileVerifier()` using built-in `fetch` with a 5-second timeout. Treats network errors, timeouts, malformed responses, and Cloudflare secret/internal error codes (`missing-input-secret`, `invalid-input-secret`, `internal-error`) as `"unreachable"` so real messages stay in the inbox.
- **`server/src/utils/csv.ts`** — Builds Excel-friendly UTF-8 CSV (leading BOM `\uFEFF`). Escapes quotes, commas, newlines, and prefixes cells starting with `=`, `+`, `-`, `@`, tab, or carriage return with `'` in **both headers and values**. Caps output at 10,000 rows and 100 field columns, placing any remaining fields into one `other` column.

### Updated files

- **`server/.env.example`** — Added `ENCRYPTION_KEY=` (name only).
- **`server/src/config/env.ts`** — Validates `ENCRYPTION_KEY` as a 64-character hex string (required when `NODE_ENV !== "test"`, rejected if malformed in any env).
- **`server/src/models/Form.ts`** — Added `hasTurnstileSecret: boolean` to `PublicForm` and `toPublicForm`; `turnstileSecret` itself is never returned.
- **`server/src/routes/forms.ts`** — Selects `+turnstileSecret` internally to populate `hasTurnstileSecret`, allows `PATCH /api/forms/:id` to set (encrypted) or clear (`null`) `turnstileSecret`, and adds owner-only `GET /api/forms/:id/submissions/export?status=` returning downloadable CSV.
- **`server/src/routes/publicSubmit.ts`** — Extracts and strips `cf-turnstile-response` (never stored), verifies Turnstile (keeping the message in inbox if Cloudflare is unreachable, returns secret/internal error, or decryption fails), and replies identically for inbox and spam—including `303` redirects to the form's saved `redirectUrl` (ignoring any redirect field in the request).
- **`server/src/app.ts` & `server/src/server.ts`** — Wired `encryptionKey` and `turnstileVerifier` into the app and routers.

### Tests

- **`server/tests/phase6.test.ts`** — Never calls real Cloudflare (uses a fake verifier and stubbed `fetch`). Covers encrypted `turnstileSecret` storage and `hasTurnstileSecret`, tampered ciphertext, decryption failure keeping message in inbox, missing/failed/passed/unreachable Turnstile tokens, Cloudflare `missing-input-secret`/`invalid-input-secret`/`internal-error` keeping message in inbox, stripping `cf-turnstile-response`, `303` redirects (for both inbox and spam) while ignoring request redirect fields, CSV export auth/ownership/BOM/non-English text/quoting/formula escaping (headers and values)/100-column `other` overflow/10,000-row cap, and `loadEnv` validation for `ENCRYPTION_KEY`.

## Phase 7a: Client login pages and layout shell

### Configuration & styles

- **`client/package.json`** — Defines `dev`, `build` (`tsc --noEmit && vite build`), and `preview` scripts using React, TypeScript, Vite, React Router, and TanStack Query.
- **`client/tsconfig.json`** — Strict TypeScript settings for React (`strict: true`, no `any`).
- **`client/vite.config.ts`** — Runs the dev server on port `5173` and proxies `/api` to `http://localhost:4000` while preserving the `Origin` header (`changeOrigin: false`).
- **`client/index.html`** — HTML entry point loading the Public Sans font.
- **`client/src/styles/tokens.css`** — CSS color, radius, height, and font variables matching `AGENTS.md`.
- **`client/src/styles/global.css`** — Light-only styles for the top bar, auth cards, forms, buttons (`>= 44px`), alerts, focus-visible rings, and responsive phone layout.

### API & helpers

- **`client/src/utils/safeRedirect.ts`** — Ensures post-login return paths stay strictly inside this app (rejects external URLs, `//...`, backslashes, and auth routes).
- **`client/src/api/client.ts`** — Typed `apiFetch` using `credentials: "include"` (no `localStorage`). Parses server `{ error: { code, message } }` bodies into `ApiError` and triggers the global unauthorized redirect on `401` for protected requests.
- **`client/src/api/auth.ts`** — TanStack Query hooks for `/api/auth/*` and `/api/forms/verify-notify-email`. Treats a `401` from `/api/auth/me` as logged out (`null`), and clears all cached data on logout and after password reset.

### Components & pages

- **`client/src/components/AuthLayout.tsx`** — Centered card shell with `Formdrop` wordmark used by all auth and email-link pages.
- **`client/src/components/AppShell.tsx`** — Top navigation bar (`Formdrop`, `Forms` — no Account page, email, `Log out`) and the warning notice banner with a **Resend verification email** button when `emailVerifiedAt` is `null`.
- **`client/src/components/RouteGuards.tsx`** — `RequireAuth` (loading, error with Retry, or redirect to `/login` saving the return path) and `RedirectIfAuthed` (skips auth pages when already logged in).
- **`client/src/pages/LoginPage.tsx`**, **`SignupPage.tsx`**, **`ForgotPasswordPage.tsx`**, **`ResetPasswordPage.tsx`** — Accessible, labeled forms showing server errors and disabling buttons while sending.
- **`client/src/pages/VerifyEmailPage.tsx`** & **`VerifyNotifyEmailPage.tsx`** — Read `?token=` and only send the verification request when the user clicks the button.
- **`client/src/pages/FormsPlaceholderPage.tsx`** — Empty `Your forms` page shown inside `AppShell` until Phase 7b.
- **`client/src/pages/NotFoundPage.tsx`** — Simple "Page not found" card for unknown routes.
- **`client/src/App.tsx`** & **`client/src/main.tsx`** — Configures React Router routes, unauthorized redirect handling, and `QueryClient` (no retries on `4xx` responses).

## Phase 7b: Forms list and Setup page

### New files

- **`client/.env.example`** — Lists `VITE_PUBLIC_API_URL=` (name only).
- **`client/src/vite-env.d.ts`** — TypeScript definitions for `VITE_PUBLIC_API_URL`.
- **`client/src/config.ts`** — Exports `PUBLIC_API_URL`, using `localhost:4000` only in development and requiring `VITE_PUBLIC_API_URL` in production builds.
- **`client/src/api/forms.ts`** — TanStack Query hooks for listing forms (`GET /api/forms`), fetching one form (`GET /api/forms/:id`), creating a form (`POST /api/forms`), and polling submission counts on the Setup page.
- **`client/src/utils/formatTime.ts`** — Formats `lastReceivedAt` (`10:42` today, `24 Dec` otherwise), short website hostnames, and normalizes optional website URLs (adds `https://` when missing, omits when blank).
- **`client/src/utils/snippets.ts`** — Builds the HTML and React code samples with hidden `_gotcha`. React sends URL-encoded data with `Accept: application/json`, keeps typed text on error, disables the button while sending, and uses explicit Turnstile rendering with reset after every send when Turnstile is enabled.
- **`client/src/components/CopyButton.tsx`** — Accessible copy button showing `"Copied"` feedback.
- **`client/src/components/FormTabs.tsx`** — Renders the `All forms` link, form title, and `Submissions | Setup | Settings` tabs.
- **`client/src/pages/FormsListPage.tsx`** — `/forms` page showing form name, website, unread/total counts, last received time, or `"Verify email"` when `notifyVerifiedAt` is empty. Includes the inline `New form` creator (which navigates straight to Setup), plus loading, error with Retry, and empty states.
- **`client/src/pages/FormSetupPage.tsx`** — `/forms/:id/setup` page with endpoint + copy button, HTML/React snippet switcher + copy button, and `"Send a test"` polling every 3 seconds (stopping after 5 minutes with a `"Check again"` button, and distinguishing inbox vs. spam arrival).
- **`client/src/pages/FormPlaceholderTabPage.tsx`** — Clean `"coming next"` page for the `Submissions` and `Settings` tabs.

### Updated / removed files

- **`client/vite.config.ts`** — Fails production builds if `VITE_PUBLIC_API_URL` is missing or invalid.
- **`client/src/App.tsx`** — Wires `/forms`, `/forms/:id/setup`, `/forms/:id/submissions`, and `/forms/:id/settings` (replacing `FormsPlaceholderPage.tsx`).
- **`client/src/styles/global.css`** — Adds styles for form cards, tabs, endpoint row, code block, and responsive mobile layout.

## Phase 7c: Inbox and Settings pages

### New files

- **`client/src/api/submissions.ts`** — TanStack Query hooks for listing submissions (`status`, `search`, `page`), loading a single submission by ID, updating `read`/`status` (invalidating list and forms counts), deleting a submission, and downloading CSV exports with credentials.
- **`client/src/utils/submissionDisplay.ts`** — Plain-text formatting helpers: picks a message title/preview, validates `mailto:` reply-to emails safely, formats list dates (`10:42`, `Yesterday`, `24 Dec`), and explains spam reasons and alert statuses.
- **`client/src/pages/FormInboxPage.tsx`** — `/forms/:id/submissions`: two-column inbox (list left, message right; on phones shows list OR message with a **Back to messages** button). Supports Inbox/Spam counts, debounced search and tab changes resetting to page 1, opening `?submission=` links (including after login), marking read only when clicked or opened via link, plain-text rendering only, reply-by-email, mark spam/not spam, delete with inline confirmation (never leaving an empty page and updating unread counts), and CSV export.
- **`client/src/pages/FormSettingsPage.tsx`** — `/forms/:id/settings`: notification email card (verified status, change, resend), form name/redirect/active settings, allowed website and Turnstile secret key (never shown, autofill disabled, warning to add widget in Setup first), diff-only `PATCH` (blank optional fields send `null`), background refetch protection so typing is never overwritten, and delete form with inline confirmation.

### Updated / removed files

- **`client/src/api/forms.ts`** — Added `useUpdateForm`, `useDeleteForm`, `useChangeNotifyEmail`, and `useResendNotifyEmail` hooks.
- **`client/src/App.tsx`** — Updated `FormIndexRedirect` so alert email links (`/forms/:id?submission=...`) open that exact submission even after login, and wired `FormInboxPage` and `FormSettingsPage`.
- **`client/src/styles/global.css`** — Added styles for the two-column inbox, `#EDF1FC` selected row, phone list/detail toggle, danger buttons, and Settings cards.
- **Removed `client/src/pages/FormPlaceholderTabPage.tsx`** — Replaced by the real Inbox and Settings pages.

## Phase 8a: Production readiness (single Render web service)

### New files

- **`package.json`** (project root) — Sets Node engine to `22.x` and adds `install:all` (`--include=dev` so builds have TypeScript and Vite), `build`, `start`, and `test` scripts.
- **`README.md`** — Setup instructions, environment variable names (no values), single-service Render deployment steps, and how to verify `TRUST_PROXY` with `DEBUG_IP=true` and turn it back off.
- **`server/tests/phase8a.test.ts`** — Tests SPA fallback (`/forms` loads `index.html`, while `/api`, `/api/...`, `/f`, and `/f/...` do not), Helmet CSP headers, configurable `TRUST_PROXY` blocking spoofed `X-Forwarded-For` headers, `GET /api/debug-ip` gated behind `DEBUG_IP=true`, atomic 20-form limit under concurrent requests, separate daily caps (500 inbox returning `429`, 200 spam dropping silently with success reply), and `env.ts` checks.

### Updated files

- **`server/package.json`** — Sets Node engine to `22.x`.
- **`server/.env.example`** — Adds `TRUST_PROXY=` and `DEBUG_IP=` (names only).
- **`server/src/config/env.ts`** — Validates `TRUST_PROXY` (`0`–`10`, default `0`) and `DEBUG_IP` (`"true"` / `"false"`, default `false`).
- **`server/src/models/EmailQuota.ts`** — Exports `ONE_DAY_MS`, `MAX_INBOX_PER_DAY_PER_FORM = 500`, and `MAX_SPAM_PER_DAY_PER_FORM = 200`.
- **`server/src/models/Form.ts`** & **`server/src/routes/forms.ts`** — Adds a partial unique `{ ownerId, formSlot }` index (`0`–`19`) with retry logic so the 20-form-per-account limit holds even when requests arrive simultaneously, while deleting a form frees its slot.
- **`server/src/routes/publicSubmit.ts`** — Enforces separate atomic daily limits after spam checks so spam never consumes real message quota: over 200 spam/day replies as success without saving; over 500 inbox/day returns `429 DAILY_LIMIT_REACHED`.
- **`server/src/app.ts`** — Applies configurable `trustProxy`, strict Helmet CSP (allowing Google Fonts, `'unsafe-inline'` for `style-src` only, `'self'` for `script-src`), optional `GET /api/debug-ip` only when `DEBUG_IP=true`, and static serving + SPA fallback skipping only `/api`, `/api/...`, `/f`, and `/f/...`.
- **`server/src/server.ts`** — Passes `clientDistDir` in production, `trustProxy`, and `debugIp`; waits for pending background emails (up to 10s) before closing MongoDB on shutdown.









