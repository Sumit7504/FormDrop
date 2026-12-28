const DISALLOWED_RETURN_PATHS = new Set([
  "/login",
  "/signup",
  "/forgot-password",
]);

export function getSafeReturnPath(value: unknown): string {
  if (typeof value !== "string") {
    return "/forms";
  }
  const trimmed = value.trim();
  if (
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.includes("\\")
  ) {
    return "/forms";
  }

  try {
    const parsed = new URL(trimmed, "http://app.local");
    if (parsed.origin !== "http://app.local") {
      return "/forms";
    }
    if (DISALLOWED_RETURN_PATHS.has(parsed.pathname)) {
      return "/forms";
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return "/forms";
  }
}
