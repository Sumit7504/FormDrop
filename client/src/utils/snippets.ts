export function buildHtmlSnippet(
  endpoint: string,
  hasTurnstile: boolean
): string {
  const turnstileLines = hasTurnstile
    ? [
        '  <div class="cf-turnstile" data-sitekey="YOUR_TURNSTILE_SITE_KEY"></div>',
      ]
    : [];

  const scriptPrefix = hasTurnstile
    ? [
        "<!-- Load Cloudflare Turnstile once on your page -->",
        '<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>',
        "",
      ]
    : [];

  return [
    ...scriptPrefix,
    `<form action="${endpoint}" method="POST">`,
    '  <input name="name" required />',
    '  <input name="email" type="email" required />',
    '  <textarea name="message" required></textarea>',
    "  <!-- spam trap: keep hidden -->",
    '  <input name="_gotcha" style="display:none" tabindex="-1" autocomplete="off" />',
    ...turnstileLines,
    '  <button type="submit">Send</button>',
    "</form>",
  ].join("\n");
}

export function buildReactSnippet(
  endpoint: string,
  hasTurnstile: boolean
): string {
  if (!hasTurnstile) {
    return `import { useState, type FormEvent } from "react";

export function ContactForm() {
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    setSending(true);
    setSent(false);
    setError("");

    try {
      const params = new URLSearchParams();
      for (const [key, value] of new FormData(form).entries()) {
        if (typeof value === "string") {
          params.append(key, value);
        }
      }

      const res = await fetch("${endpoint}", {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: params,
      });

      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setError(body?.error?.message ?? "Could not send message. Please try again.");
        return;
      }

      form.reset();
      setSent(true);
    } catch {
      setError("Network error. Please check your connection and try again.");
    } finally {
      setSending(false);
    }
  }

  return (
    <form onSubmit={handleSubmit}>
      <label htmlFor="name">Name</label>
      <input id="name" name="name" required />

      <label htmlFor="email">Email</label>
      <input id="email" name="email" type="email" required />

      <label htmlFor="message">Message</label>
      <textarea id="message" name="message" required />

      {/* spam trap: keep hidden */}
      <input name="_gotcha" style={{ display: "none" }} tabIndex={-1} autoComplete="off" />

      {error && <p role="alert">{error}</p>}
      {sent && <p role="status">Message sent. Thank you!</p>}

      <button type="submit" disabled={sending}>
        {sending ? "Sending..." : "Send"}
      </button>
    </form>
  );
}`;
  }

  return `import { useEffect, useRef, useState, type FormEvent } from "react";

const TURNSTILE_SITE_KEY = "YOUR_TURNSTILE_SITE_KEY";

declare global {
  interface Window {
    turnstile?: {
      render: (container: HTMLElement, options: { sitekey: string }) => string;
      reset: (widgetId?: string) => void;
      remove: (widgetId?: string) => void;
    };
  }
}

export function ContactForm() {
  const widgetRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const renderWidget = () => {
      if (!widgetRef.current || !window.turnstile || widgetIdRef.current) return;
      widgetIdRef.current = window.turnstile.render(widgetRef.current, {
        sitekey: TURNSTILE_SITE_KEY,
      });
    };

    if (window.turnstile) {
      renderWidget();
    } else {
      const existing = document.querySelector<HTMLScriptElement>(
        'script[data-formdrop-turnstile="true"]'
      );
      if (existing) {
        existing.addEventListener("load", renderWidget);
      } else {
        const script = document.createElement("script");
        script.src =
          "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
        script.async = true;
        script.defer = true;
        script.dataset.formdropTurnstile = "true";
        script.addEventListener("load", renderWidget);
        document.head.appendChild(script);
      }
    }

    return () => {
      if (widgetIdRef.current && window.turnstile) {
        window.turnstile.remove(widgetIdRef.current);
        widgetIdRef.current = null;
      }
    };
  }, []);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    setSending(true);
    setSent(false);
    setError("");

    try {
      const params = new URLSearchParams();
      for (const [key, value] of new FormData(form).entries()) {
        if (typeof value === "string") {
          params.append(key, value);
        }
      }

      const res = await fetch("${endpoint}", {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: params,
      });

      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setError(body?.error?.message ?? "Could not send message. Please try again.");
        return;
      }

      form.reset();
      setSent(true);
    } catch {
      setError("Network error. Please check your connection and try again.");
    } finally {
      if (widgetIdRef.current && window.turnstile) {
        window.turnstile.reset(widgetIdRef.current);
      }
      setSending(false);
    }
  }

  return (
    <form onSubmit={handleSubmit}>
      <label htmlFor="name">Name</label>
      <input id="name" name="name" required />

      <label htmlFor="email">Email</label>
      <input id="email" name="email" type="email" required />

      <label htmlFor="message">Message</label>
      <textarea id="message" name="message" required />

      {/* spam trap: keep hidden */}
      <input name="_gotcha" style={{ display: "none" }} tabIndex={-1} autoComplete="off" />

      <div ref={widgetRef} />

      {error && <p role="alert">{error}</p>}
      {sent && <p role="status">Message sent. Thank you!</p>}

      <button type="submit" disabled={sending}>
        {sending ? "Sending..." : "Send"}
      </button>
    </form>
  );
}`;
}
