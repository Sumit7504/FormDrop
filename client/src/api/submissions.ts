import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, ApiError } from "./client";
import {
  formKeys,
  type PublicSubmission,
  type SubmissionsListResponse,
} from "./forms";

export type SubmissionStatus = "inbox" | "spam";

export const submissionKeys = {
  list: (formId: string, status: SubmissionStatus, search: string, page: number) =>
    ["forms", formId, "submissions", status, search, page] as const,
  listPrefix: (formId: string) => ["forms", formId, "submissions"] as const,
  detail: (id: string) => ["submissions", id] as const,
};

export function useSubmissionsList(
  formId: string | undefined,
  status: SubmissionStatus,
  search: string,
  page: number
) {
  return useQuery({
    queryKey: submissionKeys.list(formId ?? "", status, search, page),
    enabled: Boolean(formId),
    queryFn: () => {
      const params = new URLSearchParams({
        status,
        page: String(page),
      });
      if (search.trim().length > 0) {
        params.set("search", search.trim());
      }
      return apiFetch<SubmissionsListResponse>(
        `/api/forms/${formId}/submissions?${params.toString()}`,
        { method: "GET" }
      );
    },
  });
}

export function useSubmission(id: string | null) {
  return useQuery({
    queryKey: submissionKeys.detail(id ?? ""),
    enabled: Boolean(id),
    queryFn: async () => {
      const data = await apiFetch<{ submission: PublicSubmission }>(
        `/api/submissions/${id}`,
        { method: "GET" }
      );
      return data.submission;
    },
  });
}

export function useUpdateSubmission(formId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      id: string;
      read?: boolean;
      status?: SubmissionStatus;
    }) => {
      const body: { read?: boolean; status?: SubmissionStatus } = {};
      if (input.read !== undefined) {
        body.read = input.read;
      }
      if (input.status !== undefined) {
        body.status = input.status;
      }
      return apiFetch<{ submission: PublicSubmission }>(
        `/api/submissions/${input.id}`,
        {
          method: "PATCH",
          body: JSON.stringify(body),
        }
      );
    },
    onSuccess: async (data) => {
      queryClient.setQueryData(
        submissionKeys.detail(data.submission.id),
        data.submission
      );
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: submissionKeys.listPrefix(formId),
        }),
        queryClient.invalidateQueries({ queryKey: formKeys.all }),
      ]);
    },
  });
}

export function useDeleteSubmission(formId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      apiFetch<{ ok: true }>(`/api/submissions/${id}`, {
        method: "DELETE",
      }),
    onSuccess: async (_data, deletedId) => {
      queryClient.removeQueries({ queryKey: submissionKeys.detail(deletedId) });
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: submissionKeys.listPrefix(formId),
        }),
        queryClient.invalidateQueries({ queryKey: formKeys.all }),
      ]);
    },
  });
}

export async function downloadSubmissionsCsv(
  formId: string,
  status: SubmissionStatus
): Promise<void> {
  const response = await fetch(
    `/api/forms/${encodeURIComponent(formId)}/submissions/export?status=${status}`,
    {
      method: "GET",
      credentials: "include",
    }
  );

  if (!response.ok) {
    let message = "Could not export CSV. Please try again.";
    const contentType = response.headers.get("Content-Type") ?? "";
    if (contentType.includes("application/json")) {
      const body = (await response.json().catch(() => null)) as {
        error?: { message?: unknown };
      } | null;
      if (typeof body?.error?.message === "string") {
        message = body.error.message;
      }
    }
    throw new ApiError(response.status, "EXPORT_FAILED", message);
  }

  const blob = await response.blob();
  const disposition = response.headers.get("Content-Disposition") ?? "";
  const match = disposition.match(/filename="([^"]+)"/);
  const filename = match ? match[1] : `submissions-${status}.csv`;

  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
