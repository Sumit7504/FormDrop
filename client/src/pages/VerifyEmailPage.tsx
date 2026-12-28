import { Link, useSearchParams } from "react-router-dom";
import { useCurrentUser, useVerifyEmail } from "../api/auth";
import { AuthLayout } from "../components/AuthLayout";

export function VerifyEmailPage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token")?.trim() ?? "";
  const verify = useVerifyEmail();
  const { data: user } = useCurrentUser();

  return (
    <AuthLayout
      title="Verify your email"
      subtitle="Click the button below to confirm your Formdrop email address."
      footer={
        user ? (
          <Link to="/forms">Go to forms</Link>
        ) : (
          <Link to="/login">Go to log in</Link>
        )
      }
    >
      {!token ? (
        <div className="alert alert-error" role="alert">
          This verification link is missing a token. Request a new email from
          your dashboard.
        </div>
      ) : verify.isSuccess ? (
        <div className="form-stack">
          <div className="alert alert-success" role="status">
            Your email address has been verified.
          </div>
          <Link
            to={user ? "/forms" : "/login"}
            className="btn btn-primary btn-full"
          >
            {user ? "Continue to forms" : "Log in"}
          </Link>
        </div>
      ) : (
        <div className="form-stack">
          {verify.isError ? (
            <div className="alert alert-error" role="alert">
              {verify.error.message}
            </div>
          ) : null}

          <button
            type="button"
            className="btn btn-primary btn-full"
            disabled={verify.isPending}
            onClick={() => verify.mutate(token)}
          >
            {verify.isPending ? "Verifying..." : "Verify email"}
          </button>
        </div>
      )}
    </AuthLayout>
  );
}
