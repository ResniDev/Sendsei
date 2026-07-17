import { errorResponse } from "./http";

type PipelineMethod = "GET" | "POST";

function pipelineBaseUrl(): string | null {
  const value = process.env.ANALYSIS_PIPELINE_URL?.trim();
  if (!value) return null;
  try {
    return new URL(value).toString().replace(/\/$/, "");
  } catch {
    return null;
  }
}

export async function forwardToPipeline(
  path: string,
  method: PipelineMethod,
  body?: unknown,
): Promise<Response> {
  const baseUrl = pipelineBaseUrl();
  if (!baseUrl) {
    return errorResponse(
      "pipeline_not_configured",
      "The cloud analysis worker is not connected yet. Your clips have not left this device.",
      503,
      false,
    );
  }

  const headers: Record<string, string> = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const token = process.env.ANALYSIS_PIPELINE_TOKEN?.trim();
  if (token) headers.Authorization = `Bearer ${token}`;

  try {
    const upstream = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    const text = await upstream.text();
    return new Response(text, {
      status: upstream.status,
      headers: {
        "Content-Type": upstream.headers.get("content-type") ?? "application/json",
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return errorResponse(
      "pipeline_unavailable",
      "The analysis worker could not be reached. Keep this page open and try again.",
      502,
      true,
    );
  }
}

