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


