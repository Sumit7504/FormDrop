import { Link, useParams } from "react-router-dom";
import type { User } from "../api/auth";
import { ApiError } from "../api/client";
import { useForm } from "../api/forms";
import { AppShell } from "../components/AppShell";
import { FormTabs } from "../components/FormTabs";

interface FormPlaceholderTabPageProps {
  user: User;
  section: "Submissions" | "Settings";
}

export function FormPlaceholderTabPage({
  user,
  section,
}: FormPlaceholderTabPageProps) {
  const { id } = useParams<{ id: string }>();
  const { data: form, isPending, isError, error, refetch } = useForm(id);

  if (isPending) {
    return (
      <AppShell user={user}>
        <section className="panel empty-state" role="status">
          <p className="empty-state-text">Loading form...</p>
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

  return (
    <AppShell user={user}>
      <FormTabs formId={form.id} formName={form.name} />
      <section className="panel empty-state">
        <h2 className="empty-state-title">{section} coming next</h2>
        <p className="empty-state-text" style={{ marginBottom: 16 }}>
          This tab will be built in the next phase.
        </p>
        <Link to={`/forms/${form.id}/setup`} className="btn btn-secondary">
          Open Setup
        </Link>
      </section>
    </AppShell>
  );
}
