import type { CookieOptions } from "express";
import jwt from "jsonwebtoken";

export const SESSION_COOKIE_NAME = "formdrop_session";
export const SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export interface SessionPayload {
  sub: string;
  tokenVersion: number;
}

export function getSessionCookieOptions(isProduction: boolean): CookieOptions {
  return {
    httpOnly: true,
    sameSite: "lax",
    secure: isProduction,
    maxAge: SESSION_MAX_AGE_MS,
    path: "/",
  };
}

export function getClearSessionCookieOptions(isProduction: boolean): CookieOptions {
  return {
    httpOnly: true,
    sameSite: "lax",
    secure: isProduction,
    path: "/",
  };
}

export function signSessionToken(
  payload: SessionPayload,
  secret: string
): string {
  return jwt.sign(
    { sub: payload.sub, tokenVersion: payload.tokenVersion },
    secret,
    {
      algorithm: "HS256",
      expiresIn: "7d",
    }
  );
}

export function verifySessionToken(
  token: string,
  secret: string
): SessionPayload | null {
  try {
    const decoded = jwt.verify(token, secret, { algorithms: ["HS256"] });
    if (typeof decoded !== "object" || decoded === null) {
      return null;
    }
    const sub = decoded.sub;
    const tokenVersion = (decoded as { tokenVersion?: unknown }).tokenVersion;

    if (typeof sub !== "string" || sub.length === 0) {
      return null;
    }
    if (typeof tokenVersion !== "number" || !Number.isInteger(tokenVersion) || tokenVersion < 0) {
      return null;
    }

    return { sub, tokenVersion };
  } catch {
    return null;
  }
}
