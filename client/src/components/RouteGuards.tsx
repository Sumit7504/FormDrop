import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { useCurrentUser, type User } from "../api/auth";

interface RequireAuthProps {
  children: (user: User) => ReactNode;
}

export function RequireAuth({ children }: RequireAuthProps) {
  const location = useLocation();
  const { data: user, isPending, isError, error, refetch } = useCurrentUser();

  if (isPending) {
    return (
      <div className="status-page">
        <div className="panel status-card" role="status">
          <p style={{ marginBottom: 0 }}>Loading your account...</p>
        </div>
      </div>
    );
  }

  if (isError) {
    return (
      <div className="status-page">
        <div className="panel status-card" role="alert">
          <h1 className="auth-title">Could not load your account</h1>
          <p>{error.message}</p>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void refetch()}
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (!user) {
    const returnTo = `${location.pathname}${location.search}${location.hash}`;
    return <Navigate to="/login" state={{ from: returnTo }} replace />;
  }

  return <>{children(user)}</>;
}

interface RedirectIfAuthedProps {
  children: ReactNode;
}

export function RedirectIfAuthed({ children }: RedirectIfAuthedProps) {
  const { data: user, isPending, isError, error, refetch } = useCurrentUser();

  if (isPending) {
    return (
      <div className="status-page">
        <div className="panel status-card" role="status">
          <p style={{ marginBottom: 0 }}>Loading...</p>
        </div>
      </div>
    );
  }

  if (isError) {
    return (
      <div className="status-page">
        <div className="panel status-card" role="alert">
          <h1 className="auth-title">Could not connect</h1>
          <p>{error.message}</p>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void refetch()}
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (user) {
    return <Navigate to="/forms" replace />;
  }

  return <>{children}</>;
}
