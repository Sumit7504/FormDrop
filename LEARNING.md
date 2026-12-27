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
