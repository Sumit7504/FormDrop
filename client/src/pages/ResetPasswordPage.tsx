import { useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useResetPassword } from "../api/auth";
import { AuthLayout } from "../components/AuthLayout";

export function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token")?.trim() ?? "";
  const reset = useResetPassword();

  const [password, setPassword] = useState("");

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!token) {
      return;
    }
    try {
      await reset.mutateAsync({ token, password });
    } catch {
      // Server error message is shown inline below.
    }
  };

  return (
    <AuthLayout
      title="Reset password"
      subtitle="Choose a new password for your account."
      footer={<Link to="/login">Go to log in</Link>}
    >
      {!token ? (
        <div className="alert alert-error" role="alert">
          This password reset link is missing a token. Request a new link from
          the forgot password page.
        </div>
      ) : reset.isSuccess ? (
        <div className="form-stack">
          <div className="alert alert-success" role="status">
            Your password has been updated. All previous sessions have been
            signed out.
          </div>
          <Link to="/login" className="btn btn-primary btn-full">
            Log in with new password
          </Link>
        </div>
      ) : (
        <form className="form-stack" onSubmit={handleSubmit}>
          {reset.isError ? (
            <div className="alert alert-error" role="alert">
              {reset.error.message}
            </div>
          ) : null}

          <div className="field">
            <label htmlFor="reset-password">New password</label>
            <input
              id="reset-password"
              name="password"
              type="password"
              className="input"
              autoComplete="new-password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <span className="field-hint">
              At least 8 characters, at most 72 bytes.
            </span>
          </div>

          <button
            type="submit"
            className="btn btn-primary btn-full"
            disabled={reset.isPending}
          >
            {reset.isPending ? "Resetting password..." : "Reset password"}
          </button>
        </form>
      )}
    </AuthLayout>
  );
}
