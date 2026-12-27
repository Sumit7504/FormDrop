import { randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { connectDatabase, disconnectDatabase } from "../src/config/db";
import { loadEnv } from "../src/config/env";
import { User } from "../src/models/User";
import { SESSION_COOKIE_NAME } from "../src/utils/jwt";
import { assertSafeTestDatabase } from "./helpers/testDb";

const APP_ORIGIN = "http://localhost:5173";
const TEST_JWT_SECRET = "test-only-jwt-secret-that-is-at-least-32-chars";

const TEST_APP_CONFIG = {
  NODE_ENV: "test" as const,
  APP_URL: `${APP_ORIGIN}/some-path`,
  JWT_SECRET: TEST_JWT_SECRET,
};

function getSetCookieHeaders(res: request.Response): string[] {
  const header = res.headers["set-cookie"];
  if (!header) {
    return [];
  }
  return Array.isArray(header) ? header : [header];
}

function getSessionCookiePair(res: request.Response): string {
  const cookies = getSetCookieHeaders(res);
  const sessionHeader = cookies.find((c) => c.startsWith(`${SESSION_COOKIE_NAME}=`));
  if (!sessionHeader) {
    throw new Error("Expected session cookie header to be set");
  }
  return sessionHeader.split(";")[0];
}

describe("Phase 2 auth", () => {
  const createdEmails = new Set<string>();
  const makeEmail = (prefix = "user"): string => {
    const email = `${prefix}-${randomUUID()}@example.com`.toLowerCase();
    createdEmails.add(email);
    return email;
  };

  beforeAll(async () => {
    const safeTestUri = assertSafeTestDatabase();
    await connectDatabase(safeTestUri);
    await User.init();
  });

  afterAll(async () => {
    if (createdEmails.size > 0) {
      await User.deleteMany({ email: { $in: Array.from(createdEmails) } }).exec();
    }
    await disconnectDatabase();
  });

  it("signs up a user, normalizes email, sets httpOnly SameSite=Lax cookie, and hides sensitive fields", async () => {
    const app = createApp(TEST_APP_CONFIG);
    const email = makeEmail("signup");
    const mixedCaseEmail = email.toUpperCase();

    const res = await request(app)
      .post("/api/auth/signup")
      .set("Origin", APP_ORIGIN)
      .send({ email: mixedCaseEmail, password: "correct-horse-battery" });

    expect(res.status).toBe(201);
    expect(res.body.user).toEqual({
      id: expect.any(String),
      email,
      emailVerifiedAt: null,
    });
    expect(res.body.user.passwordHash).toBeUndefined();
    expect(res.body.user.tokenVersion).toBeUndefined();

    const [cookieHeader] = getSetCookieHeaders(res);
    expect(cookieHeader).toContain(`${SESSION_COOKIE_NAME}=`);
    expect(cookieHeader).toMatch(/HttpOnly/i);
    expect(cookieHeader).toMatch(/SameSite=Lax/i);
    expect(cookieHeader).not.toMatch(/;\s*Secure\b/i);
  });

  it("sets Secure flag on session cookie in production", async () => {
    const app = createApp({
      ...TEST_APP_CONFIG,
      NODE_ENV: "production",
    });
    const email = makeEmail("prod");

    const res = await request(app)
      .post("/api/auth/signup")
      .set("Origin", APP_ORIGIN)
      .send({ email, password: "strong-password-123" });

    expect(res.status).toBe(201);
    const [cookieHeader] = getSetCookieHeaders(res);
    expect(cookieHeader).toMatch(/;\s*Secure\b/i);
  });

  it("rejects invalid signup inputs (bad email, short password, >72 byte password)", async () => {
    const app = createApp(TEST_APP_CONFIG);

    const badEmail = await request(app)
      .post("/api/auth/signup")
      .set("Origin", APP_ORIGIN)
      .send({ email: "not-an-email", password: "valid-password" });
    expect(badEmail.status).toBe(400);
    expect(badEmail.body.error.code).toBe("VALIDATION_ERROR");

    const shortPassword = await request(app)
      .post("/api/auth/signup")
      .set("Origin", APP_ORIGIN)
      .send({ email: makeEmail("short"), password: "short" });
    expect(shortPassword.status).toBe(400);
    expect(shortPassword.body.error.code).toBe("VALIDATION_ERROR");

    const longAscii = await request(app)
      .post("/api/auth/signup")
      .set("Origin", APP_ORIGIN)
      .send({ email: makeEmail("long"), password: "a".repeat(73) });
    expect(longAscii.status).toBe(400);
    expect(longAscii.body.error.code).toBe("VALIDATION_ERROR");

    // 37 characters, but 74 UTF-8 bytes
    const longMultibyte = await request(app)
      .post("/api/auth/signup")
      .set("Origin", APP_ORIGIN)
      .send({ email: makeEmail("mb"), password: "é".repeat(37) });
    expect(longMultibyte.status).toBe(400);
    expect(longMultibyte.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("returns 409 for duplicate email and handles concurrent sign-ups safely", async () => {
    const app = createApp(TEST_APP_CONFIG);
    const email = makeEmail("dup");

    const first = await request(app)
      .post("/api/auth/signup")
      .set("Origin", APP_ORIGIN)
      .send({ email, password: "valid-password-1" });
    expect(first.status).toBe(201);

    const second = await request(app)
      .post("/api/auth/signup")
      .set("Origin", APP_ORIGIN)
      .send({ email, password: "valid-password-2" });
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe("EMAIL_EXISTS");

    const raceEmail = makeEmail("race");
    const [r1, r2] = await Promise.all([
      request(app)
        .post("/api/auth/signup")
        .set("Origin", APP_ORIGIN)
        .send({ email: raceEmail, password: "valid-password-1" }),
      request(app)
        .post("/api/auth/signup")
        .set("Origin", APP_ORIGIN)
        .send({ email: raceEmail, password: "valid-password-2" }),
    ]);

    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([201, 409]);
  });

  it("logs in a valid user and returns identical 401 for wrong email and wrong password", async () => {
    const app = createApp(TEST_APP_CONFIG);
    const email = makeEmail("login");
    const password = "correct-password-123";

    await request(app)
      .post("/api/auth/signup")
      .set("Origin", APP_ORIGIN)
      .send({ email, password });

    const okRes = await request(app)
      .post("/api/auth/login")
      .set("Origin", APP_ORIGIN)
      .send({ email, password });
    expect(okRes.status).toBe(200);
    expect(okRes.body.user.email).toBe(email);
    expect(okRes.body.user.passwordHash).toBeUndefined();
    expect(getSessionCookiePair(okRes)).toContain(`${SESSION_COOKIE_NAME}=`);

    const wrongEmailRes = await request(app)
      .post("/api/auth/login")
      .set("Origin", APP_ORIGIN)
      .send({ email: makeEmail("missing"), password });

    const wrongPasswordRes = await request(app)
      .post("/api/auth/login")
      .set("Origin", APP_ORIGIN)
      .send({ email, password: "wrong-password-123" });

    expect(wrongEmailRes.status).toBe(401);
    expect(wrongPasswordRes.status).toBe(401);
    expect(wrongEmailRes.body).toEqual(wrongPasswordRes.body);
  });

  it("returns the current user on GET /api/auth/me and rejects missing or tampered cookies", async () => {
    const app = createApp(TEST_APP_CONFIG);
    const email = makeEmail("me");

    const signupRes = await request(app)
      .post("/api/auth/signup")
      .set("Origin", APP_ORIGIN)
      .send({ email, password: "strong-password-123" });
    const cookie = getSessionCookiePair(signupRes);

    const meRes = await request(app).get("/api/auth/me").set("Cookie", cookie);
    expect(meRes.status).toBe(200);
    expect(meRes.body.user.email).toBe(email);
    expect(meRes.body.user.passwordHash).toBeUndefined();

    const noCookie = await request(app).get("/api/auth/me");
    expect(noCookie.status).toBe(401);
    expect(noCookie.body.error.code).toBe("UNAUTHENTICATED");

    const tamperedCookie = `${cookie}x`;
    const tamperedRes = await request(app)
      .get("/api/auth/me")
      .set("Cookie", tamperedCookie);
    expect(tamperedRes.status).toBe(401);
    expect(tamperedRes.body.error.code).toBe("UNAUTHENTICATED");

    const wrongSecretToken = jwt.sign(
      { sub: signupRes.body.user.id, tokenVersion: 0 },
      "different-secret-that-is-also-at-least-32-chars",
      { algorithm: "HS256", expiresIn: "7d" }
    );
    const wrongSecretRes = await request(app)
      .get("/api/auth/me")
      .set("Cookie", `${SESSION_COOKIE_NAME}=${wrongSecretToken}`);
    expect(wrongSecretRes.status).toBe(401);
    expect(wrongSecretRes.body.error.code).toBe("UNAUTHENTICATED");
  });

  it("revokes sessions on logout so a copied cookie gets 401", async () => {
    const app = createApp(TEST_APP_CONFIG);
    const email = makeEmail("logout");

    const signupRes = await request(app)
      .post("/api/auth/signup")
      .set("Origin", APP_ORIGIN)
      .send({ email, password: "strong-password-123" });
    const copiedCookie = getSessionCookiePair(signupRes);

    const beforeLogout = await request(app)
      .get("/api/auth/me")
      .set("Cookie", copiedCookie);
    expect(beforeLogout.status).toBe(200);

    const logoutRes = await request(app)
      .post("/api/auth/logout")
      .set("Origin", APP_ORIGIN)
      .set("Cookie", copiedCookie);
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.body).toEqual({ ok: true });

    const afterLogout = await request(app)
      .get("/api/auth/me")
      .set("Cookie", copiedCookie);
    expect(afterLogout.status).toBe(401);
    expect(afterLogout.body.error.code).toBe("UNAUTHENTICATED");
  });

  it("returns 200 on logout even when cookie is missing or invalid", async () => {
    const app = createApp(TEST_APP_CONFIG);

    const missing = await request(app)
      .post("/api/auth/logout")
      .set("Origin", APP_ORIGIN);
    expect(missing.status).toBe(200);
    expect(missing.body).toEqual({ ok: true });

    const invalid = await request(app)
      .post("/api/auth/logout")
      .set("Origin", APP_ORIGIN)
      .set("Cookie", `${SESSION_COOKIE_NAME}=not-a-valid-jwt`);
    expect(invalid.status).toBe(200);
    expect(invalid.body).toEqual({ ok: true });
  });

  it("rejects missing and wrong Origin headers on state-changing auth requests", async () => {
    const app = createApp(TEST_APP_CONFIG);

    for (const route of ["/api/auth/signup", "/api/auth/login", "/api/auth/logout"]) {
      const missing = await request(app).post(route).send({});
      expect(missing.status).toBe(403);
      expect(missing.body.error.code).toBe("INVALID_ORIGIN");

      const wrong = await request(app)
        .post(route)
        .set("Origin", "https://evil.example")
        .send({});
      expect(wrong.status).toBe(403);
      expect(wrong.body.error.code).toBe("INVALID_ORIGIN");
    }
  });

  it("rate limits sign-ups with 429 in standard error format", async () => {
    const app = createApp(TEST_APP_CONFIG);

    for (let i = 0; i < 10; i++) {
      const res = await request(app)
        .post("/api/auth/signup")
        .set("Origin", APP_ORIGIN)
        .send({ email: "invalid", password: "short" });
      expect(res.status).toBe(400);
    }

    const limited = await request(app)
      .post("/api/auth/signup")
      .set("Origin", APP_ORIGIN)
      .send({ email: "invalid", password: "short" });
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe("RATE_LIMITED");
  });

  it("rate limits failed logins with 429 while ignoring successful logins", async () => {
    const app = createApp(TEST_APP_CONFIG);
    const email = makeEmail("ratelimit");
    const password = "valid-password-123";

    await request(app)
      .post("/api/auth/signup")
      .set("Origin", APP_ORIGIN)
      .send({ email, password });

    // Successful logins should not count toward the failed-login limit
    for (let i = 0; i < 2; i++) {
      const ok = await request(app)
        .post("/api/auth/login")
        .set("Origin", APP_ORIGIN)
        .send({ email, password });
      expect(ok.status).toBe(200);
    }

    for (let i = 0; i < 10; i++) {
      const fail = await request(app)
        .post("/api/auth/login")
        .set("Origin", APP_ORIGIN)
        .send({ email, password: "wrong-password" });
      expect(fail.status).toBe(401);
    }

    const limited = await request(app)
      .post("/api/auth/login")
      .set("Origin", APP_ORIGIN)
      .send({ email, password: "wrong-password" });
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe("RATE_LIMITED");
  });

  it("validates APP_URL and JWT_SECRET in loadEnv without printing secrets", () => {
    expect(() =>
      loadEnv({
        NODE_ENV: "production",
        MONGODB_URI: "mongodb://localhost:27017/formdrop",
        JWT_SECRET: "x".repeat(32),
      })
    ).toThrow(/APP_URL/);

    const shortSecret = "too-short-secret-value";
    let errorMessage = "";
    try {
      loadEnv({
        NODE_ENV: "production",
        MONGODB_URI: "mongodb://localhost:27017/formdrop",
        APP_URL: "https://app.example.com",
        JWT_SECRET: shortSecret,
      });
    } catch (err) {
      errorMessage = err instanceof Error ? err.message : "";
    }
    expect(errorMessage).toContain("JWT_SECRET");
    expect(errorMessage).not.toContain(shortSecret);
  });
});
