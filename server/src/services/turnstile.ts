import { z } from "zod";

const TURNSTILE_VERIFY_URL =
  "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const VERIFY_TIMEOUT_MS = 5000;

const SERVER_OR_CONFIG_ERROR_CODES = new Set([
  "missing-input-secret",
  "invalid-input-secret",
  "internal-error",
]);

const siteverifyResponseSchema = z.object({
  success: z.boolean(),
  "error-codes": z.array(z.string()).optional(),
});

export type TurnstileResult = "passed" | "failed" | "unreachable";

export interface TurnstileVerifyInput {
  secret: string;
  token: string;
  remoteIp?: string;
}

export interface TurnstileVerifier {
  verify(input: TurnstileVerifyInput): Promise<TurnstileResult>;
}

export function createCloudflareTurnstileVerifier(): TurnstileVerifier {
  return {
    async verify(input: TurnstileVerifyInput): Promise<TurnstileResult> {
      try {
        const body = new URLSearchParams({
          secret: input.secret,
          response: input.token,
        });
        if (input.remoteIp) {
          body.set("remoteip", input.remoteIp);
        }

        const response = await fetch(TURNSTILE_VERIFY_URL, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body,
          signal: AbortSignal.timeout(VERIFY_TIMEOUT_MS),
        });

        if (!response.ok) {
          return "unreachable";
        }

        const rawJson: unknown = await response.json();
        const parsed = siteverifyResponseSchema.safeParse(rawJson);
        if (!parsed.success) {
          return "unreachable";
        }

        if (parsed.data.success) {
          return "passed";
        }

        const errorCodes = parsed.data["error-codes"] ?? [];
        if (errorCodes.some((code) => SERVER_OR_CONFIG_ERROR_CODES.has(code))) {
          return "unreachable";
        }

        return "failed";
      } catch {
        return "unreachable";
      }
    },
  };
}
