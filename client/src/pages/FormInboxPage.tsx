import { useEffect, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import type { User } from "../api/auth";
import { ApiError } from "../api/client";
import { useForm } from "../api/forms";
import {
  downloadSubmissionsCsv,
  useDeleteSubmission,
  useSubmission,
  useSubmissionsList,
  useUpdateSubmission,
  type SubmissionStatus,
} from "../api/submissions";
import { AppShell } from "../components/AppShell";
import { FormTabs } from "../components/FormTabs";
import {
  formatFieldValue,
  formatFullDateTime,
  formatNotifyStatus,
  formatShortDate,
  formatSpamReason,
  getReplyEmail,
  getSubmissionPreview,
  getSubmissionTitle,
} from "../utils/submissionDisplay";

interface FormInboxPageProps {
  user: User;
}

export function FormInboxPage({ user }: FormInboxPageProps) {
  const { id: formId } = useParams<{ id: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedId = searchParams.get("submission")?.trim() || null;

  const formQuery = useForm(formId);

  const [statusTab, setStatusTab] = useState<SubmissionStatus>("inbox");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [page, setPage] = useState(1);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const markedReadIdsRef = useRef<Set<string>>(new Set());
  const syncedLinkIdRef = useRef<string | null>(null);

  // Reset filters when navigating between forms.
  useEffect(() => {
    setStatusTab("inbox");
    setSearchInput("");
    setDebouncedSearch("");
    setPage(1);
    setConfirmDelete(false);
    setExportError(null);
    markedReadIdsRef.current.clear();
    syncedLinkIdRef.current = null;
  }, [formId]);

  // Debounce search input and return to page 1 on change.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const next = searchInput.trim();
      setDebouncedSearch((prev) => {
        if (prev !== next) {
          setPage(1);
        }
        return next;
      });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const listQuery = useSubmissionsList(formId, statusTab, debouncedSearch, page);
  const detailQuery = useSubmission(selectedId);
  const updateSubmission = useUpdateSubmission(formId ?? "");
  const deleteSubmission = useDeleteSubmission(formId ?? "");

  const selectedSubmission =
    detailQuery.data && detailQuery.data.formId === formId
      ? detailQuery.data
      : null;

  // When opening a direct ?submission= link (e.g. from alert email), align the tab once.
  useEffect(() => {
    if (!selectedSubmission) {
      return;
    }
    if (syncedLinkIdRef.current === selectedSubmission.id) {
      return;
    }
    syncedLinkIdRef.current = selectedSubmission.id;
    if (selectedSubmission.status !== statusTab) {
      setStatusTab(selectedSubmission.status);
      setPage(1);
    }
  }, [selectedSubmission, statusTab]);

  // Mark a message read only when the user clicks it or opens its link.
  useEffect(() => {
    if (!selectedSubmission || selectedSubmission.read) {
      return;
    }
    if (markedReadIdsRef.current.has(selectedSubmission.id)) {
      return;
    }
    markedReadIdsRef.current.add(selectedSubmission.id);
    updateSubmission.mutate({ id: selectedSubmission.id, read: true });
  }, [selectedSubmission, updateSubmission]);

  const selectMessage = (submissionId: string) => {
    setConfirmDelete(false);
    updateSubmission.reset();
    deleteSubmission.reset();
    syncedLinkIdRef.current = submissionId;
    const next = new URLSearchParams(searchParams);
    next.set("submission", submissionId);
    setSearchParams(next, { replace: true });
  };

  const clearSelection = () => {
    setConfirmDelete(false);
    const next = new URLSearchParams(searchParams);
    next.delete("submission");
    setSearchParams(next, { replace: true });
  };

  const handleTabChange = (nextStatus: SubmissionStatus) => {
    if (nextStatus === statusTab) {
      return;
    }
    setStatusTab(nextStatus);
    setPage(1);
    clearSelection();
  };

  const handleToggleSpam = async () => {
    if (!selectedSubmission) {
      return;
    }
    const nextStatus: SubmissionStatus =
      selectedSubmission.status === "inbox" ? "spam" : "inbox";
    try {
      await updateSubmission.mutateAsync({
        id: selectedSubmission.id,
        status: nextStatus,
      });
      const currentCount = listQuery.data?.submissions.length ?? 0;
      if (currentCount <= 1 && page > 1) {
        setPage((p) => Math.max(1, p - 1));
      }
      clearSelection();
    } catch {
      // Inline error rendered below.
    }
  };

  const handleDelete = async () => {
    if (!selectedSubmission) {
      return;
    }
    try {
      await deleteSubmission.mutateAsync(selectedSubmission.id);
      const currentCount = listQuery.data?.submissions.length ?? 0;
      if (currentCount <= 1 && page > 1) {
        setPage((p) => Math.max(1, p - 1));
      }
      clearSelection();
    } catch {
      // Inline error rendered below.
    }
  };

  const handleExport = async () => {
    if (!formId) {
      return;
    }
    setExporting(true);
    setExportError(null);
    try {
      await downloadSubmissionsCsv(formId, statusTab);
    } catch (err) {
      setExportError(
        err instanceof Error ? err.message : "Could not export CSV."
      );
    } finally {
      setExporting(false);
    }
  };

  if (formQuery.isPending) {
    return (
      <AppShell user={user}>
        <section className="panel empty-state" role="status">
          <p className="empty-state-text">Loading submissions...</p>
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
  const counts = listQuery.data?.counts ?? { inbox: 0, spam: 0 };
  const submissions = listQuery.data?.submissions ?? [];
  const totalPages = listQuery.data?.totalPages ?? 0;
  const replyEmail = selectedSubmission
    ? getReplyEmail(selectedSubmission)
    : null;
  const hasSelection = Boolean(selectedId);

  return (
    <AppShell user={user}>
      <FormTabs
        formId={form.id}
        formName={form.name}
        headerRight={
          <button
            type="button"
            className="btn btn-secondary"
            disabled={exporting}
            onClick={() => void handleExport()}
          >
            {exporting ? "Exporting..." : "Export CSV"}
          </button>
        }
      />

      {exportError ? (
        <div
          className="alert alert-error"
          role="alert"
          style={{ marginBottom: 16 }}
        >
          {exportError}
        </div>
      ) : null}

      <div
        className={
          hasSelection ? "inbox-grid has-selection" : "inbox-grid no-selection"
        }
      >
        {/* Left column: list */}
        <section className="panel inbox-list-panel" aria-label="Messages list">
          <div className="inbox-controls">
            <div className="inbox-status-tabs" role="tablist" aria-label="Message folder">
              <button
                type="button"
                role="tab"
                aria-selected={statusTab === "inbox"}
                className={
                  statusTab === "inbox" ? "btn btn-primary" : "btn btn-secondary"
                }
                onClick={() => handleTabChange("inbox")}
              >
                Inbox {counts.inbox}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={statusTab === "spam"}
                className={
                  statusTab === "spam" ? "btn btn-primary" : "btn btn-secondary"
                }
                onClick={() => handleTabChange("spam")}
              >
                Spam {counts.spam}
              </button>
            </div>

            <div className="field">
              <label htmlFor="inbox-search">Search</label>
              <input
                id="inbox-search"
                type="search"
                className="input"
                placeholder="Search message text"
                maxLength={100}
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
              />
            </div>
          </div>

          {listQuery.isPending ? (
            <div className="inbox-state" role="status">
              <p className="muted-text">Loading messages...</p>
            </div>
          ) : listQuery.isError ? (
            <div className="inbox-state" role="alert">
              <p className="muted-text" style={{ marginBottom: 12 }}>
                {listQuery.error.message}
              </p>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => void listQuery.refetch()}
              >
                Retry
              </button>
            </div>
          ) : submissions.length === 0 ? (
            <div className="inbox-state">
              <p className="empty-state-text">
                {debouncedSearch
                  ? "No messages match your search."
                  : statusTab === "spam"
                    ? "No spam messages."
                    : "No inbox messages yet."}
              </p>
            </div>
          ) : (
            <ul className="submission-list" aria-label="Submissions">
              {submissions.map((sub) => {
                const isSelected = selectedId === sub.id;
                const title = getSubmissionTitle(sub);
                const preview = getSubmissionPreview(sub);
                return (
                  <li key={sub.id}>
                    <button
                      type="button"
                      className={
                        isSelected
                          ? "submission-row selected"
                          : "submission-row"
                      }
                      aria-current={isSelected ? "true" : undefined}
                      onClick={() => selectMessage(sub.id)}
                    >
                      <div className="submission-row-top">
                        <span
                          className={
                            sub.read
                              ? "submission-row-title"
                              : "submission-row-title unread"
                          }
                        >
                          {title}
                          {!sub.read ? " (new)" : ""}
                        </span>
                        <span className="submission-row-time">
                          {formatShortDate(sub.createdAt)}
                        </span>
                      </div>
                      <span className="submission-row-preview">{preview}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          {totalPages > 1 ? (
            <div className="pagination">
              <button
                type="button"
                className="btn btn-secondary"
                disabled={page <= 1}
                onClick={() => {
                  setPage((p) => Math.max(1, p - 1));
                  clearSelection();
                }}
              >
                Previous
              </button>
              <span className="muted-text">
                Page {page} of {totalPages}
              </span>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={page >= totalPages}
                onClick={() => {
                  setPage((p) => p + 1);
                  clearSelection();
                }}
              >
                Next
              </button>
            </div>
          ) : null}
        </section>

        {/* Right column: selected message */}
        <section className="panel inbox-detail-panel" aria-label="Message details">
          {hasSelection ? (
            <div className="mobile-back-row">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={clearSelection}
              >
                Back to messages
              </button>
            </div>
          ) : null}

          {!selectedId ? (
            <div className="empty-state">
              <h2 className="empty-state-title">Select a message</h2>
              <p className="empty-state-text">
                Choose a message from the list to read its details.
              </p>
            </div>
          ) : detailQuery.isPending ? (
            <div className="empty-state" role="status">
              <p className="empty-state-text">Loading message...</p>
            </div>
          ) : detailQuery.isError || !selectedSubmission ? (
            <div className="empty-state" role="alert">
              <h2 className="empty-state-title">Message not found</h2>
              <p className="empty-state-text" style={{ marginBottom: 16 }}>
                {detailQuery.isError
                  ? detailQuery.error.message
                  : "This message could not be loaded for this form."}
              </p>
              <div className="form-actions" style={{ justifyContent: "center" }}>
                {detailQuery.isError &&
                !(
                  detailQuery.error instanceof ApiError &&
                  detailQuery.error.status === 404
                ) ? (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => void detailQuery.refetch()}
                  >
                    Retry
                  </button>
                ) : null}
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={clearSelection}
                >
                  Clear selection
                </button>
              </div>
            </div>
          ) : (
            <div className="message-detail">
              <div className="message-header">
                <h2 className="message-title">
                  {getSubmissionTitle(selectedSubmission)}
                </h2>
                <p className="muted-text" style={{ margin: 0 }}>
                  {formatFullDateTime(selectedSubmission.createdAt)}
                </p>
              </div>

              <div className="message-actions">
                {replyEmail ? (
                  <a
                    href={`mailto:${encodeURIComponent(replyEmail)}`}
                    className="btn btn-primary"
                  >
                    Reply by email
                  </a>
                ) : null}

                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={updateSubmission.isPending}
                  onClick={() => void handleToggleSpam()}
                >
                  {selectedSubmission.status === "inbox"
                    ? "Mark as spam"
                    : "Mark as not spam"}
                </button>

                {!confirmDelete ? (
                  <button
                    type="button"
                    className="btn btn-danger-outline"
                    disabled={deleteSubmission.isPending}
                    onClick={() => setConfirmDelete(true)}
                  >
                    Delete
                  </button>
                ) : (
                  <div className="confirm-inline">
                    <button
                      type="button"
                      className="btn btn-danger"
                      disabled={deleteSubmission.isPending}
                      onClick={() => void handleDelete()}
                    >
                      {deleteSubmission.isPending
                        ? "Deleting..."
                        : "Confirm delete"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={deleteSubmission.isPending}
                      onClick={() => setConfirmDelete(false)}
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>

              {updateSubmission.isError ? (
                <div className="alert alert-error" role="alert">
                  {updateSubmission.error.message}
                </div>
              ) : null}
              {deleteSubmission.isError ? (
                <div className="alert alert-error" role="alert">
                  {deleteSubmission.error.message}
                </div>
              ) : null}

              <dl className="field-list">
                {selectedSubmission.data.map((field, index) => (
                  <div key={`${field.name}-${index}`} className="field-item">
                    <dt className="field-item-name">{field.name}</dt>
                    <dd className="field-item-value">
                      {formatFieldValue(field.value)}
                    </dd>
                  </div>
                ))}
              </dl>

              <p
                className={
                  selectedSubmission.status === "spam"
                    ? "message-footer status-warning"
                    : "message-footer status-success"
                }
              >
                {selectedSubmission.status === "spam"
                  ? formatSpamReason(selectedSubmission.spamReason)
                  : `Passed spam checks. ${formatNotifyStatus(selectedSubmission.notifyStatus, form.notifyEmail)}`}
              </p>
            </div>
          )}
        </section>
      </div>
    </AppShell>
  );
}
