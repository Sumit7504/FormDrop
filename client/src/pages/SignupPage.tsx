import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useSignup } from "../api/auth";
import { AuthLayout } from "../components/AuthLayout";

export function SignupPage() {
  const navigate = useNavigate();
  const signup = useSignup();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    try {
      await signup.mutateAsync({ email, password });
      navigate("/forms", { replace: true });
    } catch {
      // Server error message is shown inline below.
    }
  };

  return (
    <AuthLayout
      title="Create your account"
      subtitle="Start collecting static website form submissions."
      footer={
        <span>
          Already have an account? <Link to="/login">Log in</Link>
        </span>
      }
    >
      <form className="form-stack" onSubmit={handleSubmit}>
        {signup.isError ? (
          <div className="alert alert-error" role="alert">
            {signup.error.message}
          </div>
        ) : null}

        <div className="field">
          <label htmlFor="signup-email">Email</label>
          <input
            id="signup-email"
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
          <label htmlFor="signup-password">Password</label>
          <input
            id="signup-password"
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
          disabled={signup.isPending}
        >
          {signup.isPending ? "Creating account..." : "Sign up"}
        </button>
      </form>
    </AuthLayout>
  );
}
