import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import type { User } from "../api/auth";
import { ApiError } from "../api/client";
import {
  useChangeNotifyEmail,
  useDeleteForm,
  useForm,
  useResendNotifyEmail,
  useUpdateForm,
  type UpdateFormInput,
} from "../api/forms";
import { AppShell } from "../components/AppShell";
import { FormTabs } from "../components/FormTabs";
import { normalizeWebsiteUrl } from "../utils/formatTime";

interface FormSettingsPageProps {
  user: User;
}

export function FormSettingsPage({ user }: FormSettingsPageProps) {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const formQuery = useForm(id);
  const updateForm = useUpdateForm(id ?? "");
  const deleteForm = useDeleteForm();
  const changeNotify = useChangeNotifyEmail(id ?? "");
  const resendNotify = useResendNotifyEmail(id ?? "");

  const initializedForIdRef = useRef<string | null>(null);

  const [name, setName] = useState("");
  const [websiteInput, setWebsiteInput] = useState("");
  const [redirectInput, setRedirectInput] = useState("");
  const [active, setActive] = useState(true);
  const [turnstileInput, setTurnstileInput] = useState("");
  const [notifyEmailInput, setNotifyEmailInput] = useState("");

  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Initialize inputs only once per form ID so background refetches never overwrite typing.
  useEffect(() => {
    const form = formQuery.data;
    if (!form) {
      return;
    }
    if (initializedForIdRef.current === form.id) {
      return;
    }
    initializedForIdRef.current = form.id;
    setName(form.name);
    setWebsiteInput(form.websiteUrl ?? "");
    setRedirectInput(form.redirectUrl ?? "");
    setActive(form.active);
    setTurnstileInput("");
    setNotifyEmailInput(form.notifyEmail);
    setSaveMessage(null);
    setConfirmDelete(false);
  }, [formQuery.data]);

  const handleSaveSettings = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = formQuery.data;
    if (!form) {
      return;
    }

    setSaveMessage(null);
    updateForm.reset();

    const patch: UpdateFormInput = {};
    const trimmedName = name.trim();
    if (trimmedName !== form.name) {
      patch.name = trimmedName;
    }

    const nextWebsite = normalizeWebsiteUrl(websiteInput) ?? null;
    if (nextWebsite !== (form.websiteUrl ?? null)) {
      patch.websiteUrl = nextWebsite;
    }

    const trimmedRedirect = redirectInput.trim();
    const nextRedirect = trimmedRedirect.length > 0 ? trimmedRedirect : null;
    if (nextRedirect !== (form.redirectUrl ?? null)) {
      patch.redirectUrl = nextRedirect;
    }

    if (active !== form.active) {
      patch.active = active;
    }

    const trimmedTurnstile = turnstileInput.trim();
    if (trimmedTurnstile.length > 0) {
      patch.turnstileSecret = trimmedTurnstile;
    }

    if (Object.keys(patch).length === 0) {
      setSaveMessage("No changes to save.");
      return;
    }

    try {
      const result = await updateForm.mutateAsync(patch);
      setName(result.form.name);
      setWebsiteInput(result.form.websiteUrl ?? "");
      setRedirectInput(result.form.redirectUrl ?? "");
      setActive(result.form.active);
      setTurnstileInput("");
      setSaveMessage("Settings saved.");
    } catch {
      // Server error rendered inline below.
    }
  };

  const handleRemoveTurnstile = async () => {
    setSaveMessage(null);
    updateForm.reset();
    try {
      await updateForm.mutateAsync({ turnstileSecret: null });
      setTurnstileInput("");
      setSaveMessage("Turnstile secret removed.");
    } catch {
      // Server error rendered inline below.
    }
  };

  const handleChangeNotifyEmail = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    resendNotify.reset();
    try {
      const result = await changeNotify.mutateAsync(notifyEmailInput.trim());
      setNotifyEmailInput(result.form.notifyEmail);
    } catch {
      // Server error rendered inline below.
    }
  };

  const handleDeleteForm = async () => {
    if (!formQuery.data) {
      return;
    }
    try {
      await deleteForm.mutateAsync(formQuery.data.id);
      navigate("/forms", { replace: true });
    } catch {
      // Server error rendered inline below.
    }
  };

  if (formQuery.isPending) {
    return (
      <AppShell user={user}>
        <section className="panel empty-state" role="status">
          <p className="empty-state-text">Loading settings...</p>
        </section>
      </AppShell>
    );
  }

  if (formQuery.isError) {
    const isNotFound =
      formQuery.error instanceof ApiError && formQuery.error.status === 404;
    return (
      <AppShell user={user}>
        <section className="panel empty-state" role="alert">
          <h1 className="empty-state-title">
            {isNotFound ? "Form not found" : "Could not load form"}
          </h1>
          <p className="empty-state-text" style={{ marginBottom: 16 }}>
            {isNotFound
              ? "This form does not exist or you do not have access to it."
              : formQuery.error.message}
          </p>
          {isNotFound ? (
            <Link to="/forms" className="btn btn-primary">
              Back to forms
            </Link>
          ) : (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void formQuery.refetch()}
            >
              Retry
            </button>
          )}
        </section>
      </AppShell>
    );
  }

  const form = formQuery.data;
  const accountVerified = Boolean(user.emailVerifiedAt);

  return (
    <AppShell user={user}>
      <FormTabs formId={form.id} formName={form.name} />

      <div className="settings-stack">
        {/* Notifications card */}
        <section className="panel">
          <h2 className="section-title">Notifications</h2>
          <form className="form-stack" onSubmit={handleChangeNotifyEmail}>
            <div className="field">
              <label htmlFor="settings-notify-email">
                Send new submissions to
              </label>
              <div className="endpoint-row">
                <input
                  id="settings-notify-email"
                  name="notifyEmail"
                  type="email"
                  className="input"
                  required
                  disabled={!accountVerified || changeNotify.isPending}
                  value={notifyEmailInput}
                  onChange={(e) => setNotifyEmailInput(e.target.value)}
                />
                <button
                  type="submit"
                  className="btn btn-secondary"
                  disabled={!accountVerified || changeNotify.isPending}
                >
                  {changeNotify.isPending ? "Saving..." : "Update email"}
                </button>
              </div>
              {!accountVerified ? (
                <span className="field-hint status-warning">
                  Verify your account email first before changing the alert
                  email address.
                </span>
              ) : form.notifyVerifiedAt ? (
                <span className="field-hint status-success">
                  Email address verified
                </span>
              ) : (
                <div className="notify-unverified-row">
                  <span className="field-hint status-warning">
                    Not verified yet. Alerts are paused until this address is
                    confirmed.
                  </span>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={resendNotify.isPending}
                    onClick={() => resendNotify.mutate()}
                  >
                    {resendNotify.isPending
                      ? "Sending..."
                      : "Resend verification"}
                  </button>
                </div>
              )}
            </div>

            {changeNotify.isError ? (
              <div className="alert alert-error" role="alert">
                {changeNotify.error.message}
              </div>
            ) : null}
            {changeNotify.isSuccess ? (
              <div className="alert alert-success" role="status">
                {changeNotify.data.form.notifyVerifiedAt
                  ? "Alert email updated and verified."
                  : "Alert email updated. Check that inbox to confirm it."}
              </div>
            ) : null}
            {resendNotify.isError ? (
              <div className="alert alert-error" role="alert">
                {resendNotify.error.message}
              </div>
            ) : null}
            {resendNotify.isSuccess ? (
              <div className="alert alert-success" role="status">
                Verification email sent.
              </div>
            ) : null}
          </form>
        </section>

        {/* General, redirect, spam protection form */}
        <form className="settings-stack" onSubmit={handleSaveSettings}>
          <section className="panel">
            <h2 className="section-title">General &amp; after submitting</h2>
            <div className="form-stack">
              <div className="field">
                <label htmlFor="settings-name">Form name</label>
                <input
                  id="settings-name"
                  name="name"
                  type="text"
                  className="input"
                  maxLength={80}
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>

              <div className="field">
                <label htmlFor="settings-redirect">
                  Redirect visitors to (optional)
                </label>
                <input
                  id="settings-redirect"
                  name="redirectUrl"
                  type="url"
                  className="input"
                  placeholder="https://yoursite.com/thanks (leave empty for thank-you page)"
                  value={redirectInput}
                  onChange={(e) => setRedirectInput(e.target.value)}
                />
                <span className="field-hint">
                  Applies to browser HTML form posts only. Leave empty to show
                  our thank-you page.
                </span>
              </div>

              <label className="checkbox-row" htmlFor="settings-active">
                <input
                  id="settings-active"
                  type="checkbox"
                  checked={active}
                  onChange={(e) => setActive(e.target.checked)}
                />
                <span>Accept new submissions (form is active)</span>
              </label>
            </div>
          </section>

          <section className="panel">
            <h2 className="section-title">Spam protection</h2>
            <div className="form-stack">
              <div className="field">
                <label htmlFor="settings-website">
                  Allowed website (optional)
                </label>
                <input
                  id="settings-website"
                  name="websiteUrl"
                  type="text"
                  className="input"
                  placeholder="example.com"
                  value={websiteInput}
                  onChange={(e) => setWebsiteInput(e.target.value)}
                />
                <span className="field-hint">
                  Leave empty to allow any website. Messages sent from a
                  different website go to spam.
                </span>
              </div>

              <div className="field">
                <label htmlFor="settings-turnstile">
                  Cloudflare Turnstile secret key (optional)
                </label>
                <div className="endpoint-row">
                  <input
                    id="settings-turnstile"
                    name="turnstileSecretKey"
                    type="password"
                    className="input"
                    autoComplete="new-password"
                    spellCheck={false}
                    data-1p-ignore="true"
                    data-lpignore="true"
                    placeholder={
                      form.hasTurnstileSecret
                        ? "Saved (paste a new key to replace)"
                        : "Paste your Cloudflare secret key"
                    }
                    value={turnstileInput}
                    onChange={(e) => setTurnstileInput(e.target.value)}
                  />
                  {form.hasTurnstileSecret ? (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={updateForm.isPending}
                      onClick={() => void handleRemoveTurnstile()}
                    >
                      Remove key
                    </button>
                  ) : null}
                </div>
                <span className="field-hint">
                  Status:{" "}
                  {form.hasTurnstileSecret ? "Secret key saved." : "Not set."}{" "}
                  The saved key is never shown. Add the Turnstile widget to your
                  site first (see <Link to={`/forms/${form.id}/setup`}>Setup</Link>
                  ), or new messages will go to spam.
                </span>
              </div>
            </div>
          </section>

          {updateForm.isError ? (
            <div className="alert alert-error" role="alert">
              {updateForm.error.message}
            </div>
          ) : null}
          {saveMessage ? (
            <div className="alert alert-success" role="status">
              {saveMessage}
            </div>
          ) : null}

          <div>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={updateForm.isPending}
            >
              {updateForm.isPending ? "Saving..." : "Save changes"}
            </button>
          </div>
        </form>

        {/* Danger zone */}
        <section className="panel danger-panel">
          <h2 className="section-title">Delete form</h2>
          <p className="muted-text" style={{ marginTop: 0, marginBottom: 16 }}>
            Deleting this form permanently deletes the form and all of its
            submissions.
          </p>

          {deleteForm.isError ? (
            <div
              className="alert alert-error"
              role="alert"
              style={{ marginBottom: 12 }}
            >
              {deleteForm.error.message}
            </div>
          ) : null}

          {!confirmDelete ? (
            <button
              type="button"
              className="btn btn-danger-outline"
              onClick={() => setConfirmDelete(true)}
            >
              Delete form
            </button>
          ) : (
            <div className="confirm-inline">
              <button
                type="button"
                className="btn btn-danger"
                disabled={deleteForm.isPending}
                onClick={() => void handleDeleteForm()}
              >
                {deleteForm.isPending ? "Deleting..." : "Confirm delete"}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={deleteForm.isPending}
                onClick={() => setConfirmDelete(false)}
              >
                Cancel
              </button>
            </div>
          )}
        </section>
      </div>
    </AppShell>
  );
}
