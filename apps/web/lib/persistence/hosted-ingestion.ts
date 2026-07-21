import type {
  AnalysisAttemptInput,
  CompleteAnalysisUploadsRequest,
  CompletedVideoEvidence,
  CreateAnalysisRequest,
} from "../../../../packages/contracts/src/analysis";
import { createMotionGroundedReview, createStandaloneMotionReview } from "../analysis/motion-review.ts";
import { dispatchCvTask, isCvWorkerEventV1, type CvTaskV1 } from "../analysis/cv-task.ts";
import { createDirectUploadTargets, type DirectUploadSigner, type DirectUploadTarget } from "./direct-upload-plan.ts";
import type {
  D1DatabaseLike,
  AttemptKind,
  PersistedJob,
  R2BucketLike,
} from "./analysis-persistence";

const MAX_JSON_BYTES = 131_072;
const UPLOAD_WINDOW_MS = 15 * 60 * 1000;
const SHORT_RETENTION_MS = 48 * 60 * 60 * 1000;
const SAVED_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const MULTIPART_THRESHOLD_BYTES = 100 * 1024 * 1024;
const MULTIPART_CHUNK_BYTES = 8 * 1024 * 1024;
const SAFE_JOB_ID = /^[A-Za-z0-9_-]{6,128}$/;

interface R2PutResultLike {
  size: number;
  etag: string;
  httpEtag?: string;
}

interface R2GetResultLike extends R2PutResultLike {
  body: ReadableStream<Uint8Array>;
  httpMetadata?: { contentType?: string };
}

interface R2UploadedPartLike {
  partNumber: number;
  etag: string;
}

interface R2MultipartUploadLike {
  key: string;
  uploadId: string;
  uploadPart(partNumber: number, value: ReadableStream<Uint8Array> | ArrayBuffer): Promise<R2UploadedPartLike>;
  complete(parts: R2UploadedPartLike[]): Promise<R2PutResultLike>;
  abort(): Promise<void>;
}

export interface HostedUploadsBucket extends R2BucketLike {
  put(
    key: string,
    value: ReadableStream<Uint8Array> | string | ArrayBuffer,
    options: {
      httpMetadata: { contentType: string };
      customMetadata: Record<string, string>;
    },
  ): Promise<R2PutResultLike | null>;
  get(key: string, options?: { range?: { offset: number; length: number } }): Promise<R2GetResultLike | null>;
  createMultipartUpload?(key: string, options: { httpMetadata: { contentType: string }; customMetadata: Record<string, string> }): Promise<R2MultipartUploadLike>;
  resumeMultipartUpload?(key: string, uploadId: string): R2MultipartUploadLike;
}

export interface HostedIngestionBindings {
  DB: D1DatabaseLike;
  UPLOADS: HostedUploadsBucket;
}

interface ValidationResult {
  valid: boolean;
  errors: string[];
}

export interface HostedIngestionServices {
  persistence: {
    createJob: import("./analysis-persistence").AnalysisPersistence["createJob"];
    refreshUploadAuthorizations: import("./analysis-persistence").AnalysisPersistence["refreshUploadAuthorizations"];
    getJob: import("./analysis-persistence").AnalysisPersistence["getJob"];
    completeUploads: import("./analysis-persistence").AnalysisPersistence["completeUploads"];
    loadPoseEvidence: import("./analysis-persistence").AnalysisPersistence["loadPoseEvidence"];
    markSucceededWithResult: import("./analysis-persistence").AnalysisPersistence["markSucceededWithResult"];
    updateProgress: import("./analysis-persistence").AnalysisPersistence["updateProgress"];
    markFailed: import("./analysis-persistence").AnalysisPersistence["markFailed"];
    deleteExpiredMedia: import("./analysis-persistence").AnalysisPersistence["deleteExpiredMedia"];
  };
  validateCreate(value: unknown): ValidationResult;
  validateComplete(value: unknown): ValidationResult;
  now?: () => Date;
  token?: () => string;
  authoritativeCv?: {
    enabled: boolean;
    dispatchUrl?: string;
    dispatchToken?: string;
    callbackToken?: string;
    waitUntil?: (promise: Promise<unknown>) => void;
  };
  directUploadSigner?: DirectUploadSigner;
}

function jsonResponse(value: unknown, status = 200, headers?: HeadersInit): Response {
  const responseHeaders = new Headers(headers);
  responseHeaders.set("content-type", "application/json; charset=utf-8");
  responseHeaders.set("cache-control", "no-store");
  return new Response(JSON.stringify(value), { status, headers: responseHeaders });
}

function errorResponse(code: string, message: string, status: number, retryable = false): Response {
  return jsonResponse({ error: { code, message, retryable } }, status);
}

