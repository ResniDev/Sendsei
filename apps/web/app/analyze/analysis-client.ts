import type {
  CaptureMetadata,
  OnDevicePoseEvidence,
  OnDeviceVideoEvidence,
  CaptureQualityReport,
  CreateAnalysisRequest,
  CreateAnalysisResponse,
  ConfirmedRouteMap,
  ResumableUploadTarget,
  AnalysisWindow,
} from "@sendsei/contracts";

export type ClipUploadMetadata = CaptureMetadata["video"];

export type AnalysisFiles = {
  failed: { file: File; metadata: ClipUploadMetadata; analysisWindow: AnalysisWindow; source: CaptureMetadata["source"]; quality: CaptureQualityReport | null; motion: OnDeviceVideoEvidence | null; pose: OnDevicePoseEvidence | null };
  reference?: { file: File; metadata: ClipUploadMetadata; analysisWindow: AnalysisWindow; source: CaptureMetadata["source"]; quality: CaptureQualityReport | null; motion: OnDeviceVideoEvidence | null; pose: OnDevicePoseEvidence | null };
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
  if (!job.job_id || !job.upload_targets?.failed?.upload_url) {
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

const MAX_TRANSIENT_ATTEMPTS = 3;

export type UploadExecutionMode = "sequential" | "parallel";

export type UploadCapabilities = {
  formFactor: CaptureMetadata["device"]["form_factor"];
  effectiveType?: string;
  downlinkMbps?: number;
  saveData?: boolean;
  hardwareConcurrency?: number;
  deviceMemoryGb?: number;
};

export function chooseUploadExecutionMode(capabilities: UploadCapabilities): UploadExecutionMode {
  if (capabilities.formFactor !== "desktop") return "sequential";
  if (capabilities.saveData !== false || capabilities.effectiveType !== "4g") return "sequential";
  if (typeof capabilities.downlinkMbps !== "number" || capabilities.downlinkMbps < 5) return "sequential";
  if (typeof capabilities.hardwareConcurrency !== "number" || capabilities.hardwareConcurrency < 4) return "sequential";
  if (typeof capabilities.deviceMemoryGb === "number" && capabilities.deviceMemoryGb < 4) return "sequential";
  return "parallel";
}

function uploadExecutionMode(formFactor: CaptureMetadata["device"]["form_factor"]): UploadExecutionMode {
  type ConnectionInfo = { effectiveType?: string; downlink?: number; saveData?: boolean };
  const phoneNavigator = navigator as Navigator & { connection?: ConnectionInfo; deviceMemory?: number };
  return chooseUploadExecutionMode({
    formFactor,
    effectiveType: phoneNavigator.connection?.effectiveType,
    downlinkMbps: phoneNavigator.connection?.downlink,
    saveData: phoneNavigator.connection?.saveData,
    hardwareConcurrency: phoneNavigator.hardwareConcurrency,
    deviceMemoryGb: phoneNavigator.deviceMemory,
  });
}

export function isTransientStatus(status: number) {
  return status === 408 || status === 425 || status === 429 || status >= 500;
}

export function retryDelay(attempt: number, retryAfter?: string | null) {
  if (retryAfter) {
    const seconds = Number(retryAfter);
    const fromHeader = Number.isFinite(seconds)
      ? seconds * 1000
      : Date.parse(retryAfter) - Date.now();
    if (Number.isFinite(fromHeader) && fromHeader > 0) return Math.min(10_000, fromHeader);
  }
  const base = Math.min(4_000, 700 * (2 ** attempt));
  return base + Math.round(Math.random() * 250);
}

function wait(milliseconds: number) {
  return new Promise<void>((resolve) => window.setTimeout(resolve, milliseconds));
}

function readyToTransfer() {
  return navigator.onLine && document.visibilityState !== "hidden";
}

async function waitForTransferWindow() {
  if (readyToTransfer()) return;
  await new Promise<void>((resolve) => {
    const cleanup = () => {
      window.removeEventListener("online", check);
      document.removeEventListener("visibilitychange", check);
    };
    const check = () => {
      if (!readyToTransfer()) return;
      cleanup();
      resolve();
    };
    window.addEventListener("online", check);
    document.addEventListener("visibilitychange", check);
  });
}

async function fetchWithTransientRetry(input: RequestInfo | URL, init: RequestInit) {
  let lastError: unknown;
  for (let attempt = 0; attempt < MAX_TRANSIENT_ATTEMPTS; attempt += 1) {
    await waitForTransferWindow();
    try {
      const response = await fetch(input, init);
      if (!isTransientStatus(response.status) || attempt === MAX_TRANSIENT_ATTEMPTS - 1) return response;
      await wait(retryDelay(attempt, response.headers.get("retry-after")));
    } catch (error) {
      lastError = error;
      if (attempt === MAX_TRANSIENT_ATTEMPTS - 1) throw error;
      await waitForTransferWindow();
      await wait(retryDelay(attempt));
    }
  }
  throw lastError instanceof Error ? lastError : new Error("The connection was interrupted.");
}

type UploadAttemptError = Error & { retryable?: boolean; retryAfter?: string | null };

function uploadBlobOnce(
  url: string,
  headers: Record<string, string>,
  blob: Blob,
  onBytes: (loaded: number) => void,
): Promise<XMLHttpRequest> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("PUT", url);
    Object.entries(headers).forEach(([name, value]) => request.setRequestHeader(name, value));
    request.upload.onprogress = (event) => onBytes(event.lengthComputable ? Math.min(blob.size, event.loaded) : 0);
    request.onerror = () => {
      const error: UploadAttemptError = new Error("A clip could not be uploaded. Check your connection and retry; the local file selection was not removed.");
      error.retryable = true;
      reject(error);
    };
    request.onabort = () => reject(new Error("The upload stopped before it finished. Your clips remain selected on this device."));
    request.onload = () => {
      if (request.status < 200 || request.status >= 300) {
        const error: UploadAttemptError = new Error("A clip could not be uploaded. Check your connection and retry; the local file selection was not removed.");
        error.retryable = isTransientStatus(request.status);
        error.retryAfter = request.getResponseHeader("retry-after");
        reject(error);
        return;
      }
      onBytes(blob.size);
      resolve(request);
    };
    request.send(blob);
  });
}

