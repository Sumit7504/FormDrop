import { randomUUID } from "node:crypto";
import { Types } from "mongoose";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { connectDatabase, disconnectDatabase } from "../src/config/db";
import { Form } from "../src/models/Form";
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
  const sessionHeader = cookies.find((c) => c.startsWith(`${SESSION_COOKIE_NAME}=`));
  if (!sessionHeader) {
    throw new Error("Expected session cookie header to be set");
  }
  return sessionHeader.split(";")[0];
}

describe("Phase 3 forms", () => {
  const createdUserIds: Types.ObjectId[] = [];
  const createdEmails: string[] = [];
  const app = createApp(TEST_APP_CONFIG);

  async function signupUser(prefix: string): Promise<{
    id: string;
    email: string;
    cookie: string;
  }> {
    const email = `${prefix}-${randomUUID()}@example.com`.toLowerCase();
    createdEmails.push(email);

    const res = await request(app)
      .post("/api/auth/signup")
      .set("Origin", APP_ORIGIN)
      .send({ email, password: "valid-password-123" });

    expect(res.status).toBe(201);
    const id = res.body.user.id as string;
    createdUserIds.push(new Types.ObjectId(id));
    return { id, email, cookie: getSessionCookiePair(res) };
  }

  beforeAll(async () => {
    const safeTestUri = assertSafeTestDatabase();
    await connectDatabase(safeTestUri);
    await User.init();
    await Form.init();
  });

  afterAll(async () => {
    if (createdUserIds.length > 0) {
      await Form.deleteMany({ ownerId: { $in: createdUserIds } }).exec();
    }
    if (createdEmails.length > 0) {
      await User.deleteMany({ email: { $in: createdEmails } }).exec();
    }
    await disconnectDatabase();
  });

  it("creates, lists newest first, views without turnstileSecret, edits without changing omitted fields or publicId, and deletes a form", async () => {
    const user = await signupUser("forms-crud");

    const firstRes = await request(app)
      .post("/api/forms")
      .set("Origin", APP_ORIGIN)
      .set("Cookie", user.cookie)
      .send({
        name: "First Form",
        websiteUrl: "https://example.com",
        redirectUrl: "https://example.com/thanks",
      });

    expect(firstRes.status).toBe(201);
    const firstForm = firstRes.body.form;
    expect(firstForm).toMatchObject({
      name: "First Form",
      websiteUrl: "https://example.com",
      redirectUrl: "https://example.com/thanks",
      notifyEmail: user.email,
      notifyVerifiedAt: null,
      aiEnabled: false,
      active: true,
    });
    expect(typeof firstForm.publicId).toBe("string");
    expect(firstForm.publicId.length).toBeGreaterThan(10);
    expect(firstForm.turnstileSecret).toBeUndefined();
    expect(firstForm.ownerId).toBeUndefined();

    // Store a turnstileSecret directly in MongoDB to confirm it is never exposed
    await Form.updateOne(
      { _id: firstForm.id },
      { $set: { turnstileSecret: "super-secret-turnstile-value" } }
    ).exec();

    const secondRes = await request(app)
      .post("/api/forms")
      .set("Origin", APP_ORIGIN)
      .set("Cookie", user.cookie)
      .send({
        name: "Second Form",
        active: false,
      });

    expect(secondRes.status).toBe(201);
    const secondForm = secondRes.body.form;
    expect(secondForm.active).toBe(false);
    expect(secondForm.websiteUrl).toBeNull();
    expect(secondForm.redirectUrl).toBeNull();
    expect(secondForm.publicId).not.toBe(firstForm.publicId);

    // List returns newest first
    const listRes = await request(app)
      .get("/api/forms")
      .set("Cookie", user.cookie);
    expect(listRes.status).toBe(200);
    expect(listRes.body.forms.map((f: { id: string }) => f.id)).toEqual([
      secondForm.id,
      firstForm.id,
    ]);
    for (const f of listRes.body.forms) {
      expect(f.turnstileSecret).toBeUndefined();
    }

    // View single form never exposes turnstileSecret
    const viewRes = await request(app)
      .get(`/api/forms/${firstForm.id}`)
      .set("Cookie", user.cookie);
    expect(viewRes.status).toBe(200);
    expect(viewRes.body.form.id).toBe(firstForm.id);
    expect(viewRes.body.form.turnstileSecret).toBeUndefined();

    // Renaming an inactive form keeps active false and publicId unchanged
    const renameRes = await request(app)
      .patch(`/api/forms/${secondForm.id}`)
      .set("Origin", APP_ORIGIN)
      .set("Cookie", user.cookie)
      .send({ name: "Second Form Renamed" });
    expect(renameRes.status).toBe(200);
    expect(renameRes.body.form.name).toBe("Second Form Renamed");
    expect(renameRes.body.form.active).toBe(false);
    expect(renameRes.body.form.publicId).toBe(secondForm.publicId);

    // Clearing optional URLs with null works and leaves other fields unchanged
    const clearUrlRes = await request(app)
      .patch(`/api/forms/${firstForm.id}`)
      .set("Origin", APP_ORIGIN)
      .set("Cookie", user.cookie)
      .send({ websiteUrl: null, redirectUrl: null });
    expect(clearUrlRes.status).toBe(200);
    expect(clearUrlRes.body.form.websiteUrl).toBeNull();
    expect(clearUrlRes.body.form.redirectUrl).toBeNull();
    expect(clearUrlRes.body.form.name).toBe("First Form");
    expect(clearUrlRes.body.form.active).toBe(true);
    expect(clearUrlRes.body.form.turnstileSecret).toBeUndefined();

    // Delete form and confirm it is gone
    const delRes = await request(app)
      .delete(`/api/forms/${firstForm.id}`)
      .set("Origin", APP_ORIGIN)
      .set("Cookie", user.cookie);
    expect(delRes.status).toBe(200);
    expect(delRes.body).toEqual({ ok: true });

    const afterDel = await request(app)
      .get(`/api/forms/${firstForm.id}`)
      .set("Cookie", user.cookie);
    expect(afterDel.status).toBe(404);
    expect(afterDel.body.error.code).toBe("FORM_NOT_FOUND");
  });

  it("rejects bad input and empty PATCH with 400", async () => {
    const user = await signupUser("forms-bad");

    const missingName = await request(app)
      .post("/api/forms")
      .set("Origin", APP_ORIGIN)
      .set("Cookie", user.cookie)
      .send({});
    expect(missingName.status).toBe(400);
    expect(missingName.body.error.code).toBe("VALIDATION_ERROR");

    const blankName = await request(app)
      .post("/api/forms")
      .set("Origin", APP_ORIGIN)
      .set("Cookie", user.cookie)
      .send({ name: "   " });
    expect(blankName.status).toBe(400);

    const longName = await request(app)
      .post("/api/forms")
      .set("Origin", APP_ORIGIN)
      .set("Cookie", user.cookie)
      .send({ name: "a".repeat(81) });
    expect(longName.status).toBe(400);

    const badUrls = [
      "javascript:alert(1)",
      "ftp://example.com",
      "not-a-url",
      "https://user:pass@example.com",
      "https://user@example.com",
      `https://example.com/${"a".repeat(2040)}`,
    ];

    for (const url of badUrls) {
      const webRes = await request(app)
        .post("/api/forms")
        .set("Origin", APP_ORIGIN)
        .set("Cookie", user.cookie)
        .send({ name: "Bad URL Form", websiteUrl: url });
      expect(webRes.status).toBe(400);
      expect(webRes.body.error.code).toBe("VALIDATION_ERROR");

      const redirRes = await request(app)
        .post("/api/forms")
        .set("Origin", APP_ORIGIN)
        .set("Cookie", user.cookie)
        .send({ name: "Bad Redirect Form", redirectUrl: url });
      expect(redirRes.status).toBe(400);
      expect(redirRes.body.error.code).toBe("VALIDATION_ERROR");
    }

    const valid = await request(app)
      .post("/api/forms")
      .set("Origin", APP_ORIGIN)
      .set("Cookie", user.cookie)
      .send({ name: "Valid Form" });
    expect(valid.status).toBe(201);

    const emptyPatch = await request(app)
      .patch(`/api/forms/${valid.body.form.id}`)
      .set("Origin", APP_ORIGIN)
      .set("Cookie", user.cookie)
      .send({});
    expect(emptyPatch.status).toBe(400);
    expect(emptyPatch.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("rejects forged or disallowed fields with 400", async () => {
    const user = await signupUser("forms-forged");
    const otherUserId = new Types.ObjectId().toString();

    const forgedFields: Array<Record<string, unknown>> = [
      { ownerId: otherUserId },
      { publicId: "custom-public-id" },
      { notifyEmail: "attacker@example.com" },
      { notifyVerifiedAt: new Date().toISOString() },
      { turnstileSecret: "secret" },
      { aiEnabled: true },
      { unexpected: "value" },
    ];

    for (const extra of forgedFields) {
      const createRes = await request(app)
        .post("/api/forms")
        .set("Origin", APP_ORIGIN)
        .set("Cookie", user.cookie)
        .send({ name: "Test Form", ...extra });
      expect(createRes.status).toBe(400);
      expect(createRes.body.error.code).toBe("VALIDATION_ERROR");
    }

    const valid = await request(app)
      .post("/api/forms")
      .set("Origin", APP_ORIGIN)
      .set("Cookie", user.cookie)
      .send({ name: "Owner Form" });
    expect(valid.status).toBe(201);

    // turnstileSecret is allowed on PATCH (Phase 6) to set or clear it, never on POST.
    const patchDisallowedFields = forgedFields.filter(
      (field) => !("turnstileSecret" in field)
    );

    for (const extra of patchDisallowedFields) {
      const patchRes = await request(app)
        .patch(`/api/forms/${valid.body.form.id}`)
        .set("Origin", APP_ORIGIN)
        .set("Cookie", user.cookie)
        .send({ name: "Updated", ...extra });
      expect(patchRes.status).toBe(400);
      expect(patchRes.body.error.code).toBe("VALIDATION_ERROR");
    }
  });

  it("requires login on all form routes", async () => {
    const fakeId = new Types.ObjectId().toString();

    const listRes = await request(app).get("/api/forms");
    expect(listRes.status).toBe(401);

    const createRes = await request(app)
      .post("/api/forms")
      .set("Origin", APP_ORIGIN)
      .send({ name: "No Auth" });
    expect(createRes.status).toBe(401);

    const viewRes = await request(app).get(`/api/forms/${fakeId}`);
    expect(viewRes.status).toBe(401);

    const patchRes = await request(app)
      .patch(`/api/forms/${fakeId}`)
      .set("Origin", APP_ORIGIN)
      .send({ name: "No Auth" });
    expect(patchRes.status).toBe(401);

    const delRes = await request(app)
      .delete(`/api/forms/${fakeId}`)
      .set("Origin", APP_ORIGIN);
    expect(delRes.status).toBe(401);
  });

  it("returns 404 for another user's form and for an invalid id", async () => {
    const owner = await signupUser("forms-owner");
    const other = await signupUser("forms-other");

    const created = await request(app)
      .post("/api/forms")
      .set("Origin", APP_ORIGIN)
      .set("Cookie", owner.cookie)
      .send({ name: "Private Form" });
    expect(created.status).toBe(201);
    const formId = created.body.form.id as string;

    const otherList = await request(app)
      .get("/api/forms")
      .set("Cookie", other.cookie);
    expect(otherList.status).toBe(200);
    expect(otherList.body.forms).toEqual([]);

    const otherView = await request(app)
      .get(`/api/forms/${formId}`)
      .set("Cookie", other.cookie);
    expect(otherView.status).toBe(404);
    expect(otherView.body.error.code).toBe("FORM_NOT_FOUND");

    const otherPatch = await request(app)
      .patch(`/api/forms/${formId}`)
      .set("Origin", APP_ORIGIN)
      .set("Cookie", other.cookie)
      .send({ name: "Hijacked" });
    expect(otherPatch.status).toBe(404);
    expect(otherPatch.body.error.code).toBe("FORM_NOT_FOUND");

    const otherDelete = await request(app)
      .delete(`/api/forms/${formId}`)
      .set("Origin", APP_ORIGIN)
      .set("Cookie", other.cookie);
    expect(otherDelete.status).toBe(404);
    expect(otherDelete.body.error.code).toBe("FORM_NOT_FOUND");

    const badView = await request(app)
      .get("/api/forms/not-a-valid-id")
      .set("Cookie", owner.cookie);
    expect(badView.status).toBe(404);
    expect(badView.body).toEqual(otherView.body);

    const badPatch = await request(app)
      .patch("/api/forms/not-a-valid-id")
      .set("Origin", APP_ORIGIN)
      .set("Cookie", owner.cookie)
      .send({ name: "Bad ID" });
    expect(badPatch.status).toBe(404);
    expect(badPatch.body).toEqual(otherPatch.body);

    const badDelete = await request(app)
      .delete("/api/forms/not-a-valid-id")
      .set("Origin", APP_ORIGIN)
      .set("Cookie", owner.cookie);
    expect(badDelete.status).toBe(404);
    expect(badDelete.body).toEqual(otherDelete.body);
  });

  it("rejects missing and wrong Origin on POST, PATCH, and DELETE", async () => {
    const user = await signupUser("forms-origin");
    const fakeId = new Types.ObjectId().toString();

    const cases = [
      request(app).post("/api/forms").set("Cookie", user.cookie).send({ name: "X" }),
      request(app)
        .post("/api/forms")
        .set("Origin", "https://evil.example")
        .set("Cookie", user.cookie)
        .send({ name: "X" }),
      request(app)
        .patch(`/api/forms/${fakeId}`)
        .set("Cookie", user.cookie)
        .send({ name: "X" }),
      request(app)
        .patch(`/api/forms/${fakeId}`)
        .set("Origin", "https://evil.example")
        .set("Cookie", user.cookie)
        .send({ name: "X" }),
      request(app).delete(`/api/forms/${fakeId}`).set("Cookie", user.cookie),
      request(app)
        .delete(`/api/forms/${fakeId}`)
        .set("Origin", "https://evil.example")
        .set("Cookie", user.cookie),
    ];

    for (const reqPromise of cases) {
      const res = await reqPromise;
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe("INVALID_ORIGIN");
    }
  });
});
