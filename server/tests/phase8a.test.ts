import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Types } from "mongoose";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { connectDatabase, disconnectDatabase } from "../src/config/db";
import { loadEnv } from "../src/config/env";
import {
  EmailQuota,
  MAX_INBOX_PER_DAY_PER_FORM,
  MAX_SPAM_PER_DAY_PER_FORM,
  ONE_DAY_MS,
} from "../src/models/EmailQuota";
import { Form } from "../src/models/Form";
import { Submission } from "../src/models/Submission";
import { User } from "../src/models/User";
import { SESSION_COOKIE_NAME } from "../src/utils/jwt";
import { assertSafeTestDatabase } from "./helpers/testDb";

const APP_ORIGIN = "http://localhost:4000";
const TEST_JWT_SECRET = "test-only-jwt-secret-that-is-at-least-32-chars";

function getSessionCookiePair(res: request.Response): string {
  const header = res.headers["set-cookie"];
  const cookies = !header ? [] : Array.isArray(header) ? header : [header];
  const sessionHeader = cookies.find((c) =>
    c.startsWith(`${SESSION_COOKIE_NAME}=`)
  );
  if (!sessionHeader) {
    throw new Error("Expected session cookie header to be set");
  }
  return sessionHeader.split(";")[0];
}

describe("Phase 8a production readiness", () => {
  const createdUserIds: Types.ObjectId[] = [];
  const createdEmails: string[] = [];
  const trackedQuotaKeys: RegExp[] = [];
  let tempDistDir = "";

  async function signupUser(
    app: ReturnType<typeof createApp>,
    prefix: string
  ): Promise<{ userId: string; cookie: string }> {
    const email = `${prefix}-${randomUUID()}@example.com`.toLowerCase();
    createdEmails.push(email);

    const res = await request(app)
      .post("/api/auth/signup")
      .set("Origin", APP_ORIGIN)
      .send({ email, password: "valid-password-123" });
    expect(res.status).toBe(201);
    const userId = res.body.user.id as string;
    createdUserIds.push(new Types.ObjectId(userId));
    return { userId, cookie: getSessionCookiePair(res) };
  }

  beforeAll(async () => {
    const safeTestUri = assertSafeTestDatabase();
    await connectDatabase(safeTestUri);
    await User.init();
    await Form.init();
    await Submission.init();
    await EmailQuota.init();

    tempDistDir = fs.mkdtempSync(path.join(os.tmpdir(), "formdrop-dist-"));
    fs.writeFileSync(
      path.join(tempDistDir, "index.html"),
      "<!doctype html><html><body>SPA_INDEX_OK</body></html>",
      "utf8"
    );
  });

  afterAll(async () => {
    if (tempDistDir) {
      fs.rmSync(tempDistDir, { recursive: true, force: true });
    }
    if (createdUserIds.length > 0) {
      await Submission.deleteMany({ ownerId: { $in: createdUserIds } }).exec();
      await Form.deleteMany({ ownerId: { $in: createdUserIds } }).exec();
    }
    if (createdEmails.length > 0) {
      await User.deleteMany({ email: { $in: createdEmails } }).exec();
    }
    if (trackedQuotaKeys.length > 0) {
      await EmailQuota.deleteMany({ key: { $in: trackedQuotaKeys } }).exec();
    }
    await disconnectDatabase();
  });

  it("serves SPA index.html for /forms and client routes, but skips /api, /api/..., /f, and /f/...", async () => {
    const app = createApp({
      NODE_ENV: "production",
      APP_URL: APP_ORIGIN,
      JWT_SECRET: TEST_JWT_SECRET,
      clientDistDir: tempDistDir,
    });

    for (const spaRoute of ["/login", "/forms", "/forms/123/setup"]) {
      const res = await request(app).get(spaRoute);
      expect(res.status).toBe(200);
      expect(res.headers["content-type"]).toContain("text/html");
      expect(res.text).toContain("SPA_INDEX_OK");

      const csp = res.headers["content-security-policy"] ?? "";
      expect(csp).toContain("https://fonts.googleapis.com");
      expect(csp).toContain("https://fonts.gstatic.com");
      expect(csp).toContain("script-src 'self'");
      expect(csp).toContain("frame-ancestors 'none'");
    }

    for (const apiOrSubmit of ["/api", "/api/does-not-exist", "/f", "/f/nope"]) {
      const res = await request(app).get(apiOrSubmit);
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe("NOT_FOUND");
    }
  });

  it("mounts GET /api/debug-ip only when DEBUG_IP is enabled and respects TRUST_PROXY against spoofed headers", async () => {
    const appOff = createApp({
      NODE_ENV: "production",
      APP_URL: APP_ORIGIN,
      JWT_SECRET: TEST_JWT_SECRET,
      trustProxy: 1,
      debugIp: false,
    });
    expect((await request(appOff).get("/api/debug-ip")).status).toBe(404);

    const appOn = createApp({
      NODE_ENV: "production",
      APP_URL: APP_ORIGIN,
      JWT_SECRET: TEST_JWT_SECRET,
      trustProxy: 1,
      debugIp: true,
    });

    const dbg = await request(appOn)
      .get("/api/debug-ip")
      .set("X-Forwarded-For", "1.1.1.1, 203.0.113.50");
    expect(dbg.status).toBe(200);
    expect(dbg.body).toEqual({
      ip: "203.0.113.50",
      xForwardedForCount: 2,
    });

    // Rate limiter must use 203.0.113.50 and ignore spoofed left-hand IPs
    const { cookie } = await signupUser(appOn, "p8-ip");
    const formRes = await request(appOn)
      .post("/api/forms")
      .set("Origin", APP_ORIGIN)
      .set("Cookie", cookie)
      .send({ name: "IP Test" });
    const publicId = formRes.body.form.publicId as string;

    for (let i = 1; i <= 5; i++) {
      const ok = await request(appOn)
        .post(`/f/${publicId}`)
        .set("X-Forwarded-For", `1.1.1.${i}, 203.0.113.50`)
        .set("Content-Type", "application/json")
        .send({ message: `ok-${i}` });
      expect(ok.status).toBe(200);
    }

    const blocked = await request(appOn)
      .post(`/f/${publicId}`)
      .set("X-Forwarded-For", "1.1.1.99, 203.0.113.50")
      .set("Content-Type", "application/json")
      .send({ message: "should-block" });
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe("RATE_LIMITED");
  });

  it("enforces the 20 forms per account limit atomically under concurrent requests", async () => {
    const app = createApp({
      NODE_ENV: "test",
      APP_URL: APP_ORIGIN,
      JWT_SECRET: TEST_JWT_SECRET,
    });
    const { userId, cookie } = await signupUser(app, "p8-20forms");

    // Pre-seed 18 forms occupying slots 0..17
    const seedDocs = Array.from({ length: 18 }, (_, slot) => ({
      ownerId: new Types.ObjectId(userId),
      formSlot: slot,
      name: `Seed ${slot}`,
      publicId: `seed-${randomUUID()}`,
      websiteUrl: null,
      notifyEmail: "seed@example.com",
      notifyVerifiedAt: null,
      redirectUrl: null,
      turnstileSecret: null,
      aiEnabled: false,
      active: true,
    }));
    await Form.insertMany(seedDocs);

    // Fire 6 concurrent create requests: strictly 2 must succeed (slots 18 & 19) and 4 must get 403
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        request(app)
          .post("/api/forms")
          .set("Origin", APP_ORIGIN)
          .set("Cookie", cookie)
          .send({ name: `Race Form ${i}` })
      )
    );

    const createdCount = results.filter((r) => r.status === 201).length;
    const rejectedCount = results.filter(
      (r) => r.status === 403 && r.body.error.code === "FORM_LIMIT_REACHED"
    ).length;

    expect(createdCount).toBe(2);
    expect(rejectedCount).toBe(4);

    const totalInDb = await Form.countDocuments({
      ownerId: new Types.ObjectId(userId),
    }).exec();
    expect(totalInDb).toBe(20);
  }, 15_000);

  it("enforces separate daily caps (500 inbox -> 429, 200 spam -> silently dropped with success)", async () => {
    const app = createApp({
      NODE_ENV: "test",
      APP_URL: APP_ORIGIN,
      JWT_SECRET: TEST_JWT_SECRET,
      trustProxy: 1,
    });
    const { cookie } = await signupUser(app, "p8-daily");

    const formRes = await request(app)
      .post("/api/forms")
      .set("Origin", APP_ORIGIN)
      .set("Cookie", cookie)
      .send({ name: "Daily Cap Form" });
    const formId = formRes.body.form.id as string;
    const publicId = formRes.body.form.publicId as string;

    const bucket = Math.floor(Date.now() / ONE_DAY_MS);
    const spamKey = `submit-spam-day:${formId}:${bucket}`;
    const inboxKey = `submit-inbox-day:${formId}:${bucket}`;
    trackedQuotaKeys.push(
      new RegExp(`^submit-spam-day:${formId}:`),
      new RegExp(`^submit-inbox-day:${formId}:`)
    );

    // Exhaust the 200 spam/day cap directly
    await EmailQuota.create({
      key: spamKey,
      count: MAX_SPAM_PER_DAY_PER_FORM,
      expiresAt: new Date((bucket + 2) * ONE_DAY_MS),
    });

    // Extra spam gets 200 { ok: true } and is NOT saved
    const droppedSpam = await request(app)
      .post(`/f/${publicId}`)
      .set("X-Forwarded-For", "198.51.100.1")
      .set("Content-Type", "application/json")
      .send({ _gotcha: "bot", message: "Spam over limit" });
    expect(droppedSpam.status).toBe(200);
    expect(droppedSpam.body).toEqual({ ok: true });

    const savedSpam = await Submission.countDocuments({
      formId: new Types.ObjectId(formId),
      status: "spam",
    }).exec();
    expect(savedSpam).toBe(0);

    // Real inbox message STILL succeeds (spam cap did NOT consume inbox quota)
    const realOk = await request(app)
      .post(`/f/${publicId}`)
      .set("X-Forwarded-For", "198.51.100.2")
      .set("Content-Type", "application/json")
      .send({ message: "Real message" });
    expect(realOk.status).toBe(200);

    // Now exhaust the 500 inbox/day cap
    await EmailQuota.updateOne(
      { key: inboxKey },
      { $set: { count: MAX_INBOX_PER_DAY_PER_FORM } }
    ).exec();

    const blockedInbox = await request(app)
      .post(`/f/${publicId}`)
      .set("X-Forwarded-For", "198.51.100.3")
      .set("Content-Type", "application/json")
      .send({ message: "Inbox over limit" });
    expect(blockedInbox.status).toBe(429);
    expect(blockedInbox.body.error.code).toBe("DAILY_LIMIT_REACHED");

    const savedInbox = await Submission.countDocuments({
      formId: new Types.ObjectId(formId),
      status: "inbox",
    }).exec();
    expect(savedInbox).toBe(1);
  });

  it("validates TRUST_PROXY and DEBUG_IP in loadEnv", () => {
    const base = {
      NODE_ENV: "production",
      MONGODB_URI: "mongodb://localhost:27017/formdrop",
      APP_URL: "https://app.example.com",
      JWT_SECRET: TEST_JWT_SECRET,
      RESEND_API_KEY: "re_test",
      EMAIL_FROM: "no-reply@example.com",
      ENCRYPTION_KEY: "a".repeat(64),
    };

    const defaults = loadEnv(base);
    expect(defaults.TRUST_PROXY).toBe(0);
    expect(defaults.DEBUG_IP).toBe(false);

    const enabled = loadEnv({ ...base, TRUST_PROXY: "2", DEBUG_IP: "true" });
    expect(enabled.TRUST_PROXY).toBe(2);
    expect(enabled.DEBUG_IP).toBe(true);

    expect(() => loadEnv({ ...base, TRUST_PROXY: "99" })).toThrow(/TRUST_PROXY/);
  });
});
