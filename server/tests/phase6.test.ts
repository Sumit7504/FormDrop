import { randomBytes, randomUUID } from "node:crypto";
import { Types } from "mongoose";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import { connectDatabase, disconnectDatabase } from "../src/config/db";
import { loadEnv } from "../src/config/env";
import { Form } from "../src/models/Form";
import { Submission } from "../src/models/Submission";
import { User } from "../src/models/User";
import {
  createCloudflareTurnstileVerifier,
  type TurnstileResult,
  type TurnstileVerifier,
} from "../src/services/turnstile";
import { decryptSecret, encryptSecret } from "../src/utils/crypto";
import {
  MAX_CSV_EXPORT_ROWS,
  MAX_CSV_FIELD_COLUMNS,
  buildSubmissionsCsv,
  escapeCsvCell,
} from "../src/utils/csv";
import { SESSION_COOKIE_NAME } from "../src/utils/jwt";
import { assertSafeTestDatabase } from "./helpers/testDb";

const APP_ORIGIN = "http://localhost:5173";
const TEST_JWT_SECRET = "test-only-jwt-secret-that-is-at-least-32-chars";
const TEST_ENCRYPTION_KEY = randomBytes(32).toString("hex");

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

describe("Phase 6 Turnstile, redirects, and CSV export", () => {
  const createdUserIds: Types.ObjectId[] = [];
  const createdEmails: string[] = [];

  let nextTurnstileResult: TurnstileResult = "passed";
  const verifyCalls: Array<{ secret: string; token: string }> = [];
  const fakeTurnstile: TurnstileVerifier = {
    async verify(input) {
      verifyCalls.push({ secret: input.secret, token: input.token });
      return nextTurnstileResult;
    },
  };

  function makeApp() {
    const app = createApp({
      NODE_ENV: "test",
      APP_URL: APP_ORIGIN,
      JWT_SECRET: TEST_JWT_SECRET,
      encryptionKey: TEST_ENCRYPTION_KEY,
      turnstileVerifier: fakeTurnstile,
    });
    app.set("trust proxy", 1);
    return app;
  }

  async function signupAndCreateForm(
    app: ReturnType<typeof makeApp>,
    prefix: string,
    formOverrides: Record<string, unknown> = {}
  ): Promise<{
    userId: string;
    cookie: string;
    formId: string;
    publicId: string;
  }> {
    const email = `${prefix}-${randomUUID()}@example.com`.toLowerCase();
    createdEmails.push(email);

    const signupRes = await request(app)
      .post("/api/auth/signup")
      .set("Origin", APP_ORIGIN)
      .send({ email, password: "valid-password-123" });
    expect(signupRes.status).toBe(201);
    const userId = signupRes.body.user.id as string;
    const cookie = getSessionCookiePair(signupRes);
    createdUserIds.push(new Types.ObjectId(userId));

    const formRes = await request(app)
      .post("/api/forms")
      .set("Origin", APP_ORIGIN)
      .set("Cookie", cookie)
      .send({ name: `${prefix} form`, ...formOverrides });
    expect(formRes.status).toBe(201);

    return {
      userId,
      cookie,
      formId: formRes.body.form.id as string,
      publicId: formRes.body.form.publicId as string,
    };
  }

  beforeAll(async () => {
    const safeTestUri = assertSafeTestDatabase();
    await connectDatabase(safeTestUri);
    await User.init();
    await Form.init();
    await Submission.init();
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    if (createdUserIds.length > 0) {
      await Submission.deleteMany({ ownerId: { $in: createdUserIds } }).exec();
      await Form.deleteMany({ ownerId: { $in: createdUserIds } }).exec();
    }
    if (createdEmails.length > 0) {
      await User.deleteMany({ email: { $in: createdEmails } }).exec();
    }
    await disconnectDatabase();
  });

  it("encrypts turnstileSecret at rest, exposes only hasTurnstileSecret, preserves on omit, and removes on null", async () => {
    const app = makeApp();
    const { cookie, formId } = await signupAndCreateForm(app, "ts-crud");

    // Initial form has hasTurnstileSecret false and no turnstileSecret field
    const initialGet = await request(app)
      .get(`/api/forms/${formId}`)
      .set("Cookie", cookie);
    expect(initialGet.body.form.hasTurnstileSecret).toBe(false);
    expect(initialGet.body.form.turnstileSecret).toBeUndefined();

    // Set turnstileSecret via PATCH
    const rawSecret = "0x4AAAAAAA-test-secret-key";
    const setRes = await request(app)
      .patch(`/api/forms/${formId}`)
      .set("Origin", APP_ORIGIN)
      .set("Cookie", cookie)
      .send({ turnstileSecret: rawSecret });
    expect(setRes.status).toBe(200);
    expect(setRes.body.form.hasTurnstileSecret).toBe(true);
    expect(setRes.body.form.turnstileSecret).toBeUndefined();

    // Stored value in MongoDB is encrypted (v1:...) and decrypts cleanly
    const stored = await Form.findById(formId)
      .select("+turnstileSecret")
      .exec();
    expect(stored!.turnstileSecret).toMatch(/^v1:/);
    expect(stored!.turnstileSecret).not.toContain(rawSecret);
    expect(decryptSecret(stored!.turnstileSecret!, TEST_ENCRYPTION_KEY)).toBe(
      rawSecret
    );

    // Tampered ciphertext fails decryption
    expect(() =>
      decryptSecret(`${stored!.turnstileSecret!}x`, TEST_ENCRYPTION_KEY)
    ).toThrow();

    // Renaming form without turnstileSecret keeps it set
    const renameRes = await request(app)
      .patch(`/api/forms/${formId}`)
      .set("Origin", APP_ORIGIN)
      .set("Cookie", cookie)
      .send({ name: "Renamed Form" });
    expect(renameRes.status).toBe(200);
    expect(renameRes.body.form.hasTurnstileSecret).toBe(true);

    // List also exposes hasTurnstileSecret accurately without the secret
    const listRes = await request(app).get("/api/forms").set("Cookie", cookie);
    const listed = listRes.body.forms.find(
      (f: { id: string }) => f.id === formId
    );
    expect(listed.hasTurnstileSecret).toBe(true);
    expect(listed.turnstileSecret).toBeUndefined();

    // Removing turnstileSecret with null clears it
    const clearRes = await request(app)
      .patch(`/api/forms/${formId}`)
      .set("Origin", APP_ORIGIN)
      .set("Cookie", cookie)
      .send({ turnstileSecret: null });
    expect(clearRes.status).toBe(200);
    expect(clearRes.body.form.hasTurnstileSecret).toBe(false);
  });

  it("handles missing/failed/passed/unreachable Turnstile tokens, decryption failure, and never stores cf-turnstile-response", async () => {
    verifyCalls.length = 0;
    const app = makeApp();
    const { cookie, formId, publicId } = await signupAndCreateForm(
      app,
      "ts-submit",
      { redirectUrl: "https://example.com/thanks" }
    );

    const rawSecret = "turnstile-secret-123";
    await request(app)
      .patch(`/api/forms/${formId}`)
      .set("Origin", APP_ORIGIN)
      .set("Cookie", cookie)
      .send({ turnstileSecret: rawSecret });

    // Missing token -> saved as spam, browser post still gets 303 redirect!
    const missingRes = await request(app)
      .post(`/f/${publicId}`)
      .set("X-Forwarded-For", "198.51.100.1")
      .set("Content-Type", "application/x-www-form-urlencoded")
      .set("Accept", "text/html")
      .send("message=missing-token");
    expect(missingRes.status).toBe(303);
    expect(missingRes.headers.location).toBe("https://example.com/thanks");

    // Failed token -> saved as spam, still gets 303 redirect
    nextTurnstileResult = "failed";
    const failRes = await request(app)
      .post(`/f/${publicId}`)
      .set("X-Forwarded-For", "198.51.100.2")
      .set("Content-Type", "application/x-www-form-urlencoded")
      .set("Accept", "text/html")
      .send("message=failed-token&cf-turnstile-response=bad-tok");
    expect(failRes.status).toBe(303);
    expect(failRes.headers.location).toBe("https://example.com/thanks");
    expect(verifyCalls[0]).toEqual({ secret: rawSecret, token: "bad-tok" });

    // Passed token -> inbox
    nextTurnstileResult = "passed";
    const passRes = await request(app)
      .post(`/f/${publicId}`)
      .set("X-Forwarded-For", "198.51.100.3")
      .set("Content-Type", "application/json")
      .send({ message: "passed-token", "cf-turnstile-response": "good-tok" });
    expect(passRes.status).toBe(200);
    expect(passRes.body).toEqual({ ok: true });

    // Unreachable Cloudflare -> kept in inbox
    nextTurnstileResult = "unreachable";
    const downRes = await request(app)
      .post(`/f/${publicId}`)
      .set("X-Forwarded-For", "198.51.100.4")
      .set("Content-Type", "application/json")
      .send({
        message: "unreachable-cf",
        "cf-turnstile-response": "some-tok",
      });
    expect(downRes.status).toBe(200);

    // Corrupted ciphertext in DB -> decryption failure keeps message in inbox, never fails
    await Form.updateOne(
      { _id: formId },
      { $set: { turnstileSecret: "v1:bad:bad:ciphertext" } }
    ).exec();
    const corruptRes = await request(app)
      .post(`/f/${publicId}`)
      .set("X-Forwarded-For", "198.51.100.5")
      .set("Content-Type", "application/json")
      .send({
        message: "corrupt-secret",
        "cf-turnstile-response": "any-tok",
      });
    expect(corruptRes.status).toBe(200);

    const allSubs = await Submission.find({
      formId: new Types.ObjectId(formId),
    }).exec();
    for (const sub of allSubs) {
      expect(sub.data.some((f) => f.name === "cf-turnstile-response")).toBe(
        false
      );
    }

    const byMessage = new Map(
      allSubs.map((s) => [String(s.data[0]?.value), s])
    );
    expect(byMessage.get("missing-token")?.status).toBe("spam");
    expect(byMessage.get("missing-token")?.spamReason).toBe("turnstile_missing");
    expect(byMessage.get("failed-token")?.status).toBe("spam");
    expect(byMessage.get("failed-token")?.spamReason).toBe("turnstile_failed");
    expect(byMessage.get("passed-token")?.status).toBe("inbox");
    expect(byMessage.get("unreachable-cf")?.status).toBe("inbox");
    expect(byMessage.get("corrupt-secret")?.status).toBe("inbox");
  });

  it("treats Cloudflare invalid/missing secret and internal-error codes as unreachable (keeps inbox)", async () => {
    const verifier = createCloudflareTurnstileVerifier();
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    for (const errCode of [
      "missing-input-secret",
      "invalid-input-secret",
      "internal-error",
    ]) {
      fetchSpy.mockResolvedValueOnce(
        new Response(
          JSON.stringify({ success: false, "error-codes": [errCode] }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      );
      const result = await verifier.verify({ secret: "sec", token: "tok" });
      expect(result).toBe("unreachable");
    }

    // Normal invalid token error still returns "failed"
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          success: false,
          "error-codes": ["invalid-input-response"],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );
    expect(await verifier.verify({ secret: "sec", token: "tok" })).toBe(
      "failed"
    );

    fetchSpy.mockRestore();
  });

  it("redirects browser form posts (inbox and spam) only to saved redirectUrl and ignores request redirects", async () => {
    const app = makeApp();
    const withRedirect = await signupAndCreateForm(app, "redir-yes", {
      redirectUrl: "https://example.com/custom-thanks",
    });
    const noRedirect = await signupAndCreateForm(app, "redir-no");

    // Inbox browser post ignores _next and redirects to saved redirectUrl
    const okRedir = await request(app)
      .post(`/f/${withRedirect.publicId}`)
      .set("X-Forwarded-For", "192.0.2.1")
      .set("Content-Type", "application/x-www-form-urlencoded")
      .set("Accept", "text/html")
      .send("message=hi&_next=https://evil.example&redirect=https://evil.example");
    expect(okRedir.status).toBe(303);
    expect(okRedir.headers.location).toBe("https://example.com/custom-thanks");

    // Spam (_gotcha) browser post gets the SAME 303 redirect
    const spamRedir = await request(app)
      .post(`/f/${withRedirect.publicId}`)
      .set("X-Forwarded-For", "192.0.2.2")
      .set("Content-Type", "application/x-www-form-urlencoded")
      .set("Accept", "text/html")
      .send("message=spam&_gotcha=bot&_next=https://evil.example");
    expect(spamRedir.status).toBe(303);
    expect(spamRedir.headers.location).toBe("https://example.com/custom-thanks");

    // No saved redirectUrl -> thank-you HTML page, ignoring request redirect fields
    const thankYou = await request(app)
      .post(`/f/${noRedirect.publicId}`)
      .set("X-Forwarded-For", "192.0.2.3")
      .set("Content-Type", "application/x-www-form-urlencoded")
      .set("Accept", "text/html")
      .send("message=hello&_next=https://evil.example");
    expect(thankYou.status).toBe(200);
    expect(thankYou.headers["content-type"]).toContain("text/html");
    expect(thankYou.text).toContain("Thank you");

    // JSON post does not redirect even when redirectUrl is saved
    const jsonOk = await request(app)
      .post(`/f/${withRedirect.publicId}`)
      .set("X-Forwarded-For", "192.0.2.4")
      .set("Content-Type", "application/json")
      .send({ message: "json-hi" });
    expect(jsonOk.status).toBe(200);
    expect(jsonOk.body).toEqual({ ok: true });
  });

  it("exports CSV with auth/ownership, UTF-8 BOM, non-English text, escaping on headers and values, and 100-column other overflow", async () => {
    const app = makeApp();
    const owner = await signupAndCreateForm(app, "csv-owner");
    const other = await signupAndCreateForm(app, "csv-other");

    await Submission.create([
      {
        ownerId: new Types.ObjectId(owner.userId),
        formId: new Types.ObjectId(owner.formId),
        data: [
          { name: "=BadHeader", value: '=cmd|"/c calc"!A0' },
          { name: "greeting", value: 'नमस्ते, "café"\nこんにちは' },
          { name: "plusVal", value: "+123" },
          { name: "minusVal", value: "-456" },
          { name: "atVal", value: "@SUM(1,2)" },
          { name: "tabVal", value: "\tindented" },
          { name: "crVal", value: "\rreturn" },
        ],
        status: "inbox",
        spamReason: null,
        read: false,
        notifyStatus: "none",
        ai: null,
      },
      {
        ownerId: new Types.ObjectId(owner.userId),
        formId: new Types.ObjectId(owner.formId),
        data: [{ name: "note", value: "Spam row" }],
        status: "spam",
        spamReason: "honeypot",
        read: false,
        notifyStatus: "none",
        ai: null,
      },
    ]);

    // Auth & ownership checks
    expect(
      (await request(app).get(`/api/forms/${owner.formId}/submissions/export`))
        .status
    ).toBe(401);
    expect(
      (
        await request(app)
          .get(`/api/forms/${owner.formId}/submissions/export`)
          .set("Cookie", other.cookie)
      ).status
    ).toBe(404);
    expect(
      (
        await request(app)
          .get("/api/forms/not-a-valid-id/submissions/export")
          .set("Cookie", owner.cookie)
      ).status
    ).toBe(404);

    // Export inbox (default fallback for bad status)
    const exportRes = await request(app)
      .get(`/api/forms/${owner.formId}/submissions/export?status=bogus`)
      .set("Cookie", owner.cookie);

    expect(exportRes.status).toBe(200);
    expect(exportRes.headers["content-type"]).toContain("text/csv");
    expect(exportRes.headers["content-disposition"]).toContain("attachment;");

    const body = exportRes.text;
    expect(body.startsWith("\uFEFF")).toBe(true);
    expect(body).toContain("'=BadHeader");
    expect(body).toContain("\"'=cmd|\"\"/c calc\"\"!A0\"");
    expect(body).toContain('"नमस्ते, ""café""\nこんにちは"');
    expect(body).toContain("'+123");
    expect(body).toContain("'-456");
    expect(body).toContain("'@SUM(1,2)");
    expect(body).toContain("'\tindented");
    expect(body).toContain("'\rreturn");
    expect(body).not.toContain("Spam row");

    // Export spam
    const spamCsv = await request(app)
      .get(`/api/forms/${owner.formId}/submissions/export?status=spam`)
      .set("Cookie", owner.cookie);
    expect(spamCsv.status).toBe(200);
    expect(spamCsv.text).toContain("Spam row");
    expect(spamCsv.text).not.toContain("नमस्ते");

    // Unit test: formula escaping & 100-column cap with overflow in "other"
    expect(escapeCsvCell("=1+1")).toBe("'=1+1");
    expect(escapeCsvCell("plain")).toBe("plain");
    expect(MAX_CSV_EXPORT_ROWS).toBe(10_000);

    const manyFields = Array.from({ length: 105 }, (_, i) => ({
      name: `col_${i}`,
      value: `val_${i}`,
    }));
    const overflowCsv = buildSubmissionsCsv([
      {
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
        status: "inbox",
        spamReason: null,
        read: false,
        data: manyFields,
      },
    ]);
    const headerLine = overflowCsv.slice(1).split("\r\n")[0];
    const headerCols = headerLine.split(",");
    // 4 fixed + 100 field columns + 1 "other" column = 105
    expect(headerCols).toHaveLength(4 + MAX_CSV_FIELD_COLUMNS + 1);
    expect(headerCols[headerCols.length - 1]).toBe("other");
    expect(overflowCsv).toContain("col_100: val_100");
    expect(overflowCsv).toContain("col_104: val_104");
  });

  it("validates ENCRYPTION_KEY in loadEnv without printing secrets and round-trips encrypt/decrypt", () => {
    const encrypted = encryptSecret("hello-secret", TEST_ENCRYPTION_KEY);
    expect(decryptSecret(encrypted, TEST_ENCRYPTION_KEY)).toBe("hello-secret");

    expect(() =>
      loadEnv({
        NODE_ENV: "production",
        MONGODB_URI: "mongodb://localhost:27017/formdrop",
        APP_URL: "https://app.example.com",
        JWT_SECRET: TEST_JWT_SECRET,
        RESEND_API_KEY: "re_test",
        EMAIL_FROM: "no-reply@example.com",
      })
    ).toThrow(/ENCRYPTION_KEY/);

    const badKey = "not-a-64-hex-key-value";
    let errMsg = "";
    try {
      loadEnv({
        NODE_ENV: "production",
        MONGODB_URI: "mongodb://localhost:27017/formdrop",
        APP_URL: "https://app.example.com",
        JWT_SECRET: TEST_JWT_SECRET,
        RESEND_API_KEY: "re_test",
        EMAIL_FROM: "no-reply@example.com",
        ENCRYPTION_KEY: badKey,
      });
    } catch (err) {
      errMsg = err instanceof Error ? err.message : "";
    }
    expect(errMsg).toContain("ENCRYPTION_KEY");
    expect(errMsg).not.toContain(badKey);
  });
});
