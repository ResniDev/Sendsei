import type {
  CaptureMetadata,
  CaptureQualityReport,
  CreateAnalysisRequest,
  CreateAnalysisResponse,
  ResumableUploadTarget,
} from "@sendsei/contracts";

export type ClipUploadMetadata = CaptureMetadata["video"];

export type AnalysisFiles = {
  failed: { file: File; metadata: ClipUploadMetadata; source: CaptureMetadata["source"]; quality: CaptureQualityReport | null };
  reference: { file: File; metadata: ClipUploadMetadata; source: CaptureMetadata["source"]; quality: CaptureQualityReport | null };
};

export type AnalysisClientStage = "creating" | "uploading" | "finalizing";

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

type UploadReceipt = { asset_id: string; size_bytes: number; etag?: string };

function uploadClip(target: ResumableUploadTarget, file: File, onBytes: (loaded: number) => void): Promise<UploadReceipt> {
  if (target.method !== "PUT") {
    throw new Error("This resumable upload plan is not supported by the current phone client yet. Your clips remain on this device.");
  }
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("PUT", target.upload_url);
    Object.entries(target.headers).forEach(([name, value]) => request.setRequestHeader(name, value));
    request.upload.onprogress = (event) => onBytes(event.lengthComputable ? Math.min(file.size, event.loaded) : 0);
    request.onerror = () => reject(new Error("A clip could not be uploaded. Check your connection and retry; the local file selection was not removed."));
    request.onabort = () => reject(new Error("The upload stopped before it finished. Your clips remain selected on this device."));
    request.onload = () => {
      if (request.status < 200 || request.status >= 300) {
        reject(new Error("A clip could not be uploaded. Check your connection and retry; the local file selection was not removed."));
        return;
      }
      onBytes(file.size);
      const etag = request.getResponseHeader("etag")?.replace(/^W\//, "");
      resolve({ asset_id: target.asset_id, size_bytes: file.size, ...(etag ? { etag } : {}) });
    };
    request.send(file);
  });
}

export async function createAnalysisJob(
  sessionId: string,
  clips: AnalysisFiles,
  onProgress: (stage: AnalysisClientStage, percent?: number) => void,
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
        ...(clips.failed.quality ? { client_quality: clips.failed.quality } : {}),
      },
      reference: {
        attempt: "reference",
        asset_id: `${clientRequestId}-reference`,
        capture: { captured_at: capturedAt, source: clips.reference.source, device, video: clips.reference.metadata },
        ...(clips.reference.quality ? { client_quality: clips.reference.quality } : {}),
      },
    },
    consent: { analyze_video: true, retain_video: false },
    locale: navigator.language,
    time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };

  onProgress("creating");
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
  const loaded = { failed: 0, reference: 0 };
  const totalBytes = clips.failed.file.size + clips.reference.file.size;
  const updateBytes = (attempt: keyof typeof loaded, bytes: number) => {
    loaded[attempt] = bytes;
    onProgress("uploading", Math.round(((loaded.failed + loaded.reference) / totalBytes) * 100));
  };
  onProgress("uploading", 0);
  const [failedReceipt, referenceReceipt] = await Promise.all([
    uploadClip(job.upload_targets.failed, clips.failed.file, (bytes) => updateBytes("failed", bytes)),
    uploadClip(job.upload_targets.reference, clips.reference.file, (bytes) => updateBytes("reference", bytes)),
  ]);

  onProgress("finalizing", 100);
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
      upload_receipts: {
        failed: failedReceipt,
        reference: referenceReceipt,
      },
    }),
  });
  if (!completeResponse.ok) {
    throw new Error(await responseMessage(completeResponse, "The clips uploaded, but analysis could not start. Retry to continue."));
  }

  return job;
}
