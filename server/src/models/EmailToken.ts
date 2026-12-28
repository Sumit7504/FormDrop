import { createHash, randomBytes } from "node:crypto";
import { Schema, model, type Document, type Types } from "mongoose";

export type EmailTokenType =
  | "email_verify"
  | "password_reset"
  | "notify_verify";

export const VERIFY_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
export const RESET_TOKEN_TTL_MS = 60 * 60 * 1000;

export interface EmailTokenFields {
  userId: Types.ObjectId;
  formId: Types.ObjectId | null;
  email: string;
  type: EmailTokenType;
  tokenHash: string;
  expiresAt: Date;
  usedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface EmailTokenDocument
  extends Document<Types.ObjectId>,
    EmailTokenFields {}

const emailTokenSchema = new Schema<EmailTokenFields>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    formId: {
      type: Schema.Types.ObjectId,
      ref: "Form",
      default: null,
    },
    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
    },
    type: {
      type: String,
      enum: ["email_verify", "password_reset", "notify_verify"],
      required: true,
    },
    tokenHash: {
      type: String,
      required: true,
      unique: true,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
    usedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

emailTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
emailTokenSchema.index({ userId: 1, formId: 1, type: 1 });

export const EmailToken = model<EmailTokenFields>(
  "EmailToken",
  emailTokenSchema
);

export function hashEmailToken(rawToken: string): string {
  return createHash("sha256").update(rawToken, "utf8").digest("hex");
}

export interface IssueEmailTokenInput {
  userId: Types.ObjectId;
  formId?: Types.ObjectId | null;
  email: string;
  type: EmailTokenType;
  ttlMs: number;
}

export async function issueEmailToken(
  input: IssueEmailTokenInput
): Promise<string> {
  const formId = input.formId ?? null;
  await EmailToken.deleteMany({
    userId: input.userId,
    formId,
    type: input.type,
    usedAt: null,
  }).exec();

  const rawToken = randomBytes(32).toString("base64url");
  const tokenHash = hashEmailToken(rawToken);
  const expiresAt = new Date(Date.now() + input.ttlMs);

  await EmailToken.create({
    userId: input.userId,
    formId,
    email: input.email.trim().toLowerCase(),
    type: input.type,
    tokenHash,
    expiresAt,
    usedAt: null,
  });

  return rawToken;
}

export async function consumeEmailToken(
  rawToken: string,
  type: EmailTokenType
): Promise<EmailTokenDocument | null> {
  const tokenHash = hashEmailToken(rawToken);
  return EmailToken.findOneAndUpdate(
    {
      tokenHash,
      type,
      usedAt: null,
      expiresAt: { $gt: new Date() },
    },
    {
      $set: { usedAt: new Date() },
    },
    { returnDocument: "after" }
  ).exec();
}
