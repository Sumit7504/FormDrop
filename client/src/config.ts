const rawUrl = import.meta.env.VITE_PUBLIC_API_URL?.trim() ?? "";

function resolvePublicApiUrl(): string {
  if (rawUrl.length > 0) {
    return rawUrl.replace(/\/+$/, "");
  }
  if (import.meta.env.DEV) {
    return "http://localhost:4000";
  }
  throw new Error(
    "VITE_PUBLIC_API_URL is required in production builds."
  );
}

export const PUBLIC_API_URL = resolvePublicApiUrl();
