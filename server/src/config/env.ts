import path from "node:path";
import dotenv from "dotenv";
import { z } from "zod";

dotenv.config({ path: path.resolve(__dirname, "../../.env") });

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
    APP_URL: z.string().trim().url("APP_URL must be a valid URL"),
    JWT_SECRET: z
      .string()
      .trim()
      .min(32, "JWT_SECRET must be at least 32 characters"),
  })
  .superRefine((data, ctx) => {
    if (data.NODE_ENV === "test") {
      if (!data.MONGODB_URI_TEST) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["MONGODB_URI_TEST"],
          message: "MONGODB_URI_TEST is required when NODE_ENV is test",
        });
      }
    } else if (!data.MONGODB_URI) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["MONGODB_URI"],
        message: "MONGODB_URI is required when NODE_ENV is not test",
      });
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
