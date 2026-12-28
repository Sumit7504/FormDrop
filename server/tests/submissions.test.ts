import { randomUUID } from "node:crypto";
import { Types } from "mongoose";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { connectDatabase, disconnectDatabase } from "../src/config/db";
import { Form } from "../src/models/Form";
import { Submission } from "../src/models/Submission";
import { User } from "../src/models/User";
import { SESSION_COOKIE_NAME } from "../src/utils/jwt";
import { assertSafeTestDatabase } from "./helpers/testDb";

const APP_ORIGIN = "http://localhost:5173";
const TEST_APP_CONFIG = {
  NODE_ENV: "test" as const,
  APP_URL: APP_ORIGIN,
  JWT_SECRET: "test-only-jwt-secret-that-is-at-least-32-chars",
};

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

describe("Phase 4 public submissions, spam checks, and inbox API", () => {
  const createdUserIds: Types.ObjectId[] = [];
  const createdEmails: string[] = [];

  async function signupAndCreateForm(
    app: ReturnType<typeof createApp>,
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
    if (createdUserIds.length > 0) {
      await Submission.deleteMany({ ownerId: { $in: createdUserIds } }).exec();
      await Form.deleteMany({ ownerId: { $in: createdUserIds } }).exec();
    }
    if (createdEmails.length > 0) {
      await User.deleteMany({ email: { $in: createdEmails } }).exec();
    }
    await disconnectDatabase();
  });

  it("accepts JSON and URL-encoded posts from any origin, preserves field order, skips _ fields, and supports lists of text", async () => {
    const app = createApp(TEST_APP_CONFIG);
    app.set("trust proxy", 1);
    const { cookie, formId, publicId } = await signupAndCreateForm(
      app,
      "sub-basic"
    );

    // JSON post
    const jsonRes = await request(app)
      .post(`/f/${publicId}`)
      .set("X-Forwarded-For", "198.51.100.1")
      .set("Origin", "https://any-site.example")
      .set("Content-Type", "application/json")
      .send({
        _next: "https://evil.example",
        _gotcha: "",
        first: "Alice",
        topics: ["sales", "support"],
        message: "Hello there",
      });

    expect(jsonRes.status).toBe(200);
    expect(jsonRes.body).toEqual({ ok: true });
    expect(jsonRes.headers["access-control-allow-origin"]).toBe("*");
    expect(jsonRes.headers["access-control-allow-credentials"]).toBeUndefined();

    // URL-encoded browser form post
    const formPostRes = await request(app)
      .post(`/f/${publicId}`)
      .set("X-Forwarded-For", "198.51.100.2")
      .set("Content-Type", "application/x-www-form-urlencoded")
      .set("Accept", "text/html")
      .send("first=Bob&_gotcha=&tag=a&tag=b&message=Hi");

    expect(formPostRes.status).toBe(200);
    expect(formPostRes.headers["content-type"]).toContain("text/html");
    expect(formPostRes.text).toContain("Thank you");

    const listRes = await request(app)
      .get(`/api/forms/${formId}/submissions`)
      .set("Cookie", cookie);

    expect(listRes.status).toBe(200);
    expect(listRes.body.counts).toEqual({ inbox: 2, spam: 0 });
    expect(listRes.body.total).toBe(2);
    expect(listRes.body.page).toBe(1);
    expect(listRes.body.totalPages).toBe(1);

    const [bobSub, aliceSub] = listRes.body.submissions;
    expect(aliceSub.data).toEqual([
      { name: "first", value: "Alice" },
      { name: "topics", value: ["sales", "support"] },
      { name: "message", value: "Hello there" },
    ]);
    expect(bobSub.data).toEqual([
      { name: "first", value: "Bob" },
      { name: "tag", value: ["a", "b"] },
      { name: "message", value: "Hi" },
    ]);
  });

  it("handles CORS preflight OPTIONS /f/:publicId without counting toward rate limits", async () => {
    const app = createApp(TEST_APP_CONFIG);
    const { publicId } = await signupAndCreateForm(app, "sub-preflight");

    // 7 preflight requests should all succeed and not consume the 5/min POST limit
    for (let i = 0; i < 7; i++) {
      const preflight = await request(app)
        .options(`/f/${publicId}`)
        .set("Origin", "https://static-site.example")
        .set("Access-Control-Request-Method", "POST")
        .set("Access-Control-Request-Headers", "Content-Type");

      expect(preflight.status).toBe(204);
      expect(preflight.headers["access-control-allow-origin"]).toBe("*");
      expect(
        preflight.headers["access-control-allow-credentials"]
      ).toBeUndefined();
      expect(preflight.headers["access-control-allow-methods"]).toContain("POST");
    }

    // All 5 allowed POSTs should still succeed
    for (let i = 0; i < 5; i++) {
      const res = await request(app)
        .post(`/f/${publicId}`)
        .set("Content-Type", "application/json")
        .send({ message: `msg ${i}` });
      expect(res.status).toBe(200);
    }
  });

  it("enforces 415, 413, 400, and 404 with JSON for JSON posts and HTML for browser form posts", async () => {
    const app = createApp(TEST_APP_CONFIG);
    app.set("trust proxy", 1);
    const { publicId } = await signupAndCreateForm(app, "sub-errors");
    const { publicId: inactivePublicId } = await signupAndCreateForm(
      app,
      "sub-inactive",
      { active: false }
    );

    // 415 unsupported content-type
    const plainRes = await request(app)
      .post(`/f/${publicId}`)
      .set("X-Forwarded-For", "203.0.113.1")
      .set("Content-Type", "text/plain")
      .set("Accept", "application/json")
      .send("hello");
    expect(plainRes.status).toBe(415);
    expect(plainRes.body.error.code).toBe("UNSUPPORTED_MEDIA_TYPE");

    const multiRes = await request(app)
      .post(`/f/${publicId}`)
      .set("X-Forwarded-For", "203.0.113.2")
      .set("Content-Type", "multipart/form-data; boundary=abc")
      .set("Accept", "application/json")
      .send("--abc--");
    expect(multiRes.status).toBe(415);

    // 413 oversized body (JSON and browser form HTML)
    const bigJson = await request(app)
      .post(`/f/${publicId}`)
      .set("X-Forwarded-For", "203.0.113.3")
      .set("Content-Type", "application/json")
      .send({ message: "a".repeat(105 * 1024) });
    expect(bigJson.status).toBe(413);
    expect(bigJson.body.error.code).toBe("PAYLOAD_TOO_LARGE");

    const bigHtml = await request(app)
      .post(`/f/${publicId}`)
      .set("X-Forwarded-For", "203.0.113.4")
      .set("Content-Type", "application/x-www-form-urlencoded")
      .set("Accept", "text/html")
      .send(`message=${"a".repeat(105 * 1024)}`);
    expect(bigHtml.status).toBe(413);
    expect(bigHtml.headers["content-type"]).toContain("text/html");

    // 400 > 50 fields
    const manyFields: Record<string, string> = {};
    for (let i = 0; i < 51; i++) {
      manyFields[`f${i}`] = "v";
    }
    const tooMany = await request(app)
      .post(`/f/${publicId}`)
      .set("X-Forwarded-For", "203.0.113.5")
      .set("Content-Type", "application/json")
      .send(manyFields);
    expect(tooMany.status).toBe(400);
    expect(tooMany.body.error.code).toBe("TOO_MANY_FIELDS");

    // 400 nested object, non-text list item, non-text primitive, empty data
    const nested = await request(app)
      .post(`/f/${publicId}`)
      .set("X-Forwarded-For", "203.0.113.6")
      .set("Content-Type", "application/json")
      .send({ nested: { a: "b" } });
    expect(nested.status).toBe(400);

    const badList = await request(app)
      .post(`/f/${publicId}`)
      .set("X-Forwarded-For", "203.0.113.7")
      .set("Content-Type", "application/json")
      .send({ tags: ["ok", 42] });
    expect(badList.status).toBe(400);

    const emptyHtml = await request(app)
      .post(`/f/${publicId}`)
      .set("X-Forwarded-For", "203.0.113.8")
      .set("Content-Type", "application/x-www-form-urlencoded")
      .set("Accept", "text/html")
      .send("name=%20%20");
    expect(emptyHtml.status).toBe(400);
    expect(emptyHtml.headers["content-type"]).toContain("text/html");

    // 404 unknown and inactive forms (JSON and HTML)
    const unknownJson = await request(app)
      .post("/f/does-not-exist")
      .set("X-Forwarded-For", "203.0.113.9")
      .set("Content-Type", "application/json")
      .send({ message: "hi" });
    expect(unknownJson.status).toBe(404);
    expect(unknownJson.body.error.code).toBe("FORM_NOT_FOUND");

    const inactiveHtml = await request(app)
      .post(`/f/${inactivePublicId}`)
      .set("X-Forwarded-For", "203.0.113.10")
      .set("Content-Type", "application/x-www-form-urlencoded")
      .set("Accept", "text/html")
      .send("message=hi");
    expect(inactiveHtml.status).toBe(404);
    expect(inactiveHtml.headers["content-type"]).toContain("text/html");
  });

  it("handles _gotcha honeypot, Origin host mismatch (ignoring www), and Origin null as no Origin", async () => {
    const app = createApp(TEST_APP_CONFIG);
    app.set("trust proxy", 1);
    const { cookie, formId, publicId } = await signupAndCreateForm(
      app,
      "sub-spam",
      { websiteUrl: "https://example.com" }
    );

    // _gotcha filled replies as success and saves as spam
    const botRes = await request(app)
      .post(`/f/${publicId}`)
      .set("X-Forwarded-For", "192.0.2.1")
      .set("Content-Type", "application/json")
      .send({ _gotcha: "im-a-bot", message: "Buy now" });
    expect(botRes.status).toBe(200);
    expect(botRes.body).toEqual({ ok: true });

    // Origin mismatch saves as spam
    const mismatchRes = await request(app)
      .post(`/f/${publicId}`)
      .set("X-Forwarded-For", "192.0.2.2")
      .set("Origin", "https://other.example")
      .set("Content-Type", "application/json")
      .send({ message: "From wrong origin" });
    expect(mismatchRes.status).toBe(200);

    // www. matches non-www -> inbox
    const wwwRes = await request(app)
      .post(`/f/${publicId}`)
      .set("X-Forwarded-For", "192.0.2.3")
      .set("Origin", "https://www.example.com")
      .set("Content-Type", "application/json")
      .send({ message: "From www" });
    expect(wwwRes.status).toBe(200);

    // Origin "null" counts as no Origin -> inbox (not spam, not 500)
    const nullOriginRes = await request(app)
      .post(`/f/${publicId}`)
      .set("X-Forwarded-For", "192.0.2.4")
      .set("Origin", "null")
      .set("Content-Type", "application/json")
      .send({ message: "From null origin" });
    expect(nullOriginRes.status).toBe(200);

    const inboxRes = await request(app)
      .get(`/api/forms/${formId}/submissions?status=inbox`)
      .set("Cookie", cookie);
    expect(inboxRes.body.counts).toEqual({ inbox: 2, spam: 2 });
    const inboxMessages = inboxRes.body.submissions.map(
      (s: { data: Array<{ value: string }> }) => s.data[0].value
    );
    expect(inboxMessages).toContain("From www");
    expect(inboxMessages).toContain("From null origin");

    const spamRes = await request(app)
      .get(`/api/forms/${formId}/submissions?status=spam`)
      .set("Cookie", cookie);
    const reasons = spamRes.body.submissions.map(
      (s: { spamReason: string }) => s.spamReason
    );
    expect(reasons).toContain("honeypot");
    expect(reasons).toContain("origin_mismatch");
  });

  it("enforces per-IP (5/min, IPv6-safe) before per-form (30/min) and returns HTML 429 for browser form posts", async () => {
    const app = createApp(TEST_APP_CONFIG);
    app.set("trust proxy", 1);
    const { publicId } = await signupAndCreateForm(app, "sub-limit");

    // IPv6 client: 5 allowed, next 5 blocked by per-IP limiter (should NOT drain form's 30/min limit)
    for (let i = 0; i < 5; i++) {
      const ok = await request(app)
        .post(`/f/${publicId}`)
        .set("X-Forwarded-For", "2001:db8::1")
        .set("Content-Type", "application/json")
        .send({ message: `v6-${i}` });
      expect(ok.status).toBe(200);
    }

    for (let i = 0; i < 5; i++) {
      const blocked = await request(app)
        .post(`/f/${publicId}`)
        .set("X-Forwarded-For", "2001:db8::1")
        .set("Content-Type", "application/x-www-form-urlencoded")
        .set("Accept", "text/html")
        .send(`message=blocked-${i}`);
      expect(blocked.status).toBe(429);
      expect(blocked.headers["content-type"]).toContain("text/html");
    }

    // 5 more distinct IPs send 5 each (= 25 more; 5 + 25 = 30 total accepted)
    const batchRequests: Promise<request.Response>[] = [];
    for (let ipIdx = 2; ipIdx <= 6; ipIdx++) {
      const ip = `198.51.100.${ipIdx}`;
      for (let i = 0; i < 5; i++) {
        batchRequests.push(
          request(app)
            .post(`/f/${publicId}`)
            .set("X-Forwarded-For", ip)
            .set("Content-Type", "application/json")
            .send({ message: `ip${ipIdx}-${i}` })
        );
      }
    }
    const batchResults = await Promise.all(batchRequests);
    for (const ok of batchResults) {
      expect(ok.status).toBe(200);
    }

    // 31st accepted request from a brand new IP hits the per-form 30/min limiter
    const formLimited = await request(app)
      .post(`/f/${publicId}`)
      .set("X-Forwarded-For", "198.51.100.99")
      .set("Content-Type", "application/json")
      .send({ message: "over form limit" });
    expect(formLimited.status).toBe(429);
    expect(formLimited.body.error.code).toBe("RATE_LIMITED");
  }, 20_000);

  it("supports inbox pagination, value-only escaped search, default fallbacks, forms summary stats, PATCH/DELETE, and cascade delete", async () => {
    const app = createApp(TEST_APP_CONFIG);
    const { userId, cookie, formId } = await signupAndCreateForm(
      app,
      "sub-inbox"
    );
    const other = await signupAndCreateForm(app, "sub-other");

    // Seed 22 inbox submissions (1 unread special regex, 21 read) and 1 spam submission directly
    const docs = [];
    const baseTime = Date.now() - 60_000;
    for (let i = 1; i <= 21; i++) {
      docs.push({
        ownerId: new Types.ObjectId(userId),
        formId: new Types.ObjectId(formId),
        data: [{ name: "specialkey", value: `Message ${i}` }],
        status: "inbox" as const,
        spamReason: null,
        read: true,
        notifyStatus: "none",
        ai: null,
        createdAt: new Date(baseTime + i * 1000),
      });
    }
    const latestInboxAt = new Date(baseTime + 30_000);
    docs.push({
      ownerId: new Types.ObjectId(userId),
      formId: new Types.ObjectId(formId),
      data: [{ name: "note", value: "Price is $100 (a+b)*?" }],
      status: "inbox" as const,
      spamReason: null,
      read: false,
      notifyStatus: "none",
      ai: null,
      createdAt: latestInboxAt,
    });
    docs.push({
      ownerId: new Types.ObjectId(userId),
      formId: new Types.ObjectId(formId),
      data: [{ name: "note", value: "Spam message newer than inbox" }],
      status: "spam" as const,
      spamReason: "honeypot",
      read: false,
      notifyStatus: "none",
      ai: null,
      createdAt: new Date(baseTime + 60_000),
    });
    await Submission.insertMany(docs);

    // Forms list excludes spam from unreadCount, totalCount, lastReceivedAt
    const formsRes = await request(app).get("/api/forms").set("Cookie", cookie);
    expect(formsRes.status).toBe(200);
    const summary = formsRes.body.forms.find(
      (f: { id: string }) => f.id === formId
    );
    expect(summary.totalCount).toBe(22);
    expect(summary.unreadCount).toBe(1);
    expect(summary.lastReceivedAt).toBe(latestInboxAt.toISOString());

    // Page 1 and page 2 pagination
    const page1 = await request(app)
      .get(`/api/forms/${formId}/submissions?status=bogus&page=-5`)
      .set("Cookie", cookie);
    expect(page1.status).toBe(200);
    expect(page1.body.page).toBe(1);
    expect(page1.body.totalPages).toBe(2);
    expect(page1.body.total).toBe(22);
    expect(page1.body.submissions).toHaveLength(20);
    expect(page1.body.counts).toEqual({ inbox: 22, spam: 1 });

    const page2 = await request(app)
      .get(`/api/forms/${formId}/submissions?page=2`)
      .set("Cookie", cookie);
    expect(page2.status).toBe(200);
    expect(page2.body.page).toBe(2);
    expect(page2.body.submissions).toHaveLength(2);

    // Escaped case-insensitive search matches values only (not field names)
    const regexSearch = await request(app)
      .get(
        `/api/forms/${formId}/submissions?search=${encodeURIComponent("$100 (a+b)*?")}`
      )
      .set("Cookie", cookie);
    expect(regexSearch.status).toBe(200);
    expect(regexSearch.body.total).toBe(1);

    const fieldNameSearch = await request(app)
      .get(`/api/forms/${formId}/submissions?search=specialkey`)
      .set("Cookie", cookie);
    expect(fieldNameSearch.status).toBe(200);
    expect(fieldNameSearch.body.total).toBe(0);

    // Long search (>100 chars) is truncated safely without error
    const longSearch = await request(app)
      .get(`/api/forms/${formId}/submissions?search=${"a".repeat(150)}`)
      .set("Cookie", cookie);
    expect(longSearch.status).toBe(200);
    expect(longSearch.body.total).toBe(0);

    const targetId = page1.body.submissions[0].id as string;

    // GET, PATCH (read/status only), DELETE /api/submissions/:id
    const viewRes = await request(app)
      .get(`/api/submissions/${targetId}`)
      .set("Cookie", cookie);
    expect(viewRes.status).toBe(200);
    expect(viewRes.body.submission.id).toBe(targetId);

    const badPatch = await request(app)
      .patch(`/api/submissions/${targetId}`)
      .set("Origin", APP_ORIGIN)
      .set("Cookie", cookie)
      .send({ data: [] });
    expect(badPatch.status).toBe(400);

    const markRead = await request(app)
      .patch(`/api/submissions/${targetId}`)
      .set("Origin", APP_ORIGIN)
      .set("Cookie", cookie)
      .send({ read: true, status: "spam" });
    expect(markRead.status).toBe(200);
    expect(markRead.body.submission.read).toBe(true);
    expect(markRead.body.submission.status).toBe("spam");

    const backToInbox = await request(app)
      .patch(`/api/submissions/${targetId}`)
      .set("Origin", APP_ORIGIN)
      .set("Cookie", cookie)
      .send({ status: "inbox" });
    expect(backToInbox.status).toBe(200);
    expect(backToInbox.body.submission.status).toBe("inbox");
    expect(backToInbox.body.submission.spamReason).toBeNull();

    // Wrong/missing Origin on PATCH/DELETE
    const noOrigin = await request(app)
      .patch(`/api/submissions/${targetId}`)
      .set("Cookie", cookie)
      .send({ read: false });
    expect(noOrigin.status).toBe(403);
    expect(noOrigin.body.error.code).toBe("INVALID_ORIGIN");

    const badOrigin = await request(app)
      .delete(`/api/submissions/${targetId}`)
      .set("Origin", "https://evil.example")
      .set("Cookie", cookie);
    expect(badOrigin.status).toBe(403);

    // No login -> 401
    expect(
      (await request(app).get(`/api/forms/${formId}/submissions`)).status
    ).toBe(401);
    expect((await request(app).get(`/api/submissions/${targetId}`)).status).toBe(
      401
    );

    // Another user -> 404, invalid ID -> 404
    expect(
      (
        await request(app)
          .get(`/api/forms/${formId}/submissions`)
          .set("Cookie", other.cookie)
      ).status
    ).toBe(404);
    expect(
      (
        await request(app)
          .get(`/api/submissions/${targetId}`)
          .set("Cookie", other.cookie)
      ).status
    ).toBe(404);
    expect(
      (
        await request(app)
          .patch(`/api/submissions/${targetId}`)
          .set("Origin", APP_ORIGIN)
          .set("Cookie", other.cookie)
          .send({ read: true })
      ).status
    ).toBe(404);
    expect(
      (
        await request(app)
          .delete(`/api/submissions/${targetId}`)
          .set("Origin", APP_ORIGIN)
          .set("Cookie", other.cookie)
      ).status
    ).toBe(404);
    expect(
      (
        await request(app)
          .get("/api/submissions/not-a-valid-id")
          .set("Cookie", cookie)
      ).status
    ).toBe(404);

    // Delete single submission
    const delSub = await request(app)
      .delete(`/api/submissions/${targetId}`)
      .set("Origin", APP_ORIGIN)
      .set("Cookie", cookie);
    expect(delSub.status).toBe(200);
    expect(
      (
        await request(app)
          .get(`/api/submissions/${targetId}`)
          .set("Cookie", cookie)
      ).status
    ).toBe(404);

    // Delete form cascades to remaining submissions
    const delForm = await request(app)
      .delete(`/api/forms/${formId}`)
      .set("Origin", APP_ORIGIN)
      .set("Cookie", cookie);
    expect(delForm.status).toBe(200);
    const remaining = await Submission.countDocuments({
      formId: new Types.ObjectId(formId),
    }).exec();
    expect(remaining).toBe(0);
  }, 15_000);
});