async function uploadMultipart(target: ResumableUploadTarget, file: File, onBytes: (loaded: number) => void): Promise<UploadReceipt> {
  const parts: Array<{ partNumber: number; etag: string }> = [];
  for (let offset = 0, partNumber = 1; offset < file.size; offset += target.chunk_size_bytes, partNumber += 1) {
    const blob = file.slice(offset, Math.min(file.size, offset + target.chunk_size_bytes), file.type);
    const partUrl = new URL(target.upload_url, location.href);
    partUrl.searchParams.set("part_number", String(partNumber));
    let uploaded: XMLHttpRequest | null = null;
    let lastError: unknown;
    for (let attempt = 0; attempt < MAX_TRANSIENT_ATTEMPTS; attempt += 1) {
      await waitForTransferWindow();
      try {
        uploaded = await uploadBlobOnce(partUrl.toString(), target.headers, blob, (loaded) => onBytes(offset + loaded));
        break;
      } catch (error) {
        lastError = error;
        const uploadError = error as UploadAttemptError;
        if (!uploadError.retryable || attempt === MAX_TRANSIENT_ATTEMPTS - 1) throw error;
        await wait(retryDelay(attempt, uploadError.retryAfter));
      }
    }
    if (!uploaded) throw lastError instanceof Error ? lastError : new Error("A video part could not be uploaded.");
    const value = JSON.parse(uploaded.responseText || "{}") as { partNumber?: number; etag?: string };
    if (value.partNumber !== partNumber || !value.etag) throw new Error("The upload service returned invalid video-part metadata.");
    parts.push({ partNumber, etag: value.etag });
  }

  const completionHeaders = Object.fromEntries(Object.entries(target.headers).filter(([name]) => name.toLowerCase() !== "content-type"));
  const response = await fetchWithTransientRetry(target.upload_url, {
    method: "POST",
    headers: { ...completionHeaders, "content-type": "application/json" },
    body: JSON.stringify({ parts }),
  });
  if (!response.ok) throw new Error(await responseMessage(response, "The video uploaded, but its parts could not be finalized."));
  const completed = await response.json() as { size_bytes?: number; etag?: string };
  if (completed.size_bytes !== file.size) throw new Error("The finalized video size did not match the source file.");
  onBytes(file.size);
  return { asset_id: target.asset_id, size_bytes: file.size, ...(completed.etag ? { etag: completed.etag } : {}) };
}

