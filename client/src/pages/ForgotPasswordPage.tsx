import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useForgotPassword } from "../api/auth";
import { AuthLayout } from "../components/AuthLayout";

export function ForgotPasswordPage() {
  const forgot = useForgotPassword();
  const [email, setEmail] = useState("");

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    try {
      await forgot.mutateAsync(email);
    } catch {
      // Server error message is shown inline below.
    }
  };

  return (
    <AuthLayout
      title="Forgot password"
      subtitle="Enter your email address and we will send a password reset link."
      footer={<Link to="/login">Back to log in</Link>}
    >
      {forgot.isSuccess ? (
        <div className="alert alert-success" role="status">
          {forgot.data.message}
        </div>
      ) : (
        <form className="form-stack" onSubmit={handleSubmit}>
          {forgot.isError ? (
            <div className="alert alert-error" role="alert">
              {forgot.error.message}
            </div>
          ) : null}

          <div className="field">
            <label htmlFor="forgot-email">Email</label>
            <input
              id="forgot-email"
              name="email"
              type="email"
              className="input"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>

          <button
            type="submit"
            className="btn btn-primary btn-full"
            disabled={forgot.isPending}
          >
            {forgot.isPending ? "Sending link..." : "Send reset link"}
          </button>
        </form>
      )}
    </AuthLayout>
  );
}
