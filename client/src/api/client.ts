export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

interface ErrorResponseBody {
  error?: {
    code?: unknown;
    message?: unknown;
  };
}

export interface ApiFetchOptions extends RequestInit {
  skipAuthRedirect?: boolean;
}

let unauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

export async function apiFetch<T>(
  path: string,
  options: ApiFetchOptions = {}
): Promise<T> {
  const { skipAuthRedirect = false, headers, body, ...rest } = options;

  const requestHeaders = new Headers(headers);
  if (body !== undefined && !requestHeaders.has("Content-Type")) {
    requestHeaders.set("Content-Type", "application/json");
  }

  let response: Response;
  try {
    response = await fetch(path, {
      ...rest,
      body,
      headers: requestHeaders,
      credentials: "include",
    });
  } catch {
    throw new ApiError(
      0,
      "NETWORK_ERROR",
      "Could not reach the server. Please check your connection and try again."
    );
  }

  let parsedBody: unknown = null;
  const contentType = response.headers.get("Content-Type") ?? "";
  if (contentType.includes("application/json")) {
    try {
      parsedBody = await response.json();
    } catch {
      parsedBody = null;
    }
  }

  if (!response.ok) {
    const errorObj = (parsedBody as ErrorResponseBody | null)?.error;
    const code =
      typeof errorObj?.code === "string" ? errorObj.code : "REQUEST_FAILED";
    const message =
      typeof errorObj?.message === "string"
        ? errorObj.message
        : "Something went wrong. Please try again.";

    if (response.status === 401 && !skipAuthRedirect && unauthorizedHandler) {
      unauthorizedHandler();
    }

    throw new ApiError(response.status, code, message);
  }

  return parsedBody as T;
}
