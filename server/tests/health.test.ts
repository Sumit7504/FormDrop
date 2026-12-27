import path from "node:path";
import dotenv from "dotenv";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { connectDatabase, disconnectDatabase } from "../src/config/db";
import { getDatabaseIdentity } from "../src/config/env";

dotenv.config({ path: path.resolve(__dirname, "../.env") });

function assertSafeTestDatabase(): string {
  const testUri = process.env.MONGODB_URI_TEST?.trim();
  const primaryUri = process.env.MONGODB_URI?.trim();

  if (!testUri) {
    throw new Error(
      "Tests refused to run: MONGODB_URI_TEST is missing. Set it in server/.env or your environment before running tests."
    );
  }

  if (primaryUri) {
    const testDb = getDatabaseIdentity(testUri);
    const primaryDb = getDatabaseIdentity(primaryUri);
    if (testDb === primaryDb) {
      throw new Error(
        "Tests refused to run: MONGODB_URI_TEST must point to a different database than MONGODB_URI."
      );
    }
  }

  return testUri;
}

describe("Phase 1 server skeleton", () => {
  const app = createApp();
  let safeTestUri = "";

  beforeAll(async () => {
    safeTestUri = assertSafeTestDatabase();
    await connectDatabase(safeTestUri);
  });

  afterAll(async () => {
    await disconnectDatabase();
  });

  it("GET /api/health returns 200 when database is connected", async () => {
    const res = await request(app).get("/api/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      status: "ok",
      database: "connected",
    });
  });

  it("GET /api/health returns 503 when database is disconnected", async () => {
    await disconnectDatabase();
    const res = await request(app).get("/api/health");
    expect(res.status).toBe(503);
    expect(res.body).toEqual({
      status: "error",
      database: "disconnected",
    });
    await connectDatabase(safeTestUri);
  });

  it("unknown route returns 404 in the standard error format", async () => {
    const res = await request(app).get("/api/does-not-exist");
    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      error: {
        code: "NOT_FOUND",
        message: "Route not found",
      },
    });
  });

  it("invalid JSON returns 400 in the standard error format", async () => {
    const res = await request(app)
      .post("/api/health")
      .set("Content-Type", "application/json")
      .send("{invalid-json");
    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      error: {
        code: "INVALID_JSON",
        message: "Request body contains invalid JSON",
      },
    });
  });
});
