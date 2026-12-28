import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, apiFetch } from "./client";

export interface User {
  id: string;
  email: string;
  emailVerifiedAt: string | null;
}

export const authKeys = {
  me: ["auth", "me"] as const,
};

interface UserResponse {
  user: User;
}

interface OkResponse {
  ok: true;
}

interface MessageResponse {
  ok: true;
  message: string;
}

export async function fetchCurrentUser(): Promise<User | null> {
  try {
    const data = await apiFetch<UserResponse>("/api/auth/me", {
      method: "GET",
      skipAuthRedirect: true,
    });
    return data.user;
  } catch (err) {
    // A 401 from /api/auth/me means logged out, not an error.
    if (err instanceof ApiError && err.status === 401) {
      return null;
    }
    throw err;
  }
}

export function useCurrentUser() {
  return useQuery({
    queryKey: authKeys.me,
    queryFn: fetchCurrentUser,
    staleTime: 60_000,
  });
}

export function useSignup() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { email: string; password: string }) =>
      apiFetch<UserResponse>("/api/auth/signup", {
        method: "POST",
        body: JSON.stringify(input),
        skipAuthRedirect: true,
      }),
    onSuccess: (data) => {
      queryClient.setQueryData(authKeys.me, data.user);
    },
  });
}

export function useLogin() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { email: string; password: string }) =>
      apiFetch<UserResponse>("/api/auth/login", {
        method: "POST",
        body: JSON.stringify(input),
        skipAuthRedirect: true,
      }),
    onSuccess: (data) => {
      queryClient.setQueryData(authKeys.me, data.user);
    },
  });
}

export function useLogout() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiFetch<OkResponse>("/api/auth/logout", {
        method: "POST",
        skipAuthRedirect: true,
      }),
    onSuccess: () => {
      queryClient.clear();
      queryClient.setQueryData(authKeys.me, null);
    },
  });
}

export function useResendVerification() {
  return useMutation({
    mutationFn: () =>
      apiFetch<OkResponse>("/api/auth/resend-verification", {
        method: "POST",
      }),
  });
}

export function useVerifyEmail() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (token: string) =>
      apiFetch<OkResponse>("/api/auth/verify-email", {
        method: "POST",
        body: JSON.stringify({ token }),
        skipAuthRedirect: true,
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: authKeys.me });
    },
  });
}

export function useForgotPassword() {
  return useMutation({
    mutationFn: (email: string) =>
      apiFetch<MessageResponse>("/api/auth/forgot-password", {
        method: "POST",
        body: JSON.stringify({ email }),
        skipAuthRedirect: true,
      }),
  });
}

export function useResetPassword() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { token: string; password: string }) =>
      apiFetch<OkResponse>("/api/auth/reset-password", {
        method: "POST",
        body: JSON.stringify(input),
        skipAuthRedirect: true,
      }),
    onSuccess: () => {
      queryClient.clear();
      queryClient.setQueryData(authKeys.me, null);
    },
  });
}

export function useVerifyNotifyEmail() {
  return useMutation({
    mutationFn: (token: string) =>
      apiFetch<OkResponse>("/api/forms/verify-notify-email", {
        method: "POST",
        body: JSON.stringify({ token }),
        skipAuthRedirect: true,
      }),
  });
}
