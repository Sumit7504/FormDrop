import path from "node:path";
import dotenv from "dotenv";
import { z } from "zod";

dotenv.config({ path: path.resolve(__dirname, "../../.env") });

const ENCRYPTION_KEY_REGEX = /^[0-9a-fA-F]{64}$/;

const envSchema = z
  .object({
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    MONGODB_URI: z.string().trim().min(1, "MONGODB_URI cannot be empty").optional(),
    MONGODB_URI_TEST: z
      .string()
      .trim()
      .min(1, "MONGODB_URI_TEST cannot be empty")
      .optional(),
    APP_URL: z.string().trim().pipe(z.url("APP_URL must be a valid URL")),
    JWT_SECRET: z
      .string()
      .trim()
      .min(32, "JWT_SECRET must be at least 32 characters"),
    RESEND_API_KEY: z
      .string()
      .trim()
      .min(1, "RESEND_API_KEY cannot be empty")
      .optional(),
    EMAIL_FROM: z
      .string()
      .trim()
      .min(1, "EMAIL_FROM cannot be empty")
      .optional(),
    ENCRYPTION_KEY: z
      .string()
      .trim()
      .regex(ENCRYPTION_KEY_REGEX, "ENCRYPTION_KEY must be a 64-character hex string")
      .optional(),
    TRUST_PROXY: z.coerce.number().int().min(0).max(10).default(0),
    DEBUG_IP: z
      .enum(["true", "false"])
      .default("false")
      .transform((value) => value === "true"),
  })
  .superRefine((data, ctx) => {
    if (data.NODE_ENV === "test") {
      if (!data.MONGODB_URI_TEST) {
        ctx.addIssue({
          code: "custom",
          path: ["MONGODB_URI_TEST"],
          message: "MONGODB_URI_TEST is required when NODE_ENV is test",
        });
      }
    } else {
      if (!data.MONGODB_URI) {
        ctx.addIssue({
          code: "custom",
          path: ["MONGODB_URI"],
          message: "MONGODB_URI is required when NODE_ENV is not test",
        });
      }
      if (!data.RESEND_API_KEY) {
        ctx.addIssue({
          code: "custom",
          path: ["RESEND_API_KEY"],
          message: "RESEND_API_KEY is required when NODE_ENV is not test",
        });
      }
      if (!data.EMAIL_FROM) {
        ctx.addIssue({
          code: "custom",
          path: ["EMAIL_FROM"],
          message: "EMAIL_FROM is required when NODE_ENV is not test",
        });
      }
      if (!data.ENCRYPTION_KEY) {
        ctx.addIssue({
          code: "custom",
          path: ["ENCRYPTION_KEY"],
          message: "ENCRYPTION_KEY is required when NODE_ENV is not test",
        });
      }
    }
  });

export type Env = z.infer<typeof envSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${details}`);
  }
  return result.data;
}

export function getDatabaseIdentity(uri: string): string {
  const parsed = new URL(uri);
  const host = parsed.hostname.toLowerCase();
  const dbName = parsed.pathname.replace(/^\/+/, "").toLowerCase();
  return `${host}/${dbName}`;
}
