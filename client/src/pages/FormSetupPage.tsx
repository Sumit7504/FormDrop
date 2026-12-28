import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import type { User } from "../api/auth";
import { ApiError } from "../api/client";
import { useForm, useFormSubmissionCounts } from "../api/forms";
import { AppShell } from "../components/AppShell";
import { CopyButton } from "../components/CopyButton";
import { FormTabs } from "../components/FormTabs";
import { PUBLIC_API_URL } from "../config";
import { buildHtmlSnippet, buildReactSnippet } from "../utils/snippets";

const TEST_POLL_INTERVAL_MS = 3000;
const TEST_POLL_MAX_MS = 5 * 60 * 1000;

interface FormSetupPageProps {
  user: User;
}

type TestWatchState = "waiting" | "inbox" | "spam" | "timed_out";

export function FormSetupPage({ user }: FormSetupPageProps) {
  const { id } = useParams<{ id: string }>();
  const { data: form, isPending, isError, error, refetch } = useForm(id);

  const [snippetTab, setSnippetTab] = useState<"html" | "react">("html");
  const baselineRef = useRef<{ inbox: number; spam: number } | null>(null);
  const [watchStartedAt, setWatchStartedAt] = useState<number>(() => Date.now());
  const [watchState, setWatchState] = useState<TestWatchState>("waiting");

  // Reset watch state when switching between forms.
  useEffect(() => {
    baselineRef.current = null;
    setWatchStartedAt(Date.now());
    setWatchState("waiting");
  }, [id]);

  // Stop polling automatically after 5 minutes.
  useEffect(() => {
    if (watchState !== "waiting") {
      return;
    }
    const elapsed = Date.now() - watchStartedAt;
    const remaining = Math.max(0, TEST_POLL_MAX_MS - elapsed);
    const timer = window.setTimeout(() => {
      setWatchState("timed_out");
    }, remaining);
    return () => window.clearTimeout(timer);
  }, [watchState, watchStartedAt]);

  const countsQuery = useFormSubmissionCounts(
    form ? form.id : undefined,
    watchState === "waiting" ? TEST_POLL_INTERVAL_MS : false
  );

  useEffect(() => {
    const counts = countsQuery.data?.counts;
    if (!counts) {
      return;
    }
    if (baselineRef.current === null) {
      baselineRef.current = { inbox: counts.inbox, spam: counts.spam };
      return;
    }
    if (watchState !== "waiting") {
      return;
    }
    if (counts.inbox > baselineRef.current.inbox) {
      setWatchState("inbox");
    } else if (counts.spam > baselineRef.current.spam) {
      setWatchState("spam");
    }
  }, [countsQuery.data, watchState]);

  const handleCheckAgain = () => {
    if (countsQuery.data?.counts) {
      baselineRef.current = {
        inbox: countsQuery.data.counts.inbox,
        spam: countsQuery.data.counts.spam,
      };
    }
    setWatchStartedAt(Date.now());
    setWatchState("waiting");
    void countsQuery.refetch();
  };

  if (isPending) {
    return (
      <AppShell user={user}>
        <section className="panel empty-state" role="status">
          <p className="empty-state-text">Loading form setup...</p>
        </section>
      </AppShell>
    );
  }

  if (isError) {
    const isNotFound = error instanceof ApiError && error.status === 404;
    return (
      <AppShell user={user}>
        <section className="panel empty-state" role="alert">
          <h1 className="empty-state-title">
            {isNotFound ? "Form not found" : "Could not load form"}
          </h1>
          <p className="empty-state-text" style={{ marginBottom: 16 }}>
            {isNotFound
              ? "This form does not exist or you do not have access to it."
              : error.message}
          </p>
          {isNotFound ? (
            <Link to="/forms" className="btn btn-primary">
              Back to forms
            </Link>
          ) : (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void refetch()}
            >
              Retry
            </button>
          )}
        </section>
      </AppShell>
    );
  }

  const endpoint = `${PUBLIC_API_URL}/f/${form.publicId}`;
  const snippet =
    snippetTab === "html"
      ? buildHtmlSnippet(endpoint, form.hasTurnstileSecret)
      : buildReactSnippet(endpoint, form.hasTurnstileSecret);

  return (
    <AppShell user={user}>
      <FormTabs formId={form.id} formName={form.name} />

      <div className="setup-stack">
        <section className="panel">
          <h2 className="section-title">1. Copy your form address</h2>
          <div className="field">
            <label htmlFor="form-endpoint">Endpoint</label>
            <div className="endpoint-row">
              <input
                id="form-endpoint"
                type="text"
                className="input"
                readOnly
                value={endpoint}
                onFocus={(e) => e.currentTarget.select()}
              />
              <CopyButton
                value={endpoint}
                label="Copy address"
                variant="primary"
              />
            </div>
          </div>
        </section>

        <section className="panel">
          <h2 className="section-title">2. Add it to your site</h2>
          <div className="snippet-toolbar">
            <div className="snippet-toggle" role="tablist" aria-label="Code sample format">
              <button
                type="button"
                role="tab"
                aria-selected={snippetTab === "html"}
                className={
                  snippetTab === "html" ? "btn btn-primary" : "btn btn-secondary"
                }
                onClick={() => setSnippetTab("html")}
              >
                HTML
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={snippetTab === "react"}
                className={
                  snippetTab === "react" ? "btn btn-primary" : "btn btn-secondary"
                }
                onClick={() => setSnippetTab("react")}
              >
                React
              </button>
            </div>
            <CopyButton value={snippet} label="Copy code" />
          </div>

          {form.hasTurnstileSecret ? (
            <p className="field-hint" style={{ marginTop: 0, marginBottom: 12 }}>
              Turnstile is enabled for this form. Replace{" "}
              <code>YOUR_TURNSTILE_SITE_KEY</code> with your Cloudflare site key.
            </p>
          ) : null}

          <pre className="code-block">
            <code>{snippet}</code>
          </pre>
        </section>

        <section className="panel">
          <h2 className="section-title">3. Send a test</h2>
          {watchState === "waiting" ? (
            <div className="test-status-row">
              <p className="muted-text" style={{ margin: 0 }}>
                Submit your form once. We check every few seconds for up to 5
                minutes.
              </p>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={countsQuery.isFetching}
                onClick={() => void countsQuery.refetch()}
              >
                {countsQuery.isFetching ? "Checking..." : "Check now"}
              </button>
            </div>
          ) : watchState === "inbox" ? (
            <div className="alert alert-success" role="status">
              Test message received in your inbox.
            </div>
          ) : watchState === "spam" ? (
            <div className="alert alert-warning" role="status">
              A test message arrived, but it went to spam. Check your website
              URL, hidden <code>_gotcha</code> field, or Turnstile setup.
            </div>
          ) : (
            <div className="test-status-row">
              <p className="muted-text" style={{ margin: 0 }}>
                Stopped checking after 5 minutes. Submit your form and click
                Check again.
              </p>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={handleCheckAgain}
              >
                Check again
              </button>
            </div>
          )}

          {countsQuery.isError ? (
            <div className="alert alert-error" role="alert" style={{ marginTop: 12 }}>
              {countsQuery.error.message}
            </div>
          ) : null}
        </section>
      </div>
    </AppShell>
  );
}
