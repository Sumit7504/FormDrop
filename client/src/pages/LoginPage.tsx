import { useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useLogin } from "../api/auth";
import { AuthLayout } from "../components/AuthLayout";
import { getSafeReturnPath } from "../utils/safeRedirect";

export function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const login = useLogin();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const returnPath = getSafeReturnPath(
    (location.state as { from?: unknown } | null)?.from
  );

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    try {
      await login.mutateAsync({ email, password });
      navigate(returnPath, { replace: true });
    } catch {
      // Server error message is shown inline below.
    }
  };

  return (
    <AuthLayout
      title="Log in"
      subtitle="Access your Formdrop forms and submissions."
      footer={
        <>
          <Link to="/forgot-password">Forgot password?</Link>
          <span>
            No account? <Link to="/signup">Sign up</Link>
          </span>
        </>
      }
    >
      <form className="form-stack" onSubmit={handleSubmit}>
        {login.isError ? (
          <div className="alert alert-error" role="alert">
            {login.error.message}
          </div>
        ) : null}

        <div className="field">
          <label htmlFor="login-email">Email</label>
          <input
            id="login-email"
            name="email"
            type="email"
            className="input"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>

        <div className="field">
          <label htmlFor="login-password">Password</label>
          <input
            id="login-password"
            name="password"
            type="password"
            className="input"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>

        <button
          type="submit"
          className="btn btn-primary btn-full"
          disabled={login.isPending}
        >
          {login.isPending ? "Logging in..." : "Log in"}
        </button>
      </form>
    </AuthLayout>
  );
}
