import { randomUUID } from "node:crypto";
import { Types } from "mongoose";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { connectDatabase, disconnectDatabase } from "../src/config/db";
import { loadEnv } from "../src/config/env";
import { EmailQuota } from "../src/models/EmailQuota";
import { EmailToken, hashEmailToken } from "../src/models/EmailToken";
import { Form } from "../src/models/Form";
import { Submission } from "../src/models/Submission";
import { User } from "../src/models/User";
import type { EmailMessage, EmailSender } from "../src/services/email";
import { waitForBackgroundTasks } from "../src/utils/background";
import { SESSION_COOKIE_NAME } from "../src/utils/jwt";
import { assertSafeTestDatabase } from "./helpers/testDb";

const APP_ORIGIN = "http://localhost:5173";
const TEST_JWT_SECRET = "test-only-jwt-secret-that-is-at-least-32-chars";

class FakeEmailSender implements EmailSender {
  public sent: EmailMessage[] = [];
  public failNext = false;

  async send(message: EmailMessage): Promise<void> {
    if (this.failNext) {
      this.failNext = false;
      throw new Error("Simulated Resend failure");
    }
    this.sent.push(message);
  }

  lastTo(email: string): EmailMessage | undefined {
    const normalized = email.toLowerCase();
    for (let i = this.sent.length - 1; i >= 0; i--) {
      if (this.sent[i].to.toLowerCase() === normalized) {
        return this.sent[i];
      }
    }
    return undefined;
  }

  countTo(email: string): number {
    const normalized = email.toLowerCase();
    return this.sent.filter((m) => m.to.toLowerCase() === normalized).length;
  }

  reset(): void {
    this.sent = [];
    this.failNext = false;
  }
}

function extractToken(text: string): string {
  const match = text.match(/token=([^\s]+)/);
  if (!match) {
    throw new Error(`No token found in email text: ${text}`);
  }
  return decodeURIComponent(match[1]);
}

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

