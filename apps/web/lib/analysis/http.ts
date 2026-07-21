export type ApiErrorCode =
  | "invalid_request"
  | "unauthorized"
  | "not_found"
  | "daily_quota_exceeded"
  | "persistence_unavailable"
  | "pipeline_not_configured"
  | "pipeline_unavailable"
  | "review_not_configured"
  | "review_already_requested"
  | "review_failed"
  | "invalid_model_output";

export function jsonResponse(data: unknown, status = 200): Response {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export function errorResponse(
  code: ApiErrorCode,
  message: string,
  status: number,
  retryable = false,
  details?: string[],
): Response {
  return jsonResponse(
    {
      error: {
        code,
        message,
        retryable,
        ...(details?.length ? { details } : {}),
      },
    },
    status,
  );
}

export async function readJson(request: Request): Promise<unknown> {
  if (!request.headers.get("content-type")?.includes("application/json")) {
    throw new Error("Content-Type must be application/json.");
  }
  return request.json();
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
