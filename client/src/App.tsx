import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { authKeys } from "./api/auth";
import { setUnauthorizedHandler } from "./api/client";
import { RedirectIfAuthed, RequireAuth } from "./components/RouteGuards";
import { ForgotPasswordPage } from "./pages/ForgotPasswordPage";
import { FormsPlaceholderPage } from "./pages/FormsPlaceholderPage";
import { LoginPage } from "./pages/LoginPage";
import { NotFoundPage } from "./pages/NotFoundPage";
import { ResetPasswordPage } from "./pages/ResetPasswordPage";
import { SignupPage } from "./pages/SignupPage";
import { VerifyEmailPage } from "./pages/VerifyEmailPage";
import { VerifyNotifyEmailPage } from "./pages/VerifyNotifyEmailPage";

export function App() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    setUnauthorizedHandler(() => {
      queryClient.setQueryData(authKeys.me, null);
      const returnTo = `${location.pathname}${location.search}${location.hash}`;
      navigate("/login", { replace: true, state: { from: returnTo } });
    });
    return () => {
      setUnauthorizedHandler(null);
    };
  }, [queryClient, navigate, location]);

  return (
    <Routes>
      <Route path="/" element={<Navigate to="/forms" replace />} />

      <Route
        path="/login"
        element={
          <RedirectIfAuthed>
            <LoginPage />
          </RedirectIfAuthed>
        }
      />
      <Route
        path="/signup"
        element={
          <RedirectIfAuthed>
            <SignupPage />
          </RedirectIfAuthed>
        }
      />
      <Route
        path="/forgot-password"
        element={
          <RedirectIfAuthed>
            <ForgotPasswordPage />
          </RedirectIfAuthed>
        }
      />

      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route path="/verify-email" element={<VerifyEmailPage />} />
      <Route path="/verify-notify-email" element={<VerifyNotifyEmailPage />} />

      <Route
        path="/forms"
        element={
          <RequireAuth>
            {(user) => <FormsPlaceholderPage user={user} />}
          </RequireAuth>
        }
      />

      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
