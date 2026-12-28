import { Link } from "react-router-dom";
import { AuthLayout } from "../components/AuthLayout";

export function NotFoundPage() {
  return (
    <AuthLayout
      title="Page not found"
      subtitle="The page you are looking for does not exist."
    >
      <Link to="/forms" className="btn btn-primary btn-full">
        Go to forms
      </Link>
    </AuthLayout>
  );
}
