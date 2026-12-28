import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import type { User } from "../api/auth";
import { useCreateForm, useForms } from "../api/forms";
import { AppShell } from "../components/AppShell";
import {
  formatDisplayHost,
  formatLastReceived,
  normalizeWebsiteUrl,
} from "../utils/formatTime";

interface FormsListPageProps {
  user: User;
}

export function FormsListPage({ user }: FormsListPageProps) {
  const navigate = useNavigate();
  const { data: forms, isPending, isError, error, refetch } = useForms();
  const createForm = useCreateForm();

  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState("");
  const [websiteInput, setWebsiteInput] = useState("");

  const handleCreate = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const websiteUrl = normalizeWebsiteUrl(websiteInput);
    const payload = websiteUrl
      ? { name: name.trim(), websiteUrl }
      : { name: name.trim() };

    try {
      const result = await createForm.mutateAsync(payload);
      setName("");
      setWebsiteInput("");
      setShowCreate(false);
      navigate(`/forms/${result.form.id}/setup`);
    } catch {
      // Server error is shown inline below.
    }
  };

  return (
    <AppShell user={user}>
      <div className="page-header">
        <h1 className="page-title">Your forms</h1>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            createForm.reset();
            setShowCreate((prev) => !prev);
          }}
        >
          {showCreate ? "Cancel" : "New form"}
        </button>
      </div>

      {showCreate ? (
        <section className="panel create-form-panel" aria-label="Create a new form">
          <h2 className="section-title">New form</h2>
          <form className="form-stack" onSubmit={handleCreate}>
            {createForm.isError ? (
              <div className="alert alert-error" role="alert">
                {createForm.error.message}
              </div>
            ) : null}

            <div className="field">
              <label htmlFor="new-form-name">Form name</label>
              <input
                id="new-form-name"
                name="name"
                type="text"
                className="input"
                placeholder="Portfolio contact"
                maxLength={80}
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>

            <div className="field">
              <label htmlFor="new-form-website">Website (optional)</label>
              <input
                id="new-form-website"
                name="websiteUrl"
                type="text"
                className="input"
                placeholder="example.com"
                value={websiteInput}
                onChange={(e) => setWebsiteInput(e.target.value)}
              />
              <span className="field-hint">
                If you add a website, messages sent from other websites go to
                spam. If you omit http:// or https://, we add https://.
              </span>
            </div>

            <div className="form-actions">
              <button
                type="submit"
                className="btn btn-primary"
                disabled={createForm.isPending}
              >
                {createForm.isPending ? "Creating..." : "Create form"}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={createForm.isPending}
                onClick={() => {
                  createForm.reset();
                  setShowCreate(false);
                }}
              >
                Cancel
              </button>
            </div>
          </form>
        </section>
      ) : null}

      {isPending ? (
        <section className="panel empty-state" role="status">
          <p className="empty-state-text">Loading your forms...</p>
        </section>
      ) : isError ? (
        <section className="panel empty-state" role="alert">
          <h2 className="empty-state-title">Could not load forms</h2>
          <p className="empty-state-text" style={{ marginBottom: 16 }}>
            {error.message}
          </p>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void refetch()}
          >
            Retry
          </button>
        </section>
      ) : !forms || forms.length === 0 ? (
        <section className="panel empty-state" aria-label="No forms yet">
          <h2 className="empty-state-title">No forms yet</h2>
          <p className="empty-state-text" style={{ marginBottom: 16 }}>
            Create your first form to get an endpoint address and copy-paste
            code for your site.
          </p>
          {!showCreate ? (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setShowCreate(true)}
            >
              New form
            </button>
          ) : null}
        </section>
      ) : (
        <ul className="forms-list" aria-label="Forms">
          {forms.map((form) => {
            const host = formatDisplayHost(form.websiteUrl);
            const needsVerify = !form.notifyVerifiedAt;
            const hasSubmissions = form.totalCount > 0;
            const hasRecentToday =
              form.lastReceivedAt !== null &&
              formatLastReceived(form.lastReceivedAt).includes(":");

            return (
              <li key={form.id}>
                <Link to={`/forms/${form.id}/setup`} className="form-card">
                  <div className="form-card-main">
                    <span className="form-card-name">{form.name}</span>
                    <span className="form-card-meta">
                      {host ?? "Any website allowed"}
                    </span>
                  </div>

                  <div className="form-card-counts">
                    {hasSubmissions ? (
                      <>
                        <span className="form-card-unread">
                          {form.unreadCount} unread
                        </span>
                        <span className="form-card-meta">
                          {form.totalCount} total
                        </span>
                      </>
                    ) : (
                      <span className="form-card-unread">
                        No submissions yet
                      </span>
                    )}
                  </div>

                  <div className="form-card-status">
                    {needsVerify ? (
                      <span className="status-warning">Verify email</span>
                    ) : form.lastReceivedAt ? (
                      <span
                        className={
                          hasRecentToday ? "status-success" : "form-card-meta"
                        }
                      >
                        {formatLastReceived(form.lastReceivedAt)}
                      </span>
                    ) : (
                      <span className="form-card-meta">Ready</span>
                    )}
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </AppShell>
  );
}
