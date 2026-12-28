import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "./client";

export interface PublicForm {
  id: string;
  name: string;
  publicId: string;
  websiteUrl: string | null;
  notifyEmail: string;
  notifyVerifiedAt: string | null;
  redirectUrl: string | null;
  hasTurnstileSecret: boolean;
  aiEnabled: boolean;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface FormSummary extends PublicForm {
  unreadCount: number;
  totalCount: number;
  lastReceivedAt: string | null;
}

export interface SubmissionField {
  name: string;
  value: string | string[];
}

export interface PublicSubmission {
  id: string;
  formId: string;
  data: SubmissionField[];
  status: "inbox" | "spam";
  spamReason: string | null;
  read: boolean;
  notifyStatus: string;
  ai: {
    category: string;
    urgency: string;
    summary: string;
    spamScore: number;
  } | null;
  createdAt: string;
}

export interface SubmissionsListResponse {
  submissions: PublicSubmission[];
  page: number;
  totalPages: number;
  pageSize: number;
  total: number;
  counts: {
    inbox: number;
    spam: number;
  };
}

export const formKeys = {
  all: ["forms"] as const,
  detail: (id: string) => ["forms", id] as const,
  submissionsCount: (id: string) => ["forms", id, "submissions-count"] as const,
};

export function useForms() {
  return useQuery({
    queryKey: formKeys.all,
    queryFn: async () => {
      const data = await apiFetch<{ forms: FormSummary[] }>("/api/forms", {
        method: "GET",
      });
      return data.forms;
    },
  });
}

export function useForm(id: string | undefined) {
  return useQuery({
    queryKey: formKeys.detail(id ?? ""),
    enabled: Boolean(id),
    queryFn: async () => {
      const data = await apiFetch<{ form: PublicForm }>(`/api/forms/${id}`, {
        method: "GET",
      });
      return data.form;
    },
  });
}

export function useCreateForm() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { name: string; websiteUrl?: string }) =>
      apiFetch<{ form: PublicForm }>("/api/forms", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    onSuccess: async (data) => {
      queryClient.setQueryData(formKeys.detail(data.form.id), data.form);
      await queryClient.invalidateQueries({ queryKey: formKeys.all });
    },
  });
}

export function useFormSubmissionCounts(
  id: string | undefined,
  refetchInterval: number | false
) {
  return useQuery({
    queryKey: formKeys.submissionsCount(id ?? ""),
    enabled: Boolean(id),
    refetchInterval,
    queryFn: () =>
      apiFetch<SubmissionsListResponse>(
        `/api/forms/${id}/submissions?status=inbox&page=1`,
        { method: "GET" }
      ),
  });
}
