import type {
  CaptureMetadata,
  CreateAnalysisRequest,
  CreateAnalysisResponse,
  ResumableUploadTarget,
} from "@sendsei/contracts";

export type ClipUploadMetadata = CaptureMetadata["video"];

export type AnalysisFiles = {
  failed: { file: File; metadata: ClipUploadMetadata; source: CaptureMetadata["source"] };
  reference: { file: File; metadata: ClipUploadMetadata; source: CaptureMetadata["source"] };
};

async function responseMessage(response: Response, fallback: string) {
  try {
    const data = await response.json() as {
      error?: string | { message?: string };
      message?: string;
    };
    if (data.message) return data.message;
    if (typeof data.error === "string") return data.error;
    return data.error?.message || fallback;
  } catch {
    return fallback;
  }
}

function validateJob(data: unknown): CreateAnalysisResponse {
  const job = data as Partial<CreateAnalysisResponse>;
  if (!job.job_id || !job.upload_targets?.failed?.upload_url || !job.upload_targets?.reference?.upload_url) {
    throw new Error("The analysis service returned an incomplete upload plan. Your clips remain on this device.");
  }
  return job as CreateAnalysisResponse;
}

function deviceMetadata(): CaptureMetadata["device"] {
  const userAgent = navigator.userAgent.toLowerCase();
  const platform = /iphone|ipad|ipod/.test(userAgent) ? "ios" : /android/.test(userAgent) ? "android" : "other";
  const shortestSide = Math.min(window.screen.width, window.screen.height);
  const formFactor = shortestSide <= 520 ? "phone" : shortestSide <= 1024 ? "tablet" : "desktop";
  return { form_factor: formFactor, platform };
}

function requestId(): string {
  return typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `request-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

async function uploadClip(target: ResumableUploadTarget, file: File) {
  if (target.method !== "PUT") {
    throw new Error("This resumable upload plan is not supported by the current phone client yet. Your clips remain on this device.");
  }
  const response = await fetch(target.upload_url, {
    method: "PUT",
    headers: target.headers,
    body: file,
  });
  if (!response.ok) {
    throw new Error("A clip could not be uploaded. Check your connection and retry; the local file selection was not removed.");
  }
}

export async function createAnalysisJob(
  sessionId: string,
  clips: AnalysisFiles,
  onStage: (stage: "creating" | "uploading" | "finalizing") => void,
  onCreated?: (job: CreateAnalysisResponse) => void,
) {
  const clientRequestId = requestId();
  const capturedAt = new Date().toISOString();
  const device = deviceMetadata();
  const payload: CreateAnalysisRequest = {
    contract_version: "0.1.0",
    client_request_id: clientRequestId,
    attempts: {
      failed: {
        attempt: "failed",
        asset_id: `${clientRequestId}-failed`,
        capture: { captured_at: capturedAt, source: clips.failed.source, device, video: clips.failed.metadata },
      },
      reference: {
        attempt: "reference",
        asset_id: `${clientRequestId}-reference`,
        capture: { captured_at: capturedAt, source: clips.reference.source, device, video: clips.reference.metadata },
      },
    },
    consent: { analyze_video: true, retain_video: false },
    locale: navigator.language,
    time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };

  onStage("creating");
  const createResponse = await fetch("/api/analysis/jobs", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-sendsei-session": sessionId,
      "idempotency-key": clientRequestId,
    },
    body: JSON.stringify(payload),
  });
  if (!createResponse.ok) {
    throw new Error(await responseMessage(createResponse, "Analysis is not available right now. Your clips remain on this device."));
  }

  const job = validateJob(await createResponse.json());
  onCreated?.(job);
  onStage("uploading");
  await Promise.all([
    uploadClip(job.upload_targets.failed, clips.failed.file),
    uploadClip(job.upload_targets.reference, clips.reference.file),
  ]);

  onStage("finalizing");
  const completeResponse = await fetch(`/api/analysis/jobs/${encodeURIComponent(job.job_id)}/uploads-complete`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-sendsei-session": sessionId },
    body: JSON.stringify({
      contract_version: "0.1.0",
      client_request_id: clientRequestId,
      asset_ids: {
        failed: job.upload_targets.failed.asset_id,
        reference: job.upload_targets.reference.asset_id,
      },
    }),
  });
  if (!completeResponse.ok) {
    throw new Error(await responseMessage(completeResponse, "The clips uploaded, but analysis could not start. Retry to continue."));
  }

  return job;
}
