import { errorResponse } from "./http.ts";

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
        // Always state the charset: the worker replies with a bare
        // "application/json", and anything that falls back to a locale
        // encoding turns em-dashes in route names into mojibake.
        "Content-Type": "application/json; charset=utf-8",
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

/**
 * Stream a binary artefact (clip or evidence frame) from the worker.
 *
 * Separate from forwardToPipeline because that buffers via `.text()`, which
 * corrupts binary and defeats range requests. Streaming with Range passthrough
 * is what lets `<video>` seek instead of downloading the whole clip first.
 *
 * Going through here rather than hitting the worker directly also means a
 * restarted tunnel doesn't break already-completed jobs: the worker's public
 * hostname is baked into each evidence document at analysis time, but this
 * resolves against the current ANALYSIS_PIPELINE_URL every request. The browser
 * never receives the worker bearer token or permanent R2 access.
 */
export async function forwardMediaToPipeline(
  path: string,
  rangeHeader: string | null,
): Promise<Response> {
  const baseUrl = pipelineBaseUrl();
  if (!baseUrl) {
    return errorResponse(
      "pipeline_not_configured",
      "The cloud analysis worker is not connected yet.",
      503,
      false,
    );
  }

  const headers: Record<string, string> = { Accept: "*/*" };
  const token = process.env.ANALYSIS_PIPELINE_TOKEN?.trim();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (rangeHeader) headers.Range = rangeHeader;

  try {
    const upstream = await fetch(`${baseUrl}${path}`, {
      method: "GET",
      headers,
      // Media is large and seeks arrive mid-playback; a short timeout would
      // abort legitimate transfers.
      signal: AbortSignal.timeout(60_000),
    });

    const passthrough = new Headers({
      "Cache-Control": "private, max-age=300",
      "X-Content-Type-Options": "nosniff",
    });
    for (const name of ["content-type", "content-length", "content-range", "accept-ranges"]) {
      const value = upstream.headers.get(name);
      if (value) passthrough.set(name, value);
    }
    if (!passthrough.has("accept-ranges")) passthrough.set("Accept-Ranges", "bytes");

    return new Response(upstream.body, { status: upstream.status, headers: passthrough });
  } catch {
    return errorResponse(
      "pipeline_unavailable",
      "The analysis media could not be reached.",
      502,
      true,
    );
  }
}