async function uploadClipOnce(target: ResumableUploadTarget, file: File, onBytes: (loaded: number) => void): Promise<UploadReceipt> {
  if (target.method !== "PUT") throw new Error("This upload plan is not supported by the current phone client yet.");
  const request = await uploadBlobOnce(target.upload_url, target.headers, file, onBytes);
  const etag = request.getResponseHeader("etag")?.replace(/^W\//, "");
  return { asset_id: target.asset_id, size_bytes: file.size, ...(etag ? { etag } : {}) };
}

async function uploadClip(target: ResumableUploadTarget, file: File, onBytes: (loaded: number) => void): Promise<UploadReceipt> {
  if (target.protocol === "multipart" && target.chunk_size_bytes < file.size) {
    return uploadMultipart(target, file, onBytes);
  }
  let lastError: unknown;
  for (let attempt = 0; attempt < MAX_TRANSIENT_ATTEMPTS; attempt += 1) {
    await waitForTransferWindow();
    onBytes(0);
    try {
      return await uploadClipOnce(target, file, onBytes);
    } catch (error) {
      lastError = error;
      const uploadError = error as UploadAttemptError;
      if (!uploadError.retryable || attempt === MAX_TRANSIENT_ATTEMPTS - 1) throw error;
      await waitForTransferWindow();
      await wait(retryDelay(attempt, uploadError.retryAfter));
    }
  }
  throw lastError instanceof Error ? lastError : new Error("The upload was interrupted.");
}

export async function createAnalysisJob(
  sessionId: string,
  clips: AnalysisFiles,
  routeMap: ConfirmedRouteMap,
  onProgress: (stage: AnalysisClientStage, percent?: number) => void,
  onCreated?: (job: CreateAnalysisResponse) => void,
) {
  const clientRequestId = requestId();
  const capturedAt = new Date().toISOString();
  const device = deviceMetadata();
  const payload: CreateAnalysisRequest = {
    contract_version: "0.2.0",
    client_request_id: clientRequestId,
    analysis_mode: clips.reference ? "comparison" : "standalone",
    attempts: {
      failed: {
        attempt: "failed",
        asset_id: `${clientRequestId}-failed`,
        capture: { captured_at: capturedAt, source: clips.failed.source, device, video: clips.failed.metadata, analysis_window: clips.failed.analysisWindow },
        ...(clips.failed.quality ? { client_quality: clips.failed.quality } : {}),
        ...(clips.failed.motion ? { client_motion: clips.failed.motion } : {}),
        ...(clips.failed.pose ? { client_pose: clips.failed.pose } : {}),
      },
      ...(clips.reference ? { reference: {
        attempt: "reference",
        asset_id: `${clientRequestId}-reference`,
        capture: { captured_at: capturedAt, source: clips.reference.source, device, video: clips.reference.metadata, analysis_window: clips.reference.analysisWindow },
        ...(clips.reference.quality ? { client_quality: clips.reference.quality } : {}),
        ...(clips.reference.motion ? { client_motion: clips.reference.motion } : {}),
        ...(clips.reference.pose ? { client_pose: clips.reference.pose } : {}),
      } } : {}),
    },
    route_map: routeMap,
    consent: { analyze_video: true, retain_video: false },
    locale: navigator.language,
    time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };

  onProgress("creating");
  const createResponse = await fetchWithTransientRetry("/api/analysis/jobs", {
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
  if (clips.reference && !job.upload_targets.reference) {
    throw new Error("The analysis service did not prepare the reference upload. Your clips remain on this device.");
  }
  onCreated?.(job);
  const loaded = { failed: 0, reference: 0 };
  const totalBytes = clips.failed.file.size + (clips.reference?.file.size ?? 0);
  const updateBytes = (attempt: keyof typeof loaded, bytes: number) => {
    loaded[attempt] = bytes;
    onProgress("uploading", Math.round(((loaded.failed + loaded.reference) / totalBytes) * 100));
  };
  onProgress("uploading", 0);
  const uploadFailed = () => uploadClip(job.upload_targets.failed, clips.failed.file, (bytes) => updateBytes("failed", bytes));
  const uploadReference = () => uploadClip(job.upload_targets.reference!, clips.reference!.file, (bytes) => updateBytes("reference", bytes));
  let failedReceipt: UploadReceipt;
  let referenceReceipt: UploadReceipt | undefined;
  if (clips.reference && uploadExecutionMode(device.form_factor) === "parallel") {
    [failedReceipt, referenceReceipt] = await Promise.all([uploadFailed(), uploadReference()]);
  } else {
    failedReceipt = await uploadFailed();
    if (clips.reference) referenceReceipt = await uploadReference();
  }

  onProgress("finalizing", 100);
  const completeResponse = await fetchWithTransientRetry(`/api/analysis/jobs/${encodeURIComponent(job.job_id)}/uploads-complete`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-sendsei-session": sessionId },
    body: JSON.stringify({
      contract_version: "0.2.0",
      client_request_id: clientRequestId,
      asset_ids: {
        failed: job.upload_targets.failed.asset_id,
        ...(job.upload_targets.reference ? { reference: job.upload_targets.reference.asset_id } : {}),
      },
      upload_receipts: {
        failed: failedReceipt,
        ...(referenceReceipt ? { reference: referenceReceipt } : {}),
      },
    }),
  });
  if (!completeResponse.ok) {
    throw new Error(await responseMessage(completeResponse, "The clips uploaded, but analysis could not start. Retry to continue."));
  }

  return job;
}