describe("Phase 5 email verification, password reset, and alerts", () => {
  const fakeSender = new FakeEmailSender();
  const createdUserIds: Types.ObjectId[] = [];
  const createdEmails: string[] = [];
  const trackedQuotaScopes: string[] = [];

  function makeApp() {
    const app = createApp({
      NODE_ENV: "test",
      APP_URL: APP_ORIGIN,
      JWT_SECRET: TEST_JWT_SECRET,
      emailSender: fakeSender,
    });
    app.set("trust proxy", 1);
    return app;
  }

  function makeEmail(prefix: string): string {
    const email = `${prefix}-${randomUUID()}@example.com`.toLowerCase();
    createdEmails.push(email);
    trackedQuotaScopes.push(`auth-email:${email}`);
    return email;
  }

  async function signupUser(
    app: ReturnType<typeof makeApp>,
    prefix: string
  ): Promise<{ userId: string; email: string; cookie: string }> {
    const email = makeEmail(prefix);
    const res = await request(app)
      .post("/api/auth/signup")
      .set("Origin", APP_ORIGIN)
      .send({ email, password: "valid-password-123" });
    expect(res.status).toBe(201);
    const userId = res.body.user.id as string;
    createdUserIds.push(new Types.ObjectId(userId));
    await waitForBackgroundTasks();
    return { userId, email, cookie: getSessionCookiePair(res) };
  }

  beforeAll(async () => {
    const safeTestUri = assertSafeTestDatabase();
    await connectDatabase(safeTestUri);
    await User.init();
    await Form.init();
    await Submission.init();
    await EmailToken.init();
    await EmailQuota.init();
  });

  afterAll(async () => {
    await waitForBackgroundTasks();
    if (createdUserIds.length > 0) {
      await EmailToken.deleteMany({ userId: { $in: createdUserIds } }).exec();
      await Submission.deleteMany({ ownerId: { $in: createdUserIds } }).exec();
      await Form.deleteMany({ ownerId: { $in: createdUserIds } }).exec();
    }
    if (createdEmails.length > 0) {
      await User.deleteMany({ email: { $in: createdEmails } }).exec();
    }
    if (trackedQuotaScopes.length > 0) {
      await EmailQuota.deleteMany({
        key: {
          $in: trackedQuotaScopes.flatMap((scope) => [
            new RegExp(`^${scope.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}:`),
          ]),
        },
      }).exec();
    }
    await disconnectDatabase();
  });

  it("sends hashed single-use verification email on signup, verifies user and owned forms, and rejects replay/expiry", async () => {
    fakeSender.reset();
    const app = makeApp();
    const { userId, email, cookie } = await signupUser(app, "verify-flow");

    // Create a form before verifying account email (must be verified along with user)
    const formRes = await request(app)
      .post("/api/forms")
      .set("Origin", APP_ORIGIN)
      .set("Cookie", cookie)
      .send({ name: "<script>alert(1)</script> Contact" });
    expect(formRes.status).toBe(201);
    const formId = formRes.body.form.id as string;
    expect(formRes.body.form.notifyVerifiedAt).toBeNull();

    // Verification email sent with APP_URL, plain text, no user-typed text
    const verifyMsg = fakeSender.lastTo(email);
    expect(verifyMsg).toBeDefined();
    expect(verifyMsg!.text).toContain(`${APP_ORIGIN}/verify-email?token=`);
    expect(verifyMsg!.text).not.toContain("<script>");

    const rawToken = extractToken(verifyMsg!.text);
    const storedToken = await EmailToken.findOne({
      userId: new Types.ObjectId(userId),
      type: "email_verify",
    }).exec();
    expect(storedToken).not.toBeNull();
    expect(storedToken!.tokenHash).toBe(hashEmailToken(rawToken));
    expect(storedToken!.tokenHash).not.toBe(rawToken);

    // Concurrent double-click on verification link: only one succeeds
    const [v1, v2] = await Promise.all([
      request(app)
        .post("/api/auth/verify-email")
        .set("Origin", APP_ORIGIN)
        .send({ token: rawToken }),
      request(app)
        .post("/api/auth/verify-email")
        .set("Origin", APP_ORIGIN)
        .send({ token: rawToken }),
    ]);
    expect([v1.status, v2.status].sort((a, b) => a - b)).toEqual([200, 400]);

    // User AND form using that address are now verified
    const meRes = await request(app).get("/api/auth/me").set("Cookie", cookie);
    expect(meRes.body.user.emailVerifiedAt).toEqual(expect.any(String));

    const viewForm = await request(app)
      .get(`/api/forms/${formId}`)
      .set("Cookie", cookie);
    expect(viewForm.body.form.notifyVerifiedAt).toEqual(expect.any(String));

    // A form created AFTER account email verification also has notifyVerifiedAt set
    const postVerifyForm = await request(app)
      .post("/api/forms")
      .set("Origin", APP_ORIGIN)
      .set("Cookie", cookie)
      .send({ name: "Created After Verify" });
    expect(postVerifyForm.status).toBe(201);
    expect(postVerifyForm.body.form.notifyEmail).toBe(email);
    expect(postVerifyForm.body.form.notifyVerifiedAt).toBe(
      meRes.body.user.emailVerifiedAt
    );

    // Invalid and expired tokens return 400
    const badRes = await request(app)
      .post("/api/auth/verify-email")
      .set("Origin", APP_ORIGIN)
      .send({ token: "not-a-real-token" });
    expect(badRes.status).toBe(400);
    expect(badRes.body.error.code).toBe("INVALID_TOKEN");

    const expiredRaw = "expired-raw-token-for-test";
    await EmailToken.create({
      userId: new Types.ObjectId(userId),
      formId: null,
      email,
      type: "email_verify",
      tokenHash: hashEmailToken(expiredRaw),
      expiresAt: new Date(Date.now() - 1000),
      usedAt: null,
    });
    const expiredRes = await request(app)
      .post("/api/auth/verify-email")
      .set("Origin", APP_ORIGIN)
      .send({ token: expiredRaw });
    expect(expiredRes.status).toBe(400);
  });

  it("limits verification and reset emails to 3 per hour per address and gives identical forgot-password replies", async () => {
    fakeSender.reset();
    const app = makeApp();
    const { email, cookie } = await signupUser(app, "quota-auth");
    // Sign-up used slot 1 of 3
    expect(fakeSender.countTo(email)).toBe(1);

    // Resend uses slot 2
    const resend1 = await request(app)
      .post("/api/auth/resend-verification")
      .set("Origin", APP_ORIGIN)
      .set("Cookie", cookie);
    expect(resend1.status).toBe(200);
    await waitForBackgroundTasks();
    expect(fakeSender.countTo(email)).toBe(2);

    // Forgot password uses slot 3 (existing user)
    const forgotExisting = await request(app)
      .post("/api/auth/forgot-password")
      .set("Origin", APP_ORIGIN)
      .send({ email });
    await waitForBackgroundTasks();
    expect(forgotExisting.status).toBe(200);
    expect(fakeSender.countTo(email)).toBe(3);

    // 4th auth email in the same hour gets the SAME 200 reply, but sends NO email
    const forgotLimited = await request(app)
      .post("/api/auth/forgot-password")
      .set("Origin", APP_ORIGIN)
      .send({ email });
    await waitForBackgroundTasks();
    expect(forgotLimited.status).toBe(200);
    expect(forgotLimited.body).toEqual(forgotExisting.body);
    expect(fakeSender.countTo(email)).toBe(3);

    // Non-existing email gets the EXACT same reply and sends NO email
    const missingEmail = makeEmail("missing-user");
    const forgotMissing = await request(app)
      .post("/api/auth/forgot-password")
      .set("Origin", APP_ORIGIN)
      .send({ email: missingEmail });
    await waitForBackgroundTasks();
    expect(forgotMissing.status).toBe(200);
    expect(forgotMissing.body).toEqual(forgotExisting.body);
    expect(fakeSender.countTo(missingEmail)).toBe(0);
  });

  it("resets password, increases tokenVersion, invalidates old sessions, and rejects token replay", async () => {
    fakeSender.reset();
    const app = makeApp();
    const { email, cookie: oldCookie } = await signupUser(app, "reset-flow");

    const forgotRes = await request(app)
      .post("/api/auth/forgot-password")
      .set("Origin", APP_ORIGIN)
      .send({ email });
    expect(forgotRes.status).toBe(200);
    await waitForBackgroundTasks();

    const resetMsg = fakeSender.lastTo(email);
    expect(resetMsg).toBeDefined();
    expect(resetMsg!.text).toContain(`${APP_ORIGIN}/reset-password?token=`);
    const resetToken = extractToken(resetMsg!.text);

    // Reset with short password fails validation (does not consume token)
    const weakRes = await request(app)
      .post("/api/auth/reset-password")
      .set("Origin", APP_ORIGIN)
      .send({ token: resetToken, password: "short" });
    expect(weakRes.status).toBe(400);
    expect(weakRes.body.error.code).toBe("VALIDATION_ERROR");

    // Valid reset succeeds
    const resetRes = await request(app)
      .post("/api/auth/reset-password")
      .set("Origin", APP_ORIGIN)
      .send({ token: resetToken, password: "new-strong-password-456" });
    expect(resetRes.status).toBe(200);

    // Old cookie is revoked via tokenVersion bump
    const oldMe = await request(app).get("/api/auth/me").set("Cookie", oldCookie);
    expect(oldMe.status).toBe(401);

    // Replaying the same reset token fails
    const replay = await request(app)
      .post("/api/auth/reset-password")
      .set("Origin", APP_ORIGIN)
      .send({ token: resetToken, password: "another-password-789" });
    expect(replay.status).toBe(400);
    expect(replay.body.error.code).toBe("INVALID_TOKEN");

    // New password logs in
    const loginRes = await request(app)
      .post("/api/auth/login")
      .set("Origin", APP_ORIGIN)
      .send({ email, password: "new-strong-password-456" });
    expect(loginRes.status).toBe(200);
  });

  it("changes notifyEmail only for verified accounts, verifies without login, ignores stale tokens, and limits by user across IPs", async () => {
    fakeSender.reset();
    const app = makeApp();
    const owner = await signupUser(app, "notify-owner");
    const other = await signupUser(app, "notify-other");

    const formRes = await request(app)
      .post("/api/forms")
      .set("Origin", APP_ORIGIN)
      .set("Cookie", owner.cookie)
      .send({ name: "Secret Custom Name That Must Not Appear" });
    const formId = formRes.body.form.id as string;

    const targetEmail1 = makeEmail("alerts-one");
    const targetEmail2 = makeEmail("alerts-two");

    // Blocked while account email is unverified
    const blocked = await request(app)
      .post(`/api/forms/${formId}/notify-email`)
      .set("Origin", APP_ORIGIN)
      .set("Cookie", owner.cookie)
      .set("X-Forwarded-For", "198.51.100.10")
      .send({ notifyEmail: targetEmail1 });
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe("EMAIL_NOT_VERIFIED");

    // Verify account email
    const accountToken = extractToken(fakeSender.lastTo(owner.email)!.text);
    const verifyAccount = await request(app)
      .post("/api/auth/verify-email")
      .set("Origin", APP_ORIGIN)
      .send({ token: accountToken });
    expect(verifyAccount.status).toBe(200);

    // Another user cannot change it (404)
    const otherChange = await request(app)
      .post(`/api/forms/${formId}/notify-email`)
      .set("Origin", APP_ORIGIN)
      .set("Cookie", other.cookie)
      .set("X-Forwarded-For", "198.51.100.11")
      .send({ notifyEmail: targetEmail1 });
    // Other user isn't verified yet -> 403; verify other user first to assert 404
    expect(otherChange.status).toBe(403);
    await request(app)
      .post("/api/auth/verify-email")
      .set("Origin", APP_ORIGIN)
      .send({ token: extractToken(fakeSender.lastTo(other.email)!.text) });
    const other404 = await request(app)
      .post(`/api/forms/${formId}/notify-email`)
      .set("Origin", APP_ORIGIN)
      .set("Cookie", other.cookie)
      .set("X-Forwarded-For", "198.51.100.12")
      .send({ notifyEmail: targetEmail1 });
    expect(other404.status).toBe(404);

    // Change notifyEmail to targetEmail1 (clears notifyVerifiedAt, no user-typed text in email)
    const change1 = await request(app)
      .post(`/api/forms/${formId}/notify-email`)
      .set("Origin", APP_ORIGIN)
      .set("Cookie", owner.cookie)
      .set("X-Forwarded-For", "198.51.100.20")
      .send({ notifyEmail: targetEmail1 });
    expect(change1.status).toBe(200);
    expect(change1.body.form.notifyEmail).toBe(targetEmail1);
    expect(change1.body.form.notifyVerifiedAt).toBeNull();
    await waitForBackgroundTasks();

    const msg1 = fakeSender.lastTo(targetEmail1);
    expect(msg1).toBeDefined();
    expect(msg1!.text).not.toContain("Secret Custom Name That Must Not Appear");
    const token1 = extractToken(msg1!.text);

    // Change notifyEmail again to targetEmail2 before clicking token1
    const change2 = await request(app)
      .post(`/api/forms/${formId}/notify-email`)
      .set("Origin", APP_ORIGIN)
      .set("Cookie", owner.cookie)
      .set("X-Forwarded-For", "198.51.100.21")
      .send({ notifyEmail: targetEmail2 });
    expect(change2.status).toBe(200);
    await waitForBackgroundTasks();

    const token2 = extractToken(fakeSender.lastTo(targetEmail2)!.text);

    // Stale token1 does NOT verify targetEmail2
    await request(app)
      .post("/api/forms/verify-notify-email")
      .set("Origin", APP_ORIGIN)
      .send({ token: token1 });
    const afterStale = await request(app)
      .get(`/api/forms/${formId}`)
      .set("Cookie", owner.cookie);
    expect(afterStale.body.form.notifyVerifiedAt).toBeNull();

    // token2 verifies WITHOUT login!
    const verifyNoLogin = await request(app)
      .post("/api/forms/verify-notify-email")
      .set("Origin", APP_ORIGIN)
      .send({ token: token2 });
    expect(verifyNoLogin.status).toBe(200);
    expect(verifyNoLogin.body).toEqual({ ok: true });

    const afterVerify = await request(app)
      .get(`/api/forms/${formId}`)
      .set("Cookie", owner.cookie);
    expect(afterVerify.body.form.notifyVerifiedAt).toEqual(expect.any(String));

    // User-scoped rate limit triggers across DIFFERENT IPs (already used 3: blocked, change1, change2)
    for (let i = 0; i < 2; i++) {
      const r = await request(app)
        .post(`/api/forms/${formId}/notify-email/resend`)
        .set("Origin", APP_ORIGIN)
        .set("Cookie", owner.cookie)
        .set("X-Forwarded-For", `198.51.100.${30 + i}`);
      expect(r.status).toBe(200);
    }

    const limited = await request(app)
      .post(`/api/forms/${formId}/notify-email/resend`)
      .set("Origin", APP_ORIGIN)
      .set("Cookie", owner.cookie)
      .set("X-Forwarded-For", "198.51.100.99");
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe("RATE_LIMITED");
  });

  it("sends alerts in background only for inbox on verified forms, survives email failures, and enforces atomic 20/hour cap", async () => {
    fakeSender.reset();
    const app = makeApp();
    const user = await signupUser(app, "alerts-flow");

    const formRes = await request(app)
      .post("/api/forms")
      .set("Origin", APP_ORIGIN)
      .set("Cookie", user.cookie)
      .send({ name: "Support Form" });
    const formId = formRes.body.form.id as string;
    const publicId = formRes.body.form.publicId as string;
    trackedQuotaScopes.push(`alert:${formId}`);

    // Unverified form sends NO alert
    const unverifiedSubmit = await request(app)
      .post(`/f/${publicId}`)
      .set("X-Forwarded-For", "192.0.2.10")
      .set("Content-Type", "application/json")
      .send({ message: "No alert expected" });
    expect(unverifiedSubmit.status).toBe(200);
    await waitForBackgroundTasks();
    expect(fakeSender.sent.filter((m) => m.subject.includes("Support Form"))).toHaveLength(0);

    // Verify account email (also verifies the form)
    const verifyToken = extractToken(fakeSender.lastTo(user.email)!.text);
    await request(app)
      .post("/api/auth/verify-email")
      .set("Origin", APP_ORIGIN)
      .send({ token: verifyToken });

    // Spam submission sends NO alert
    const spamSubmit = await request(app)
      .post(`/f/${publicId}`)
      .set("X-Forwarded-For", "192.0.2.11")
      .set("Content-Type", "application/json")
      .send({ _gotcha: "bot", message: "Spam" });
    expect(spamSubmit.status).toBe(200);
    await waitForBackgroundTasks();
    expect(fakeSender.sent.filter((m) => m.subject.includes("Support Form"))).toHaveLength(0);

    // Failed email send does NOT fail submission and sets notifyStatus: "failed"
    fakeSender.failNext = true;
    const failSubmit = await request(app)
      .post(`/f/${publicId}`)
      .set("X-Forwarded-For", "192.0.2.12")
      .set("Content-Type", "application/json")
      .send({ message: "Email will fail" });
    expect(failSubmit.status).toBe(200);
    await waitForBackgroundTasks();

    const failedSub = await Submission.findOne({
      formId: new Types.ObjectId(formId),
      status: "inbox",
      "data.value": "Email will fail",
    }).exec();
    expect(failedSub).not.toBeNull();
    expect(failedSub!.notifyStatus).toBe("failed");

    // Atomic 20/hour cap: failed attempt counted as #1; send 25 concurrent submissions (5/IP across 5 IPs)
    const concurrent: Promise<request.Response>[] = [];
    for (let ipIdx = 20; ipIdx < 25; ipIdx++) {
      for (let i = 0; i < 5; i++) {
        concurrent.push(
          request(app)
            .post(`/f/${publicId}`)
            .set("X-Forwarded-For", `192.0.2.${ipIdx}`)
            .set("Content-Type", "application/json")
            .send({ message: `Concurrent ${ipIdx}-${i}` })
        );
      }
    }
    const responses = await Promise.all(concurrent);
    for (const r of responses) {
      expect(r.status).toBe(200);
    }
    await waitForBackgroundTasks();

    const alertEmails = fakeSender.sent.filter((m) =>
      m.subject.includes("Support Form")
    );
    expect(alertEmails).toHaveLength(19); // 1 failed + 19 sent = 20 total quota slots

    const allInbox = await Submission.find({
      formId: new Types.ObjectId(formId),
      status: "inbox",
    }).exec();
    const sentCount = allInbox.filter((s) => s.notifyStatus === "sent").length;
    const failedCount = allInbox.filter((s) => s.notifyStatus === "failed").length;
    const limitedCount = allInbox.filter(
      (s) => s.notifyStatus === "rate_limited"
    ).length;

    expect(sentCount).toBe(19);
    expect(failedCount).toBe(1);
    expect(limitedCount).toBe(6);
  }, 20_000);

  it("validates RESEND_API_KEY and EMAIL_FROM in non-test env without printing secrets", () => {
    let errMsg = "";
    try {
      loadEnv({
        NODE_ENV: "production",
        MONGODB_URI: "mongodb://localhost:27017/formdrop",
        APP_URL: "https://app.example.com",
        JWT_SECRET: TEST_JWT_SECRET,
      });
    } catch (err) {
      errMsg = err instanceof Error ? err.message : "";
    }
    expect(errMsg).toContain("RESEND_API_KEY");
    expect(errMsg).toContain("EMAIL_FROM");
  });
});
