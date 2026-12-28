import { AppShell } from "../components/AppShell";
import type { User } from "../api/auth";

interface FormsPlaceholderPageProps {
  user: User;
}

export function FormsPlaceholderPage({ user }: FormsPlaceholderPageProps) {
  return (
    <AppShell user={user}>
      <div className="page-header">
        <h1 className="page-title">Your forms</h1>
      </div>

      <section className="panel empty-state" aria-label="No forms yet">
        <h2 className="empty-state-title">No forms yet</h2>
        <p className="empty-state-text">
          You are logged in. Forms management and setup will be added in the
          next phase.
        </p>
      </section>
    </AppShell>
  );
}