async function readJson(request: Request): Promise<unknown> {
  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_JSON_BYTES) throw new Error("json_too_large");
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > MAX_JSON_BYTES) throw new Error("json_too_large");
  return JSON.parse(text);
}

function token(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("");
}

async function hashToken(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([left], [right]) => left.localeCompare(right));
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(",")}}`;
}

async function hashCanonicalJson(value: unknown): Promise<string> {
  return hashToken(canonicalJson(value));
}

function tokensMatch(expected: string, actual: string): boolean {
  if (expected.length !== actual.length) return false;
  let mismatch = 0;
  for (let index = 0; index < expected.length; index += 1) {
    mismatch |= expected.charCodeAt(index) ^ actual.charCodeAt(index);
  }
  return mismatch === 0;
}

function normalizeContentType(value: string | null): string {
  return value?.split(";", 1)[0].trim().toLowerCase() ?? "";
}

function extensionFor(contentType: string): string {
  const extensions: Record<string, string> = {
    "video/mp4": "mp4",
    "video/quicktime": "mov",
    "video/webm": "webm",
    "video/x-m4v": "m4v",
  };
  return extensions[contentType.toLowerCase()] ?? "video";
}

function jobResponse(job: PersistedJob, origin: string) {
  return {
    contract_version: job.job.contract_version,
    job_id: job.job.job_id,
    state: job.job.state,
    created_at: job.job.created_at,
    updated_at: job.job.updated_at,
    progress: {
      stage: job.job.progress_stage,
      percent: job.job.progress_percent,
      updated_at: job.job.updated_at,
      ...(job.job.progress_message ? { message: job.job.progress_message } : {}),
    },
    ...(job.job.state === "succeeded"
      ? { result_url: `${origin}/api/analysis/jobs/${encodeURIComponent(job.job.job_id)}/result` }
      : {}),
    ...(job.job.state === "failed" && job.job.error_code && job.job.error_message
      ? {
          error: {
            code: job.job.error_code,
            message: job.job.error_message,
            retryable: job.job.error_retryable === 1,
          },
        }
      : {}),
  };
}

async function handleCreate(
  request: Request,
  origin: string,
  store: HostedIngestionServices["persistence"],
  validateCreate: HostedIngestionServices["validateCreate"],
  now: Date,
  makeToken: () => string,
  uploads: HostedUploadsBucket,
  directUploadSigner?: DirectUploadSigner,
): Promise<Response> {
  let value: unknown;
  try {
    value = await readJson(request);
  } catch {
    return errorResponse("invalid_request", "Send valid clip metadata as JSON.", 400);
  }
  const validation = validateCreate(value);
  if (!validation.valid) {
    return jsonResponse({
      error: {
        code: "invalid_request",
        message: "The clip metadata is not ready for ingestion.",
        retryable: false,
        details: validation.errors,
      },
    }, 400);
  }
  const input = value as CreateAnalysisRequest;
  const {
    client_pose: failedPose,
    ...failedAttemptWithoutPose
  } = input.attempts.failed;
  const referenceInput = input.attempts.reference;
  const referencePose = referenceInput?.client_pose;
  const referenceAttemptWithoutPose = referenceInput ? { ...referenceInput } : undefined;
  if (referenceAttemptWithoutPose) delete referenceAttemptWithoutPose.client_pose;
  const mode = input.analysis_mode ?? "comparison";
  const requestWithoutPose: CreateAnalysisRequest = {
    ...input,
    attempts: {
      failed: failedAttemptWithoutPose,
      ...(referenceAttemptWithoutPose ? { reference: referenceAttemptWithoutPose } : {}),
    },
  };
  const requestHash = await hashCanonicalJson(input);
  const poseEvidence = {
    ...(failedPose ? {
      failed: { evidence: failedPose, evidenceHash: await hashCanonicalJson(failedPose) },
    } : {}),
    ...(referencePose ? {
      reference: { evidence: referencePose, evidenceHash: await hashCanonicalJson(referencePose) },
    } : {}),
  };
  const idempotencyKey = request.headers.get("idempotency-key");
  if (idempotencyKey && idempotencyKey !== input.client_request_id) {
    return errorResponse("invalid_request", "The idempotency key must match the client request ID.", 400);
  }

  const jobId = `job_${crypto.randomUUID().replaceAll("-", "")}`;
  const uploadExpiresAt = new Date(now.getTime() + UPLOAD_WINDOW_MS).toISOString();
  const retentionUntil = new Date(
    now.getTime() + (input.consent.retain_video ? SAVED_RETENTION_MS : SHORT_RETENTION_MS),
  ).toISOString();
  const rawTokens = { failed: makeToken(), ...(referenceInput ? { reference: makeToken() } : {}) };
  const tokenHashes = {
    failed: await hashToken(rawTokens.failed),
    ...(rawTokens.reference ? { reference: await hashToken(rawTokens.reference) } : {}),
  };
  const objectKeys = {
    failed: `analysis/${jobId}/failed.${extensionFor(input.attempts.failed.capture.video.mime_type)}`,
    ...(referenceInput ? { reference: `analysis/${jobId}/reference.${extensionFor(referenceInput.capture.video.mime_type)}` } : {}),
  };

  let persisted: PersistedJob;
  try {
    persisted = await store.createJob({
      jobId,
      clientRequestId: input.client_request_id,
      contractVersion: input.contract_version,
      retainVideo: input.consent.retain_video,
      locale: input.locale,
      timeZone: input.time_zone,
      request: requestWithoutPose,
      requestHash,
      poseEvidence,
      evidenceDeleteAfter: retentionUntil,
      now: now.toISOString(),
      retentionUntil,
      assets: {
        failed: {
          assetId: input.attempts.failed.asset_id,
          attempt: "failed",
          objectKey: objectKeys.failed,
          expectedContentType: input.attempts.failed.capture.video.mime_type,
          expectedSizeBytes: input.attempts.failed.capture.video.size_bytes,
          uploadTokenHash: tokenHashes.failed,
          uploadExpiresAt,
          capture: input.attempts.failed.capture,
          clientQuality: input.attempts.failed.client_quality,
        },
        ...(referenceInput && objectKeys.reference && tokenHashes.reference ? { reference: {
          assetId: referenceInput.asset_id,
          attempt: "reference" as const,
          objectKey: objectKeys.reference,
          expectedContentType: referenceInput.capture.video.mime_type,
          expectedSizeBytes: referenceInput.capture.video.size_bytes,
          uploadTokenHash: tokenHashes.reference,
          uploadExpiresAt,
          capture: referenceInput.capture,
          clientQuality: referenceInput.client_quality,
        } } : {}),
      },
    });
    persisted = await store.refreshUploadAuthorizations(persisted.job.job_id, {
      failed: { tokenHash: tokenHashes.failed, expiresAt: uploadExpiresAt },
      ...(tokenHashes.reference ? { reference: { tokenHash: tokenHashes.reference, expiresAt: uploadExpiresAt } } : {}),
    });
  } catch (error) {
    if (error instanceof Error && error.message === "analysis_idempotency_conflict") {
      return errorResponse(
        "idempotency_conflict",
        "This request ID was already used with different clip or pose evidence.",
        409,
      );
    }
    if (error instanceof Error && error.message === "analysis_uploads_already_finalized") {
      return errorResponse("uploads_already_finalized", "This request has already finished uploading.", 409);
    }
    return errorResponse("persistence_unavailable", "The upload service could not create a durable job.", 503, true);
  }

  const createdFallbackUploads: R2MultipartUploadLike[] = [];
  const uploadTarget = async (attempt: "failed" | "reference"): Promise<DirectUploadTarget> => {
    const asset = persisted.assets[attempt]!;
    const baseUrl = `${origin}/api/analysis/jobs/${encodeURIComponent(persisted.job.job_id)}/uploads/${attempt}`;
    let uploadUrl = baseUrl;
    let chunkSizeBytes = asset.expected_size_bytes;
    if (asset.expected_size_bytes > MULTIPART_THRESHOLD_BYTES && uploads.createMultipartUpload) {
      const multipart = await uploads.createMultipartUpload(asset.object_key, {
        httpMetadata: { contentType: asset.expected_content_type },
        customMetadata: { job_id: persisted.job.job_id, asset_id: asset.asset_id, attempt },
      });
      createdFallbackUploads.push(multipart);
      uploadUrl = `${baseUrl}?upload_id=${encodeURIComponent(multipart.uploadId)}`;
      chunkSizeBytes = MULTIPART_CHUNK_BYTES;
    }
    return {
      asset_id: asset.asset_id,
      upload_url: uploadUrl,
      protocol: "multipart" as const,
      method: "PUT" as const,
      headers: {
        "content-type": asset.expected_content_type,
        "x-sendsei-upload-token": rawTokens[attempt]!,
      },
      chunk_size_bytes: chunkSizeBytes,
      expires_at: uploadExpiresAt,
    };
  };
  let uploadTargets: { failed: DirectUploadTarget; reference?: DirectUploadTarget } | undefined;
  if (directUploadSigner) {
    try { uploadTargets = await createDirectUploadTargets(persisted.assets, directUploadSigner, uploadExpiresAt); }
    catch { /* The streamed Worker endpoint is the intentional fallback. */ }
  }
  if (!uploadTargets) {
    try {
      uploadTargets = {
        failed: await uploadTarget("failed"),
        ...(persisted.assets.reference ? { reference: await uploadTarget("reference") } : {}),
      };
    } catch {
      await Promise.allSettled(createdFallbackUploads.map((upload) => upload.abort()));
      return errorResponse("upload_unavailable", "The upload service could not prepare this analysis.", 503, true);
    }
  }
  return jsonResponse({
    contract_version: input.contract_version,
    job_id: persisted.job.job_id,
    state: "uploading",
    created_at: persisted.job.created_at,
    status_url: `${origin}/api/analysis/jobs/${encodeURIComponent(persisted.job.job_id)}`,
    analysis_mode: mode,
    upload_targets: uploadTargets,
  }, 201);
}

async function handleUpload(
  request: Request,
  jobId: string,
  attempt: "failed" | "reference",
  store: HostedIngestionServices["persistence"],
  uploads: HostedUploadsBucket,
  now: Date,
): Promise<Response> {
  const persisted = await store.getJob(jobId);
  if (!persisted) return errorResponse("job_not_found", "This analysis job does not exist.", 404);
  const asset = persisted.assets[attempt];
  if (!asset) return errorResponse("upload_not_expected", "This job does not expect that clip.", 404);
  if (persisted.job.state !== "uploading" || asset.upload_state !== "pending") {
    return errorResponse("upload_already_finalized", "This clip upload has already been finalized.", 409);
  }
  if (asset.upload_expires_at <= now.toISOString()) {
    return errorResponse("upload_expired", "This upload link expired. Start the comparison again.", 410);
  }
  const suppliedToken = request.headers.get("x-sendsei-upload-token") ?? "";
  const suppliedHash = await hashToken(suppliedToken);
  if (!tokensMatch(asset.upload_token_hash, suppliedHash)) {
    return errorResponse("invalid_upload_token", "This upload link is not valid.", 403);
  }
  const url = new URL(request.url);
  const uploadId = url.searchParams.get("upload_id");
  if (request.method === "POST") {
    if (!uploadId || !uploads.resumeMultipartUpload) return errorResponse("invalid_upload", "This multipart upload cannot be finalized.", 400);
    let value: unknown;
    try { value = await readJson(request); }
    catch { return errorResponse("invalid_request", "Send valid uploaded-part metadata.", 400); }
    const parts = (value as { parts?: unknown })?.parts;
    const expectedPartCount = Math.ceil(asset.expected_size_bytes / MULTIPART_CHUNK_BYTES);
    if (!Array.isArray(parts) || parts.length !== expectedPartCount || parts.some((part, index) => {
      const candidate = part as Partial<R2UploadedPartLike>;
      return candidate.partNumber !== index + 1 || typeof candidate.etag !== "string" || !candidate.etag;
    })) return errorResponse("invalid_request", "Uploaded parts are incomplete.", 400);
    try {
      const stored = await uploads.resumeMultipartUpload(asset.object_key, uploadId).complete(parts as R2UploadedPartLike[]);
      const head = await uploads.head(asset.object_key);
      if (!head || head.size !== asset.expected_size_bytes) {
        await uploads.delete(asset.object_key);
        return errorResponse("size_mismatch", "The completed video size does not match its metadata.", 400);
      }
      return jsonResponse({ size_bytes: head.size, etag: stored.httpEtag ?? `"${stored.etag}"` });
    } catch {
      return errorResponse("upload_unavailable", "The multipart video could not be finalized. Retry the upload.", 503, true);
    }
  }
  if (normalizeContentType(request.headers.get("content-type")) !== asset.expected_content_type.toLowerCase()) {
    return errorResponse("content_type_mismatch", "The uploaded clip type does not match its metadata.", 415);
  }
  const contentLength = request.headers.get("content-length");
  const partNumber = Number(url.searchParams.get("part_number"));
  if (uploadId) {
    if (!uploads.resumeMultipartUpload || !Number.isInteger(partNumber) || partNumber < 1) return errorResponse("invalid_upload", "This video part is invalid.", 400);
    const offset = (partNumber - 1) * MULTIPART_CHUNK_BYTES;
    const expectedLength = Math.min(MULTIPART_CHUNK_BYTES, asset.expected_size_bytes - offset);
    if (expectedLength <= 0 || contentLength === null || Number(contentLength) !== expectedLength) {
      return errorResponse("size_mismatch", "This video part has the wrong size.", 400);
    }
    if (!request.body) return errorResponse("empty_upload", "The video part is empty.", 400);
    try {
      const part = await uploads.resumeMultipartUpload(asset.object_key, uploadId).uploadPart(partNumber, request.body);
      return jsonResponse({ partNumber: part.partNumber, etag: part.etag }, 200);
    } catch {
      return errorResponse("upload_unavailable", "This video part could not be stored. Retry it.", 503, true);
    }
  }
  if (contentLength !== null && Number(contentLength) !== asset.expected_size_bytes) {
    return errorResponse("size_mismatch", "The uploaded clip size does not match its metadata.", 400);
  }
  if (!request.body) return errorResponse("empty_upload", "The video upload is empty.", 400);

  let stored: R2PutResultLike | null;
  try {
    stored = await uploads.put(asset.object_key, request.body, {
      httpMetadata: { contentType: asset.expected_content_type },
      customMetadata: {
        job_id: persisted.job.job_id,
        asset_id: asset.asset_id,
        attempt,
      },
    });
  } catch {
    return errorResponse("upload_unavailable", "The clip could not be stored. Retry the upload.", 503, true);
  }
  if (!stored || stored.size !== asset.expected_size_bytes) {
    await uploads.delete(asset.object_key);
    return errorResponse("size_mismatch", "The stored clip size does not match its metadata.", 400);
  }
  return new Response(null, {
    status: 204,
    headers: {
      etag: stored.httpEtag ?? `"${stored.etag}"`,
      "cache-control": "no-store",
    },
  });
}

async function handleComplete(
  request: Request,
  jobId: string,
  store: HostedIngestionServices["persistence"],
  uploads: HostedUploadsBucket,
  validateComplete: HostedIngestionServices["validateComplete"],
  now: Date,
  authoritativeCv?: HostedIngestionServices["authoritativeCv"],
): Promise<Response> {
  let value: unknown;
  try {
    value = await readJson(request);
  } catch {
    return errorResponse("invalid_request", "Send valid upload receipts as JSON.", 400);
  }
  const validation = validateComplete(value);
  if (!validation.valid) {
    return jsonResponse({
      error: {
        code: "invalid_request",
        message: "The upload receipts are invalid.",
        retryable: false,
        details: validation.errors,
      },
    }, 400);
  }
  const input = value as CompleteAnalysisUploadsRequest;
  try {
    const persisted = await store.getJob(jobId);
    if (!persisted) return errorResponse("job_not_found", "This analysis job does not exist.", 404);
    if (persisted.job.client_request_id !== input.client_request_id) {
      return errorResponse("request_mismatch", "These upload receipts belong to a different request.", 409);
    }
    const completed = await store.completeUploads(jobId, {
      failed: {
        assetId: input.upload_receipts.failed.asset_id,
        sizeBytes: input.upload_receipts.failed.size_bytes,
        etag: input.upload_receipts.failed.etag,
      },
      ...(input.upload_receipts.reference ? { reference: {
        assetId: input.upload_receipts.reference.asset_id,
        sizeBytes: input.upload_receipts.reference.size_bytes,
        etag: input.upload_receipts.reference.etag,
      } } : {}),
    }, now.toISOString());
    const origin = new URL(request.url).origin;
    const createInput = JSON.parse(completed.job.request_json) as CreateAnalysisRequest;
    const mode = createInput.analysis_mode ?? "comparison";

    if (authoritativeCv?.enabled) {
      if (!createInput.route_map) {
        await store.markFailed(jobId, {
          code: "invalid_request",
          message: "The stored analysis request is missing its confirmed route map.",
          retryable: false,
        }, now.toISOString());
        return errorResponse("invalid_request", "The analysis route map is missing.", 400, false);
      }
      const routeMap = createInput.route_map;
      if (!authoritativeCv.dispatchUrl || !authoritativeCv.dispatchToken || !authoritativeCv.callbackToken) {
        await store.markFailed(jobId, {
          code: "cv_not_configured",
          message: "Authoritative analysis is enabled but its private worker credentials are missing.",
          retryable: true,
        }, now.toISOString());
        return errorResponse("cv_not_configured", "The cloud analysis worker is not configured.", 503, true);
      }
      const task: CvTaskV1 = {
        version: 1,
        job_id: jobId,
        analysis_mode: mode,
        contract_version: "0.2.0",
        assets: {
          failed: {
            object_key: completed.assets.failed.object_key,
            capture: JSON.parse(completed.assets.failed.capture_json),
          },
          ...(completed.assets.reference ? { reference: {
            object_key: completed.assets.reference.object_key,
            capture: JSON.parse(completed.assets.reference.capture_json),
          } } : {}),
        },
        route_map: routeMap,
        callback_url: `${origin}/api/internal/analysis/jobs/${encodeURIComponent(jobId)}/events`,
      };
      const dispatched = dispatchCvTask(authoritativeCv.dispatchUrl, authoritativeCv.dispatchToken, task)
        .catch(async () => {
          await store.markFailed(jobId, {
            code: "cv_dispatch_failed",
            message: "The analysis worker did not accept this job. It is safe to retry.",
            retryable: true,
          }, new Date().toISOString());
        });
      if (authoritativeCv.waitUntil) authoritativeCv.waitUntil(dispatched);
      else void dispatched;
      return jsonResponse(jobResponse(completed, origin), 202, { "retry-after": "3" });
    }
    const attempts = createInput.attempts as { failed: AnalysisAttemptInput & { client_motion: CompletedVideoEvidence }; reference?: AnalysisAttemptInput & { client_motion: CompletedVideoEvidence } };
    const poseEvidence = await store.loadPoseEvidence(jobId);
    for (const attempt of ["failed", "reference"] as const) {
      const pose = poseEvidence[attempt]?.evidence as AnalysisAttemptInput["client_pose"] | undefined;
      if (pose && attempts[attempt]) attempts[attempt]!.client_pose = pose;
    }
    if (attempts.failed.client_motion?.status !== "completed" || (mode === "comparison" && attempts.reference?.client_motion?.status !== "completed")) {
      throw new Error("analysis_phone_evidence_missing");
    }
    const output = mode === "standalone"
      ? createStandaloneMotionReview(jobId, attempts.failed, origin, now.toISOString(), createInput.route_map)
      : createMotionGroundedReview(jobId, attempts as Record<AttemptKind, AnalysisAttemptInput & { client_motion: CompletedVideoEvidence }>, origin, now.toISOString(), createInput.route_map);
    const resultKey = `analysis/${jobId}/result.json`;
    const stored = await uploads.put(resultKey, JSON.stringify(output), {
      httpMetadata: { contentType: "application/json; charset=utf-8" },
      customMetadata: { job_id: jobId, kind: "grounded_review" },
    });
    if (!stored) throw new Error("analysis_result_store_failed");
    const succeeded = await store.markSucceededWithResult(jobId, resultKey, now.toISOString());
    return jsonResponse(jobResponse(succeeded, origin), 200);
  } catch (error) {
    const reason = error instanceof Error ? error.message : "upload_verification_failed";
    const retryable = reason.includes("missing");
    return errorResponse("upload_verification_failed", "The stored clips could not be verified.", retryable ? 425 : 409, retryable);
  }
}

async function handleWorkerEvent(
  request: Request,
  jobId: string,
  store: HostedIngestionServices["persistence"],
  uploads: HostedUploadsBucket,
  callbackToken: string | undefined,
  now: Date,
): Promise<Response> {
  if (!callbackToken) return errorResponse("worker_callback_disabled", "Worker callbacks are not configured.", 404);
  const supplied = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!tokensMatch(callbackToken, supplied)) return errorResponse("worker_unauthorized", "Invalid worker credentials.", 401);
  let value: unknown;
  try { value = await readJson(request); } catch { return errorResponse("invalid_worker_event", "Send a valid worker event.", 400); }
  if (!isCvWorkerEventV1(value) || value.job_id !== jobId) return errorResponse("invalid_worker_event", "The worker event does not match this job.", 400);
  const persisted = await store.getJob(jobId);
  if (!persisted) return errorResponse("job_not_found", "This analysis job does not exist.", 404);
  if (persisted.job.state === "succeeded" || persisted.job.state === "failed") return jsonResponse(jobResponse(persisted, new URL(request.url).origin));
  if (value.state === "failed") {
    const failed = await store.markFailed(jobId, value.error!, now.toISOString());
    return jsonResponse(jobResponse(failed, new URL(request.url).origin));
  }
  if (value.state === "succeeded") {
    const evidence = await uploads.head(value.result!.evidence_key);
    if (!evidence) return errorResponse("worker_result_missing", "The worker result is not present in durable storage.", 409, true);
    const succeeded = await store.markSucceededWithResult(jobId, value.result!.evidence_key, now.toISOString());
    return jsonResponse(jobResponse(succeeded, new URL(request.url).origin));
  }
  if (persisted.job.state === "reviewing" && value.state === "processing") {
    return jsonResponse(jobResponse(persisted, new URL(request.url).origin));
  }
  const updated = await store.updateProgress(jobId, value.state, value.stage, value.percent, value.message, now.toISOString());
  return jsonResponse(jobResponse(updated, new URL(request.url).origin));
}

function parseByteRange(value: string | null, size: number): { offset: number; length: number } | null | "invalid" {
  if (!value) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(value.trim());
  if (!match || (!match[1] && !match[2])) return "invalid";
  if (!match[1]) {
    const suffix = Number(match[2]);
    if (!Number.isInteger(suffix) || suffix <= 0) return "invalid";
    const length = Math.min(size, suffix);
    return { offset: size - length, length };
  }
  const offset = Number(match[1]);
  const requestedEnd = match[2] ? Number(match[2]) : size - 1;
  if (!Number.isInteger(offset) || !Number.isInteger(requestedEnd) || offset < 0 || offset >= size || requestedEnd < offset) return "invalid";
  const end = Math.min(size - 1, requestedEnd);
  return { offset, length: end - offset + 1 };
}

async function handleVideo(
  request: Request,
  jobId: string,
  attempt: AttemptKind,
  store: HostedIngestionServices["persistence"],
  uploads: HostedUploadsBucket,
  now: Date,
): Promise<Response> {
  await store.deleteExpiredMedia(jobId, now.toISOString());
  const persisted = await store.getJob(jobId);
  if (!persisted) return errorResponse("job_not_found", "This analysis job does not exist.", 404);
  if (persisted.job.state !== "succeeded") return errorResponse("video_not_ready", "This video is not ready for review.", 409, true);
  const asset = persisted.assets[attempt];
  if (!asset) return errorResponse("video_unavailable", "This review does not include that video.", 404);
  if (asset.upload_state !== "verified") return errorResponse("video_unavailable", "This review video is unavailable.", 410);
  const normalizedKey = `derived/${jobId}/${attempt}_norm.mp4`;
  const normalizedHead = await uploads.head(normalizedKey);
  const videoKey = normalizedHead ? normalizedKey : asset.object_key;
  const head = normalizedHead ?? await uploads.head(asset.object_key);
  if (!head) return errorResponse("video_unavailable", "This review video has expired or is unavailable.", 410);
  const parsedRange = parseByteRange(request.headers.get("range"), head.size);
  if (parsedRange === "invalid") {
    return new Response(null, { status: 416, headers: { "content-range": `bytes */${head.size}`, "accept-ranges": "bytes" } });
  }
  const baseHeaders = new Headers({
    "content-type": head.httpMetadata?.contentType ?? (normalizedHead ? "video/mp4" : asset.expected_content_type),
    "accept-ranges": "bytes",
    "cache-control": "private, no-store",
    "content-disposition": "inline",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
  });
  if (request.method === "HEAD") {
    baseHeaders.set("content-length", String(head.size));
    return new Response(null, { status: 200, headers: baseHeaders });
  }
  const object = await uploads.get(videoKey, parsedRange ? { range: parsedRange } : undefined);
  if (!object) return errorResponse("video_unavailable", "This review video has expired or is unavailable.", 410);
  if (parsedRange) {
    baseHeaders.set("content-length", String(parsedRange.length));
    baseHeaders.set("content-range", `bytes ${parsedRange.offset}-${parsedRange.offset + parsedRange.length - 1}/${head.size}`);
    return new Response(object.body, { status: 206, headers: baseHeaders });
  }
  baseHeaders.set("content-length", String(head.size));
  return new Response(object.body, { status: 200, headers: baseHeaders });
}

async function handleFrame(jobId: string, frameId: string, store: HostedIngestionServices["persistence"], uploads: HostedUploadsBucket): Promise<Response> {
  const persisted = await store.getJob(jobId);
  if (!persisted || persisted.job.state !== "succeeded") return errorResponse("frame_not_ready", "This evidence frame is not ready.", 404);
  if (!/^[FR]-\d{4,8}$/.test(frameId)) return errorResponse("invalid_request", "Invalid evidence frame ID.", 400);
  const object = await uploads.get(`derived/${jobId}/frames/${frameId}.png`);
  if (!object) return errorResponse("frame_unavailable", "This evidence frame is unavailable.", 404);
  return new Response(object.body, { headers: { "content-type": "image/png", "cache-control": "private, max-age=300", "x-content-type-options": "nosniff" } });
}

async function handleResult(
  jobId: string,
  store: HostedIngestionServices["persistence"],
  uploads: HostedUploadsBucket,
  now: Date,
): Promise<Response> {
  await store.deleteExpiredMedia(jobId, now.toISOString());
  const persisted = await store.getJob(jobId);
  if (!persisted) return errorResponse("job_not_found", "This analysis job does not exist.", 404);
  if (persisted.job.state !== "succeeded" || !persisted.job.result_object_key) {
    return jsonResponse({
      status: "pending_evidence",
      job_id: jobId,
      message: "Both clips are stored, but no evidence-backed analysis result exists yet.",
    }, 202, { "retry-after": "5" });
  }
  const result = await uploads.get(persisted.job.result_object_key);
  if (!result) return errorResponse("result_unavailable", "The durable analysis result could not be loaded.", 503, true);
  return new Response(result.body, {
    status: 200,
    headers: {
      "content-type": result.httpMetadata?.contentType ?? "application/json; charset=utf-8",
      etag: result.httpEtag ?? `"${result.etag}"`,
      "cache-control": "private, no-store",
    },
  });
}

export async function handleHostedIngestionRequest(
  request: Request,
  bindings: HostedIngestionBindings,
  services: HostedIngestionServices,
): Promise<Response | null> {
  const url = new URL(request.url);
  if (!url.pathname.startsWith("/api/analysis/jobs") && !url.pathname.startsWith("/api/internal/analysis/jobs")) return null;
  const store = services.persistence;
  const now = (services.now ?? (() => new Date()))();
  const makeToken = services.token ?? token;

  const workerEventMatch = url.pathname.match(/^\/api\/internal\/analysis\/jobs\/([A-Za-z0-9_-]{6,128})\/events$/);
  if (workerEventMatch) {
    if (request.method !== "POST") return errorResponse("method_not_allowed", "Use POST for worker events.", 405);
    return handleWorkerEvent(request, workerEventMatch[1], store, bindings.UPLOADS, services.authoritativeCv?.callbackToken, now);
  }

  if (url.pathname === "/api/analysis/jobs") {
    if (request.method !== "POST") return errorResponse("method_not_allowed", "Use POST to create an analysis job.", 405);
    return handleCreate(request, url.origin, store, services.validateCreate, now, makeToken, bindings.UPLOADS, services.directUploadSigner);
  }

  const uploadMatch = url.pathname.match(/^\/api\/analysis\/jobs\/([A-Za-z0-9_-]{6,128})\/uploads\/(failed|reference)$/);
  if (uploadMatch) {
    if (request.method !== "PUT" && request.method !== "POST") return errorResponse("method_not_allowed", "Use PUT to upload parts or POST to finalize them.", 405);
    return handleUpload(request, uploadMatch[1], uploadMatch[2] as "failed" | "reference", store, bindings.UPLOADS, now);
  }

  const completeMatch = url.pathname.match(/^\/api\/analysis\/jobs\/([A-Za-z0-9_-]{6,128})\/uploads-complete$/);
  if (completeMatch) {
    if (request.method !== "POST") return errorResponse("method_not_allowed", "Use POST to finalize uploads.", 405);
    return handleComplete(request, completeMatch[1], store, bindings.UPLOADS, services.validateComplete, now, services.authoritativeCv);
  }

  const videoMatch = url.pathname.match(/^\/api\/analysis\/jobs\/([A-Za-z0-9_-]{6,128})\/videos\/(failed|reference)$/);
  if (videoMatch) {
    if (request.method !== "GET" && request.method !== "HEAD") return errorResponse("method_not_allowed", "Use GET to play this clip.", 405);
    return handleVideo(request, videoMatch[1], videoMatch[2] as AttemptKind, store, bindings.UPLOADS, now);
  }

  const frameMatch = url.pathname.match(/^\/api\/analysis\/jobs\/([A-Za-z0-9_-]{6,128})\/frames\/([FR]-\d{4,8})$/);
  if (frameMatch) {
    if (request.method !== "GET") return errorResponse("method_not_allowed", "Use GET to load an evidence frame.", 405);
    return handleFrame(frameMatch[1], frameMatch[2], store, bindings.UPLOADS);
  }

  const resultMatch = url.pathname.match(/^\/api\/analysis\/jobs\/([A-Za-z0-9_-]{6,128})\/result$/);
  if (resultMatch) {
    if (request.method !== "GET") return errorResponse("method_not_allowed", "Use GET to load a result.", 405);
    return handleResult(resultMatch[1], store, bindings.UPLOADS, now);
  }

  const statusMatch = url.pathname.match(/^\/api\/analysis\/jobs\/([A-Za-z0-9_-]{6,128})$/);
  if (statusMatch) {
    if (request.method !== "GET") return errorResponse("method_not_allowed", "Use GET to check job status.", 405);
    await store.deleteExpiredMedia(statusMatch[1], now.toISOString());
    const persisted = await store.getJob(statusMatch[1]);
    return persisted
      ? jsonResponse(jobResponse(persisted, url.origin))
      : errorResponse("job_not_found", "This analysis job does not exist.", 404);
  }

  const possibleJobId = url.pathname.split("/")[4] ?? "";
  return SAFE_JOB_ID.test(possibleJobId)
    ? errorResponse("not_found", "This analysis endpoint does not exist.", 404)
    : errorResponse("invalid_request", "Invalid analysis job ID.", 400);
}
