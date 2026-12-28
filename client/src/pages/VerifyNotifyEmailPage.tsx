import { Link, useSearchParams } from "react-router-dom";
import { useVerifyNotifyEmail } from "../api/auth";
import { AuthLayout } from "../components/AuthLayout";

export function VerifyNotifyEmailPage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token")?.trim() ?? "";
  const verify = useVerifyNotifyEmail();

  return (
    <AuthLayout
      title="Confirm notification email"
      subtitle="Click the button below to receive Formdrop submission alerts at this address."
      footer={<Link to="/login">Go to log in</Link>}
    >
      {!token ? (
        <div className="alert alert-error" role="alert">
          This confirmation link is missing a token. Request a new link from
          your form settings.
        </div>
      ) : verify.isSuccess ? (
        <div className="alert alert-success" role="status">
          This email address is confirmed and will now receive submission
          alerts.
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
            {verify.isPending ? "Confirming..." : "Confirm notification email"}
          </button>
        </div>
      )}
    </AuthLayout>
  );
}
