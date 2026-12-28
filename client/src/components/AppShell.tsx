import type { ReactNode } from "react";
import { NavLink, useNavigate } from "react-router-dom";
import { useLogout, useResendVerification, type User } from "../api/auth";

interface AppShellProps {
  user: User;
  children: ReactNode;
}

export function AppShell({ user, children }: AppShellProps) {
  const navigate = useNavigate();
  const logout = useLogout();
  const resend = useResendVerification();

  const handleLogout = async () => {
    try {
      await logout.mutateAsync();
      navigate("/login", { replace: true });
    } catch {
      // Inline error is rendered below from logout.error.
    }
  };

  return (
    <div>
      <header className="topbar">
        <div className="topbar-inner">
          <div className="topbar-left">
            <NavLink to="/forms" className="brand">
              Formdrop
            </NavLink>
            <nav aria-label="Primary">
              <NavLink
                to="/forms"
                className={({ isActive }) =>
                  isActive ? "nav-link active" : "nav-link"
                }
              >
                Forms
              </NavLink>
            </nav>
          </div>
          <div className="topbar-right">
            <span className="user-email" title={user.email}>
              {user.email}
            </span>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={logout.isPending}
              onClick={handleLogout}
            >
              {logout.isPending ? "Logging out..." : "Log out"}
            </button>
          </div>
        </div>
      </header>

      <main className="page-container">
        {logout.isError ? (
          <div className="alert alert-error" role="alert" style={{ marginBottom: 20 }}>
            {logout.error.message}
          </div>
        ) : null}

        {!user.emailVerifiedAt ? (
          <section className="verify-banner" aria-label="Email verification notice">
            <p className="verify-banner-text">
              Verify your email address ({user.email}) to enable email alerts and
              notification settings.
            </p>
            <div className="verify-banner-actions">
              <button
                type="button"
                className="btn btn-secondary"
                disabled={resend.isPending}
                onClick={() => resend.mutate()}
              >
                {resend.isPending ? "Sending..." : "Resend verification email"}
              </button>
            </div>
            {resend.isSuccess ? (
              <div className="alert alert-success" role="status" style={{ width: "100%" }}>
                Verification email sent. Check your inbox.
              </div>
            ) : null}
            {resend.isError ? (
              <div className="alert alert-error" role="alert" style={{ width: "100%" }}>
                {resend.error.message}
              </div>
            ) : null}
          </section>
        ) : null}

        {children}
      </main>
    </div>
  );
}
