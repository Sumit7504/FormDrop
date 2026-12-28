import { Schema, model } from "mongoose";

export const ONE_HOUR_MS = 60 * 60 * 1000;
export const ONE_DAY_MS = 24 * ONE_HOUR_MS;
export const MAX_ALERTS_PER_HOUR_PER_FORM = 20;
export const MAX_AUTH_EMAILS_PER_HOUR_PER_ADDRESS = 3;
export const MAX_INBOX_PER_DAY_PER_FORM = 500;
export const MAX_SPAM_PER_DAY_PER_FORM = 200;

export interface EmailQuotaFields {
  key: string;
  count: number;
  expiresAt: Date;
}

const emailQuotaSchema = new Schema<EmailQuotaFields>({
  key: {
    type: String,
    required: true,
    unique: true,
  },
  count: {
    type: Number,
    required: true,
    default: 0,
  },
  expiresAt: {
    type: Date,
    required: true,
  },
});

emailQuotaSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const EmailQuota = model<EmailQuotaFields>("EmailQuota", emailQuotaSchema);

function isDuplicateKeyError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: unknown }).code === 11000
  );
}

/**
 * Atomically reserves one send slot inside a fixed time window.
 * Safe under concurrent calls: returns false once `limit` is reached.
 */
export async function consumeEmailQuota(
  scope: string,
  limit: number,
  windowMs: number
): Promise<boolean> {
  const bucket = Math.floor(Date.now() / windowMs);
  const key = `${scope}:${bucket}`;
  const expiresAt = new Date((bucket + 2) * windowMs);

  try {
    await EmailQuota.updateOne(
      { key },
      { $setOnInsert: { count: 0, expiresAt } },
      { upsert: true }
    ).exec();
  } catch (err) {
    if (!isDuplicateKeyError(err)) {
      throw err;
    }
  }

  const updated = await EmailQuota.findOneAndUpdate(
    { key, count: { $lt: limit } },
    { $inc: { count: 1 } },
    { returnDocument: "after" }
  ).exec();

  return updated !== null;
}
