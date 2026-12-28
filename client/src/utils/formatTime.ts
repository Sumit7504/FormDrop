export function formatDisplayHost(websiteUrl: string | null): string | null {
  if (!websiteUrl) {
    return null;
  }
  try {
    const parsed = new URL(websiteUrl);
    return parsed.host;
  } catch {
    return websiteUrl;
  }
}

export function formatLastReceived(isoDate: string): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  const now = new Date();
  const isToday =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  if (isToday) {
    const hours = String(date.getHours()).padStart(2, "0");
    const minutes = String(date.getMinutes()).padStart(2, "0");
    return `Last received ${hours}:${minutes}`;
  }

  const day = date.getDate();
  const month = date.toLocaleString("en-GB", { month: "short" });
  return `Last received ${day} ${month}`;
}

export function normalizeWebsiteUrl(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (!trimmed) {
    return undefined;
  }
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  return `https://${trimmed}`;
}
