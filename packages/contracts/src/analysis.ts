import type { AnalysisMode, AttemptKind, CvEvidence, Review } from "./index";

export const ANALYSIS_JOB_CONTRACT_VERSION = "0.2.0" as const;
export const LEGACY_ANALYSIS_JOB_CONTRACT_VERSION = "0.1.0" as const;
export type AnalysisJobContractVersion = typeof ANALYSIS_JOB_CONTRACT_VERSION | typeof LEGACY_ANALYSIS_JOB_CONTRACT_VERSION;
export const MAX_SOURCE_VIDEO_DURATION_MS = 5 * 60 * 1000;
export const MAX_ANALYSIS_WINDOW_DURATION_MS = 90 * 1000;
export const MIN_ANALYSIS_WINDOW_DURATION_MS = 2 * 1000;
export const MAX_SOURCE_VIDEO_SIZE_BYTES = 500 * 1024 * 1024;

export interface AnalysisWindow {
  /** Source-relative inclusive start of the attempt selected by the climber. */
  start_ms: number;
  /** Source-relative exclusive end. Gabo's normalized CV timeline starts at zero here. */
  end_ms: number;
}

export interface RouteColorSelection {
  space: "oklab";
  value: [number, number, number];
  display_hex: string;
  tolerance: number;
}

export interface ConfirmedRouteHold {
  id: string;
  polygon: [number, number][];
  membership: "target_color" | "manual_exception";
  confidence: number;
  role?: "start" | "finish" | "unknown";
  color: { display_hex: string; oklab: [number, number, number]; distance: number };
}

export interface ConfirmedRouteMap {
  analyzer_version: "browser-route-color-v1";
  coordinate_space: "normalized_display_upright";
  target_color: RouteColorSelection;
  strict_off_color: true;
  framing: "standalone" | "fixed_camera_verified";
  alignment_score?: number;
  holds: ConfirmedRouteHold[];
  confirmed_at: string;
}

export type AnalysisJobState =
  | "queued"
  | "uploading"
  | "processing"
  | "reviewing"
  | "succeeded"
  | "failed";

export type AnalysisProgressStage =
  | "waiting_for_uploads"
  | "validating_capture"
  | "extracting_frames"
  | "detecting_pose"
  | "tracking_holds"
  | "segmenting_moves"
  | "comparing_attempts"
  | "analyzing_attempt"
  | "grounding_review"
  | "complete";

export interface CaptureMetadata {
  captured_at: string;
  source: "camera" | "library";
  device: {
    form_factor: "phone" | "tablet" | "desktop";
    platform: "ios" | "android" | "other";
    model?: string;
    os_version?: string;
  };
  video: {
    file_name?: string;
    last_modified_ms?: number;
    duration_ms: number;
    width_px: number;
    height_px: number;
    rotation_degrees: 0 | 90 | 180 | 270;
    frame_rate?: number;
    mime_type: string;
    size_bytes: number;
  };
  analysis_window?: AnalysisWindow;
}

/** Advisory measurements produced on-device before upload. The worker must revalidate the video. */
export interface CaptureQualityReport {
  analyzer_version: "phone-frame-v1";
  analyzed_at: string;
  sample_count: number;
  mean_brightness: number;
  dark_frame_ratio: number;
  blown_frame_ratio: number;
  detail_score: number;
  rating: "good" | "check" | "poor";
  warnings: string[];
}

export interface MotionTimelinePoint {
  timestampMs: number;
  energy: number | null;
  state: "movement" | "stall";
}

export interface ObservedMotionPhase {
  phaseId: string;
  kind: "movement" | "stall";
  startMs: number;
  endMs: number;
  meanMotionEnergy: number;
}

export interface CompletedVideoEvidence {
  status: "completed";
  analyzerVersion: "browser-video-evidence-v1";
  durationMs: number;
  sampleCount: number;
  sampledFrameSize: { width: number; height: number };
  brightness: { mean: number; minimum: number; maximum: number };
  sharpness: { mean: number; minimum: number; maximum: number };
  movementThreshold: number;
  motionTimeline: MotionTimelinePoint[];
  phases: ObservedMotionPhase[];
  keyMoments: {
    firstMovementMs: number | null;
    peakMotionMs: number | null;
    longestStall: { startMs: number; endMs: number } | null;
  };
  limitations: string[];
}

export interface AbstainedVideoEvidence {
  status: "abstained";
  analyzerVersion: "browser-video-evidence-v1";
  durationMs: number | null;
  limitations: string[];
  abstention: {
    code:
      | "analysis_aborted"
      | "media_decode_failed"
      | "metadata_unavailable"
      | "canvas_unavailable"
      | "insufficient_frames";
    message: string;
    retryable: boolean;
  };
}

export type OnDeviceVideoEvidence = CompletedVideoEvidence | AbstainedVideoEvidence;

export type PoseLandmarkName =
  | "nose"
  | "left_shoulder" | "right_shoulder"
  | "left_elbow" | "right_elbow"
  | "left_wrist" | "right_wrist"
  | "left_hip" | "right_hip"
  | "left_knee" | "right_knee"
  | "left_ankle" | "right_ankle"
  | "left_heel" | "right_heel"
  | "left_foot_index" | "right_foot_index";

/** Normalized x, normalized y, and visibility in the fixed landmark order. */
export type PoseLandmarkSample = [number, number, number];

export interface PoseEvidenceFrame {
  time_ms: number;
  points: Array<PoseLandmarkSample | null>;
}

export interface CompletedPoseEvidence {
  status: "completed";
  analyzer_version: "mediapipe-pose-lite-v1";
  model: "pose_landmarker_lite_float16";
  coordinate_space: "normalized_display_upright";
  source_size: { width_px: number; height_px: number };
  duration_ms: number;
  requested_sample_count: number;
  usable_frame_count: number;
  coverage: number;
  landmark_names: PoseLandmarkName[];
  frames: PoseEvidenceFrame[];
  limitations: string[];
}

export interface AbstainedPoseEvidence {
  status: "abstained";
  analyzer_version: "mediapipe-pose-lite-v1";
  model: "pose_landmarker_lite_float16";
  duration_ms: number | null;
  limitations: string[];
  abstention: {
    code:
      | "analysis_aborted"
      | "media_decode_failed"
      | "metadata_unavailable"
      | "model_unavailable"
      | "runtime_unavailable"
      | "insufficient_pose";
    message: string;
    retryable: boolean;
  };
}

export type OnDevicePoseEvidence = CompletedPoseEvidence | AbstainedPoseEvidence;

export interface AnalysisAttemptInput {
  attempt: AttemptKind;
  asset_id: string;
  capture: CaptureMetadata;
  client_quality?: CaptureQualityReport;
  client_motion?: OnDeviceVideoEvidence;
  client_pose?: OnDevicePoseEvidence;
}

export interface CreateAnalysisRequest {
  contract_version: AnalysisJobContractVersion;
  client_request_id: string;
  analysis_mode?: AnalysisMode;
  attempts: { failed: AnalysisAttemptInput; reference?: AnalysisAttemptInput };
  route_map?: ConfirmedRouteMap;
  consent: {
    analyze_video: true;
    retain_video: boolean;
  };
  locale?: string;
  time_zone?: string;
}

export interface ResumableUploadTarget {
  asset_id: string;
  upload_url: string;
  protocol: "tus" | "multipart";
  method: "PATCH" | "PUT" | "POST";
  chunk_size_bytes: number;
  expires_at: string;
  headers: Record<string, string>;
}

export interface CreateAnalysisResponse {
  contract_version: AnalysisJobContractVersion;
  job_id: string;
  state: "queued" | "uploading";
  created_at: string;
  analysis_mode?: AnalysisMode;
  upload_targets: { failed: ResumableUploadTarget; reference?: ResumableUploadTarget };
  status_url: string;
}

export interface UploadReceipt {
  asset_id: string;
  size_bytes: number;
  etag?: string;
}

export interface CompleteAnalysisUploadsRequest {
  contract_version: AnalysisJobContractVersion;
  client_request_id: string;
  asset_ids: { failed: string; reference?: string };
  upload_receipts: { failed: UploadReceipt; reference?: UploadReceipt };
}

export interface AnalysisProgress {
  stage: AnalysisProgressStage;
  percent: number;
  updated_at: string;
  message?: string;
}

export interface AnalysisJobError {
  code:
    | "upload_incomplete"
    | "unsupported_video"
    | "capture_quality_too_low"
    | "analysis_failed"
    | "review_failed";
  message: string;
  retryable: boolean;
  attempt?: AttemptKind;
}

export interface AnalysisJob {
  contract_version: AnalysisJobContractVersion;
  job_id: string;
  state: AnalysisJobState;
  created_at: string;
  updated_at: string;
  progress: AnalysisProgress;
  result_url?: string;
  error?: AnalysisJobError;
}

/** Input handed to analysis after both mobile uploads are finalized. */
export interface AnalysisEvidenceInput {
  contract_version: AnalysisJobContractVersion;
  job_id: string;
  attempts: { failed: AnalysisAttemptInput; reference?: AnalysisAttemptInput };
  received_at: string;
}

/** Atomic result: a review cannot be delivered without the evidence it cites. */
export interface GroundedReviewOutput {
  contract_version: AnalysisJobContractVersion;
  job_id: string;
  generated_at: string;
  evidence: CvEvidence;
  review: Review;
}

export interface ContractValidationResult {
  valid: boolean;
  errors: string[];
}

type JsonObject = Record<string, unknown>;
type ErrorList = string[];

const JOB_STATES: readonly AnalysisJobState[] = [
  "queued", "uploading", "processing", "reviewing", "succeeded", "failed",
];
const PROGRESS_STAGES: readonly AnalysisProgressStage[] = [
  "waiting_for_uploads", "validating_capture", "extracting_frames", "detecting_pose",
  "tracking_holds", "segmenting_moves", "comparing_attempts", "analyzing_attempt", "grounding_review", "complete",
];
const ERROR_CODES: readonly AnalysisJobError["code"][] = [
  "upload_incomplete", "unsupported_video", "capture_quality_too_low", "analysis_failed", "review_failed",
];

function objectAt(value: unknown, path: string, errors: ErrorList): JsonObject | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    errors.push(`${path} must be an object`);
    return undefined;
  }
  return value as JsonObject;
}

function stringAt(value: unknown, path: string, errors: ErrorList): value is string {
  if (typeof value !== "string" || value.trim().length === 0) {
    errors.push(`${path} must be a non-empty string`);
    return false;
  }
  return true;
}

function timestampAt(value: unknown, path: string, errors: ErrorList): value is string {
  if (!stringAt(value, path, errors)) return false;
  if (!/^\d{4}-\d{2}-\d{2}T/.test(value) || Number.isNaN(Date.parse(value))) {
    errors.push(`${path} must be an ISO-8601 timestamp`);
    return false;
  }
  return true;
}

function enumAt<T extends string | number>(
  value: unknown,
  allowed: readonly T[],
  path: string,
  errors: ErrorList,
): value is T {
  if (!allowed.includes(value as T)) {
    errors.push(`${path} must be one of: ${allowed.join(", ")}`);
    return false;
  }
  return true;
}

function positiveNumberAt(value: unknown, path: string, errors: ErrorList, integer = false): boolean {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0 || (integer && !Number.isInteger(value))) {
    errors.push(`${path} must be a positive${integer ? " integer" : " number"}`);
    return false;
  }
  return true;
}

function unitNumberAt(value: unknown, path: string, errors: ErrorList): boolean {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1) {
    errors.push(`${path} must be between 0 and 1`);
    return false;
  }
  return true;
}

function nonNegativeNumberAt(value: unknown, path: string, errors: ErrorList, integer = false): boolean {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || (integer && !Number.isInteger(value))) {
    errors.push(`${path} must be a non-negative${integer ? " integer" : " number"}`);
    return false;
  }
  return true;
}

function boundedNumberAt(value: unknown, minimum: number, maximum: number, path: string, errors: ErrorList): boolean {
  if (typeof value !== "number" || !Number.isFinite(value) || value < minimum || value > maximum) {
    errors.push(`${path} must be between ${minimum} and ${maximum}`);
    return false;
  }
  return true;
}

function validateVersion(object: JsonObject, errors: ErrorList): void {
  if (![ANALYSIS_JOB_CONTRACT_VERSION, LEGACY_ANALYSIS_JOB_CONTRACT_VERSION].includes(object.contract_version as never)) {
    errors.push(`contract_version must equal ${LEGACY_ANALYSIS_JOB_CONTRACT_VERSION} or ${ANALYSIS_JOB_CONTRACT_VERSION}`);
  }
}

function segmentsIntersect(a: number[], b: number[], c: number[], d: number[]): boolean {
  const cross = (p: number[], q: number[], r: number[]) =>
    (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const abC = cross(a, b, c);
  const abD = cross(a, b, d);
  const cdA = cross(c, d, a);
  const cdB = cross(c, d, b);
  return ((abC > 0 && abD < 0) || (abC < 0 && abD > 0))
    && ((cdA > 0 && cdB < 0) || (cdA < 0 && cdB > 0));
}

function validateRoutePolygon(value: unknown, path: string, errors: ErrorList): void {
  if (!Array.isArray(value) || value.length < 3 || value.length > 32) {
    errors.push(`${path} must contain between 3 and 32 points`);
    return;
  }
  value.forEach((point, index) => {
    if (!Array.isArray(point) || point.length !== 2) {
      errors.push(`${path}[${index}] must be [x, y]`);
      return;
    }
    unitNumberAt(point[0], `${path}[${index}][0]`, errors);
    unitNumberAt(point[1], `${path}[${index}][1]`, errors);
  });
  for (let first = 0; first < value.length; first += 1) {
    const firstNext = (first + 1) % value.length;
    for (let second = first + 1; second < value.length; second += 1) {
      const secondNext = (second + 1) % value.length;
      if (first === second || firstNext === second || secondNext === first) continue;
      if (segmentsIntersect(value[first], value[firstNext], value[second], value[secondNext])) {
        errors.push(`${path} must not self-intersect`);
        return;
      }
    }
  }
}

function validateOklab(value: unknown, path: string, errors: ErrorList): void {
  if (!Array.isArray(value) || value.length !== 3) {
    errors.push(`${path} must be [lightness, a, b]`);
    return;
  }
  unitNumberAt(value[0], `${path}[0]`, errors);
  boundedNumberAt(value[1], -0.5, 0.5, `${path}[1]`, errors);
  boundedNumberAt(value[2], -0.5, 0.5, `${path}[2]`, errors);
}

function validateRouteMap(value: unknown, path: string, errors: ErrorList): void {
  const map = objectAt(value, path, errors);
  if (!map) return;
  if (map.analyzer_version !== "browser-route-color-v1") errors.push(`${path}.analyzer_version must equal browser-route-color-v1`);
  if (map.coordinate_space !== "normalized_display_upright") errors.push(`${path}.coordinate_space must equal normalized_display_upright`);
  if (map.strict_off_color !== true) errors.push(`${path}.strict_off_color must be true`);
  enumAt(map.framing, ["standalone", "fixed_camera_verified"], `${path}.framing`, errors);
  if (map.alignment_score !== undefined) unitNumberAt(map.alignment_score, `${path}.alignment_score`, errors);
  timestampAt(map.confirmed_at, `${path}.confirmed_at`, errors);
  const target = objectAt(map.target_color, `${path}.target_color`, errors);
  if (target) {
    if (target.space !== "oklab") errors.push(`${path}.target_color.space must equal oklab`);
    validateOklab(target.value, `${path}.target_color.value`, errors);
    if (typeof target.display_hex !== "string" || !/^#[0-9a-f]{6}$/i.test(target.display_hex)) errors.push(`${path}.target_color.display_hex must be a hex color`);
    boundedNumberAt(target.tolerance, 0.02, 0.35, `${path}.target_color.tolerance`, errors);
  }
  if (!Array.isArray(map.holds) || map.holds.length < 2 || map.holds.length > 80) {
    errors.push(`${path}.holds must contain between 2 and 80 confirmed holds`);
    return;
  }
  const ids = new Set<string>();
  map.holds.forEach((value, index) => {
    const hold = objectAt(value, `${path}.holds[${index}]`, errors);
    if (!hold) return;
    if (stringAt(hold.id, `${path}.holds[${index}].id`, errors) && typeof hold.id === "string") {
      if (ids.has(hold.id)) errors.push(`${path}.holds must use unique IDs`);
      ids.add(hold.id);
    }
    validateRoutePolygon(hold.polygon, `${path}.holds[${index}].polygon`, errors);
    enumAt(hold.membership, ["target_color", "manual_exception"], `${path}.holds[${index}].membership`, errors);
    unitNumberAt(hold.confidence, `${path}.holds[${index}].confidence`, errors);
    if (hold.role !== undefined) enumAt(hold.role, ["start", "finish", "unknown"], `${path}.holds[${index}].role`, errors);
    const color = objectAt(hold.color, `${path}.holds[${index}].color`, errors);
    if (color) {
      if (typeof color.display_hex !== "string" || !/^#[0-9a-f]{6}$/i.test(color.display_hex)) errors.push(`${path}.holds[${index}].color.display_hex must be a hex color`);
      validateOklab(color.oklab, `${path}.holds[${index}].color.oklab`, errors);
      nonNegativeNumberAt(color.distance, `${path}.holds[${index}].color.distance`, errors);
    }
  });
}

function validateCapture(value: unknown, path: string, errors: ErrorList): void {
  const capture = objectAt(value, path, errors);
  if (!capture) return;
  timestampAt(capture.captured_at, `${path}.captured_at`, errors);
  enumAt(capture.source, ["camera", "library"], `${path}.source`, errors);

  const device = objectAt(capture.device, `${path}.device`, errors);
  if (device) {
    enumAt(device.form_factor, ["phone", "tablet", "desktop"], `${path}.device.form_factor`, errors);
    enumAt(device.platform, ["ios", "android", "other"], `${path}.device.platform`, errors);
    if (device.model !== undefined) stringAt(device.model, `${path}.device.model`, errors);
    if (device.os_version !== undefined) stringAt(device.os_version, `${path}.device.os_version`, errors);
  }

  const video = objectAt(capture.video, `${path}.video`, errors);
  if (video) {
    if (video.file_name !== undefined) stringAt(video.file_name, `${path}.video.file_name`, errors);
    if (video.last_modified_ms !== undefined && (typeof video.last_modified_ms !== "number" || !Number.isInteger(video.last_modified_ms) || video.last_modified_ms < 0)) {
      errors.push(`${path}.video.last_modified_ms must be a non-negative integer`);
    }
    positiveNumberAt(video.duration_ms, `${path}.video.duration_ms`, errors, true);
    if (typeof video.duration_ms === "number" && video.duration_ms > MAX_SOURCE_VIDEO_DURATION_MS) errors.push(`${path}.video.duration_ms must not exceed ${MAX_SOURCE_VIDEO_DURATION_MS}`);
    positiveNumberAt(video.width_px, `${path}.video.width_px`, errors, true);
    positiveNumberAt(video.height_px, `${path}.video.height_px`, errors, true);
    enumAt(video.rotation_degrees, [0, 90, 180, 270], `${path}.video.rotation_degrees`, errors);
    if (video.frame_rate !== undefined) positiveNumberAt(video.frame_rate, `${path}.video.frame_rate`, errors);
    stringAt(video.mime_type, `${path}.video.mime_type`, errors);
    positiveNumberAt(video.size_bytes, `${path}.video.size_bytes`, errors, true);
    if (typeof video.size_bytes === "number" && video.size_bytes > MAX_SOURCE_VIDEO_SIZE_BYTES) errors.push(`${path}.video.size_bytes must not exceed ${MAX_SOURCE_VIDEO_SIZE_BYTES}`);
  }

  if (capture.analysis_window === undefined) {
    if (video && typeof video.duration_ms === "number" && video.duration_ms > MAX_ANALYSIS_WINDOW_DURATION_MS) {
      errors.push(`${path}.analysis_window is required when the source exceeds ${MAX_ANALYSIS_WINDOW_DURATION_MS} ms`);
    }
    return;
  }
  const analysisWindow = objectAt(capture.analysis_window, `${path}.analysis_window`, errors);
  if (analysisWindow) {
    nonNegativeNumberAt(analysisWindow.start_ms, `${path}.analysis_window.start_ms`, errors, true);
    positiveNumberAt(analysisWindow.end_ms, `${path}.analysis_window.end_ms`, errors, true);
    if (typeof analysisWindow.start_ms === "number" && typeof analysisWindow.end_ms === "number") {
      const durationMs = analysisWindow.end_ms - analysisWindow.start_ms;
      if (durationMs < MIN_ANALYSIS_WINDOW_DURATION_MS) errors.push(`${path}.analysis_window must be at least ${MIN_ANALYSIS_WINDOW_DURATION_MS} ms`);
      if (durationMs > MAX_ANALYSIS_WINDOW_DURATION_MS) errors.push(`${path}.analysis_window must not exceed ${MAX_ANALYSIS_WINDOW_DURATION_MS} ms`);
      if (video && typeof video.duration_ms === "number" && analysisWindow.end_ms > video.duration_ms) {
        errors.push(`${path}.analysis_window.end_ms must not exceed the source duration`);
      }
    }
  }
}

function validateStringArray(value: unknown, path: string, errors: ErrorList): void {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || item.trim().length === 0)) {
    errors.push(`${path} must be an array of non-empty strings`);
  }
}

function validateClientMotion(value: unknown, path: string, errors: ErrorList): void {
  const motion = objectAt(value, path, errors);
  if (!motion) return;
  enumAt(motion.status, ["completed", "abstained"], `${path}.status`, errors);
  if (motion.analyzerVersion !== "browser-video-evidence-v1") {
    errors.push(`${path}.analyzerVersion must equal browser-video-evidence-v1`);
  }
  validateStringArray(motion.limitations, `${path}.limitations`, errors);

  if (motion.status === "abstained") {
    if (motion.durationMs !== null) nonNegativeNumberAt(motion.durationMs, `${path}.durationMs`, errors, true);
    const abstention = objectAt(motion.abstention, `${path}.abstention`, errors);
    if (abstention) {
      enumAt(abstention.code, ["analysis_aborted", "media_decode_failed", "metadata_unavailable", "canvas_unavailable", "insufficient_frames"], `${path}.abstention.code`, errors);
      stringAt(abstention.message, `${path}.abstention.message`, errors);
      if (typeof abstention.retryable !== "boolean") errors.push(`${path}.abstention.retryable must be a boolean`);
    }
    return;
  }
  if (motion.status !== "completed") return;

  positiveNumberAt(motion.durationMs, `${path}.durationMs`, errors, true);
  positiveNumberAt(motion.sampleCount, `${path}.sampleCount`, errors, true);
  const frameSize = objectAt(motion.sampledFrameSize, `${path}.sampledFrameSize`, errors);
  if (frameSize) {
    positiveNumberAt(frameSize.width, `${path}.sampledFrameSize.width`, errors, true);
    positiveNumberAt(frameSize.height, `${path}.sampledFrameSize.height`, errors, true);
  }
  for (const field of ["brightness", "sharpness"] as const) {
    const summary = objectAt(motion[field], `${path}.${field}`, errors);
    if (summary) {
      unitNumberAt(summary.mean, `${path}.${field}.mean`, errors);
      unitNumberAt(summary.minimum, `${path}.${field}.minimum`, errors);
      unitNumberAt(summary.maximum, `${path}.${field}.maximum`, errors);
    }
  }
  unitNumberAt(motion.movementThreshold, `${path}.movementThreshold`, errors);
  if (!Array.isArray(motion.motionTimeline) || motion.motionTimeline.length < 2) {
    errors.push(`${path}.motionTimeline must contain at least two samples`);
  } else {
    motion.motionTimeline.forEach((item, index) => {
      const point = objectAt(item, `${path}.motionTimeline[${index}]`, errors);
      if (!point) return;
      nonNegativeNumberAt(point.timestampMs, `${path}.motionTimeline[${index}].timestampMs`, errors, true);
      if (point.energy !== null) unitNumberAt(point.energy, `${path}.motionTimeline[${index}].energy`, errors);
      enumAt(point.state, ["movement", "stall"], `${path}.motionTimeline[${index}].state`, errors);
    });
  }
  if (!Array.isArray(motion.phases) || motion.phases.length === 0) {
    errors.push(`${path}.phases must contain at least one observed phase`);
  } else {
    motion.phases.forEach((item, index) => {
      const phase = objectAt(item, `${path}.phases[${index}]`, errors);
      if (!phase) return;
      stringAt(phase.phaseId, `${path}.phases[${index}].phaseId`, errors);
      enumAt(phase.kind, ["movement", "stall"], `${path}.phases[${index}].kind`, errors);
      nonNegativeNumberAt(phase.startMs, `${path}.phases[${index}].startMs`, errors, true);
      nonNegativeNumberAt(phase.endMs, `${path}.phases[${index}].endMs`, errors, true);
      unitNumberAt(phase.meanMotionEnergy, `${path}.phases[${index}].meanMotionEnergy`, errors);
    });
  }
  objectAt(motion.keyMoments, `${path}.keyMoments`, errors);
}

const POSE_LANDMARK_NAMES: readonly PoseLandmarkName[] = [
  "nose",
  "left_shoulder", "right_shoulder", "left_elbow", "right_elbow",
  "left_wrist", "right_wrist", "left_hip", "right_hip", "left_knee", "right_knee",
  "left_ankle", "right_ankle", "left_heel", "right_heel", "left_foot_index", "right_foot_index",
];

function validateClientPose(value: unknown, path: string, errors: ErrorList): void {
  const pose = objectAt(value, path, errors);
  if (!pose) return;
  enumAt(pose.status, ["completed", "abstained"], `${path}.status`, errors);
  if (pose.analyzer_version !== "mediapipe-pose-lite-v1") errors.push(`${path}.analyzer_version must equal mediapipe-pose-lite-v1`);
  if (pose.model !== "pose_landmarker_lite_float16") errors.push(`${path}.model must equal pose_landmarker_lite_float16`);
  validateStringArray(pose.limitations, `${path}.limitations`, errors);
  if (Array.isArray(pose.limitations) && (pose.limitations.length > 8 || pose.limitations.some((item) => typeof item === "string" && item.length > 160))) {
    errors.push(`${path}.limitations must contain at most 8 items of 160 characters`);
  }

  if (pose.status === "abstained") {
    if (pose.duration_ms !== null) nonNegativeNumberAt(pose.duration_ms, `${path}.duration_ms`, errors, true);
    const abstention = objectAt(pose.abstention, `${path}.abstention`, errors);
    if (abstention) {
      enumAt(abstention.code, ["analysis_aborted", "media_decode_failed", "metadata_unavailable", "model_unavailable", "runtime_unavailable", "insufficient_pose"], `${path}.abstention.code`, errors);
      stringAt(abstention.message, `${path}.abstention.message`, errors);
      if (typeof abstention.retryable !== "boolean") errors.push(`${path}.abstention.retryable must be a boolean`);
    }
    return;
  }
  if (pose.status !== "completed") return;

  if (pose.coordinate_space !== "normalized_display_upright") errors.push(`${path}.coordinate_space must equal normalized_display_upright`);
  const sourceSize = objectAt(pose.source_size, `${path}.source_size`, errors);
  if (sourceSize) {
    positiveNumberAt(sourceSize.width_px, `${path}.source_size.width_px`, errors, true);
    positiveNumberAt(sourceSize.height_px, `${path}.source_size.height_px`, errors, true);
  }
  positiveNumberAt(pose.duration_ms, `${path}.duration_ms`, errors, true);
  positiveNumberAt(pose.requested_sample_count, `${path}.requested_sample_count`, errors, true);
  positiveNumberAt(pose.usable_frame_count, `${path}.usable_frame_count`, errors, true);
  if (typeof pose.requested_sample_count === "number" && pose.requested_sample_count > 24) errors.push(`${path}.requested_sample_count must not exceed 24`);
  if (typeof pose.usable_frame_count === "number" && typeof pose.requested_sample_count === "number" && pose.usable_frame_count > pose.requested_sample_count) {
    errors.push(`${path}.usable_frame_count must not exceed requested_sample_count`);
  }
  unitNumberAt(pose.coverage, `${path}.coverage`, errors);
  if (!Array.isArray(pose.landmark_names) || pose.landmark_names.length !== POSE_LANDMARK_NAMES.length
    || pose.landmark_names.some((name, index) => name !== POSE_LANDMARK_NAMES[index])) {
    errors.push(`${path}.landmark_names must match the fixed Sendsei pose landmark order`);
  }
  if (!Array.isArray(pose.frames) || pose.frames.length < 6 || pose.frames.length > 24) {
    errors.push(`${path}.frames must contain between 6 and 24 usable frames`);
    return;
  }
  if (typeof pose.usable_frame_count === "number" && pose.frames.length !== pose.usable_frame_count) {
    errors.push(`${path}.usable_frame_count must equal frames.length`);
  }
  let previousTime = -1;
  pose.frames.forEach((item, frameIndex) => {
    const frame = objectAt(item, `${path}.frames[${frameIndex}]`, errors);
    if (!frame) return;
    if (nonNegativeNumberAt(frame.time_ms, `${path}.frames[${frameIndex}].time_ms`, errors, true) && typeof frame.time_ms === "number") {
      if (frame.time_ms <= previousTime) errors.push(`${path}.frames time_ms values must be strictly increasing`);
      previousTime = frame.time_ms;
    }
    if (!Array.isArray(frame.points) || frame.points.length !== POSE_LANDMARK_NAMES.length) {
      errors.push(`${path}.frames[${frameIndex}].points must contain ${POSE_LANDMARK_NAMES.length} ordered samples`);
      return;
    }
    for (let pointIndex = 0; pointIndex < frame.points.length; pointIndex += 1) {
      const point = frame.points[pointIndex];
      if (point === null) continue;
      const pointPath = `${path}.frames[${frameIndex}].points[${pointIndex}]`;
      if (!Array.isArray(point) || point.length !== 3) {
        errors.push(`${pointPath} must be [x, y, visibility] or null`);
        continue;
      }
      boundedNumberAt(point[0], -0.5, 1.5, `${pointPath}[0]`, errors);
      boundedNumberAt(point[1], -0.5, 1.5, `${pointPath}[1]`, errors);
      unitNumberAt(point[2], `${pointPath}[2]`, errors);
    }
  });
}

function validateAttempt(value: unknown, kind: AttemptKind, path: string, errors: ErrorList): void {
  const attempt = objectAt(value, path, errors);
  if (!attempt) return;
  if (attempt.attempt !== kind) errors.push(`${path}.attempt must equal ${kind}`);
  stringAt(attempt.asset_id, `${path}.asset_id`, errors);
  validateCapture(attempt.capture, `${path}.capture`, errors);
  if (attempt.client_quality !== undefined) {
    const quality = objectAt(attempt.client_quality, `${path}.client_quality`, errors);
    if (quality) {
      if (quality.analyzer_version !== "phone-frame-v1") {
        errors.push(`${path}.client_quality.analyzer_version must equal phone-frame-v1`);
      }
      timestampAt(quality.analyzed_at, `${path}.client_quality.analyzed_at`, errors);
      positiveNumberAt(quality.sample_count, `${path}.client_quality.sample_count`, errors, true);
      unitNumberAt(quality.mean_brightness, `${path}.client_quality.mean_brightness`, errors);
      unitNumberAt(quality.dark_frame_ratio, `${path}.client_quality.dark_frame_ratio`, errors);
      unitNumberAt(quality.blown_frame_ratio, `${path}.client_quality.blown_frame_ratio`, errors);
      unitNumberAt(quality.detail_score, `${path}.client_quality.detail_score`, errors);
      enumAt(quality.rating, ["good", "check", "poor"], `${path}.client_quality.rating`, errors);
      if (!Array.isArray(quality.warnings) || quality.warnings.some((warning) => typeof warning !== "string" || warning.trim().length === 0)) {
        errors.push(`${path}.client_quality.warnings must be an array of non-empty strings`);
      }
    }
  }
  if (attempt.client_motion !== undefined) {
    validateClientMotion(attempt.client_motion, `${path}.client_motion`, errors);
  }
  if (attempt.client_pose !== undefined) {
    validateClientPose(attempt.client_pose, `${path}.client_pose`, errors);
    try {
      if (new TextEncoder().encode(JSON.stringify(attempt.client_pose)).byteLength > 16_384) {
        errors.push(`${path}.client_pose must not exceed 16384 UTF-8 bytes`);
      }
    } catch {
      errors.push(`${path}.client_pose must be serializable JSON`);
    }
  }
}

function validateAttempts(value: unknown, path: string, errors: ErrorList): void {
  const attempts = objectAt(value, path, errors);
  if (!attempts) return;
  validateAttempt(attempts.failed, "failed", `${path}.failed`, errors);
  if (attempts.reference !== undefined) validateAttempt(attempts.reference, "reference", `${path}.reference`, errors);
  if (attempts.failed && attempts.reference) {
    const failed = attempts.failed as JsonObject;
    const reference = attempts.reference as JsonObject;
    if (typeof failed.asset_id === "string" && failed.asset_id === reference.asset_id) {
      errors.push(`${path} must use a distinct asset_id for each attempt`);
    }
  }
}

function result(errors: ErrorList): ContractValidationResult {
  return { valid: errors.length === 0, errors };
}

function validateGroundingReferences(evidence: CvEvidence, review: Review): ContractValidationResult {
  const phaseIds = new Set(Object.values(evidence.attempts).flatMap((attempt) =>
    attempt.phases.map((phase) => phase.phase_id)));
  const frameIds = new Set(evidence.evidence_frames.map((frame) => frame.frame_id));
  const metricIds = new Set(Object.values(evidence.attempts).flatMap((attempt) =>
    attempt.phases.flatMap((phase) => phase.metrics.map((metric) => metric.id))));
  const errors: string[] = [];
  const requireId = (kind: string, id: string, ids: Set<string>) => {
    if (!ids.has(id)) errors.push(`Unknown ${kind}: ${id}`);
  };

  requireId("phase_id", review.first_divergence.phase_id, phaseIds);
  requireId("frame_id", review.first_divergence.failed_frame_id, frameIds);
  if (review.first_divergence.reference_frame_id) {
    requireId("frame_id", review.first_divergence.reference_frame_id, frameIds);
  }
  review.first_divergence.metric_ids.forEach((id) => requireId("metric_id", id, metricIds));
  review.timeline_marks.forEach((mark) => {
    requireId("phase_id", mark.phase_id, phaseIds);
    mark.metric_ids.forEach((id) => requireId("metric_id", id, metricIds));
  });
  return result(errors);
}

export function validateCaptureMetadata(value: unknown): ContractValidationResult {
  const errors: ErrorList = [];
  validateCapture(value, "capture", errors);
  return result(errors);
}

export function validateCreateAnalysisRequest(value: unknown): ContractValidationResult {
  const errors: ErrorList = [];
  const request = objectAt(value, "request", errors);
  if (!request) return result(errors);
  validateVersion(request, errors);
  stringAt(request.client_request_id, "request.client_request_id", errors);
  validateAttempts(request.attempts, "request.attempts", errors);
  if (request.contract_version === ANALYSIS_JOB_CONTRACT_VERSION) {
    validateRouteMap(request.route_map, "request.route_map", errors);
  } else if (request.route_map !== undefined) {
    validateRouteMap(request.route_map, "request.route_map", errors);
  }
  const mode = request.analysis_mode ?? "comparison";
  enumAt(mode, ["standalone", "comparison"], "request.analysis_mode", errors);
  const attempts = request.attempts as JsonObject | undefined;
  if (mode === "comparison" && !attempts?.reference) errors.push("request.attempts.reference is required for comparison mode");
  if (mode === "standalone" && attempts?.reference !== undefined) errors.push("request.attempts.reference must be omitted for standalone mode");
  const consent = objectAt(request.consent, "request.consent", errors);
  if (consent) {
    if (consent.analyze_video !== true) errors.push("request.consent.analyze_video must be true");
    if (typeof consent.retain_video !== "boolean") errors.push("request.consent.retain_video must be a boolean");
  }
  if (request.locale !== undefined) stringAt(request.locale, "request.locale", errors);
  if (request.time_zone !== undefined) stringAt(request.time_zone, "request.time_zone", errors);
  try {
    if (new TextEncoder().encode(JSON.stringify(value)).byteLength > 98_304) {
      errors.push("request must not exceed 98304 UTF-8 bytes");
    }
  } catch {
    errors.push("request must be serializable JSON");
  }
  return result(errors);
}

function validateUploadTarget(value: unknown, kind: AttemptKind, path: string, errors: ErrorList): void {
  const target = objectAt(value, path, errors);
  if (!target) return;
  stringAt(target.asset_id, `${path}.asset_id`, errors);
  stringAt(target.upload_url, `${path}.upload_url`, errors);
  enumAt(target.protocol, ["tus", "multipart"], `${path}.protocol`, errors);
  enumAt(target.method, ["PATCH", "PUT", "POST"], `${path}.method`, errors);
  positiveNumberAt(target.chunk_size_bytes, `${path}.chunk_size_bytes`, errors, true);
  timestampAt(target.expires_at, `${path}.expires_at`, errors);
  const headers = objectAt(target.headers, `${path}.headers`, errors);
  if (headers) {
    for (const [name, headerValue] of Object.entries(headers)) {
      stringAt(name, `${path}.headers key`, errors);
      if (typeof headerValue !== "string") errors.push(`${path}.headers.${name} must be a string`);
    }
  }
  if (kind.length === 0) errors.push(`${path} has an invalid attempt kind`);
}

export function validateCreateAnalysisResponse(value: unknown): ContractValidationResult {
  const errors: ErrorList = [];
  const response = objectAt(value, "response", errors);
  if (!response) return result(errors);
  validateVersion(response, errors);
  stringAt(response.job_id, "response.job_id", errors);
  enumAt(response.state, ["queued", "uploading"], "response.state", errors);
  timestampAt(response.created_at, "response.created_at", errors);
  stringAt(response.status_url, "response.status_url", errors);
  const targets = objectAt(response.upload_targets, "response.upload_targets", errors);
  if (targets) {
    validateUploadTarget(targets.failed, "failed", "response.upload_targets.failed", errors);
    if (targets.reference !== undefined) validateUploadTarget(targets.reference, "reference", "response.upload_targets.reference", errors);
  }
  return result(errors);
}

export function validateCompleteAnalysisUploadsRequest(value: unknown): ContractValidationResult {
  const errors: ErrorList = [];
  const request = objectAt(value, "upload_completion", errors);
  if (!request) return result(errors);
  validateVersion(request, errors);
  stringAt(request.client_request_id, "upload_completion.client_request_id", errors);
  const assetIds = objectAt(request.asset_ids, "upload_completion.asset_ids", errors);
  const receipts = objectAt(request.upload_receipts, "upload_completion.upload_receipts", errors);

  for (const kind of ["failed", "reference"] as const) {
    const assetId = assetIds ? assetIds[kind] : undefined;
    if (assetIds && (kind === "failed" || assetId !== undefined)) stringAt(assetId, `upload_completion.asset_ids.${kind}`, errors);
    const receiptValue = receipts ? receipts[kind] : undefined;
    const receipt = receipts && (kind === "failed" || receiptValue !== undefined)
      ? objectAt(receiptValue, `upload_completion.upload_receipts.${kind}`, errors)
      : undefined;
    if (receipt) {
      stringAt(receipt.asset_id, `upload_completion.upload_receipts.${kind}.asset_id`, errors);
      positiveNumberAt(receipt.size_bytes, `upload_completion.upload_receipts.${kind}.size_bytes`, errors, true);
      if (receipt.etag !== undefined) stringAt(receipt.etag, `upload_completion.upload_receipts.${kind}.etag`, errors);
      if (typeof assetId === "string" && typeof receipt.asset_id === "string" && assetId !== receipt.asset_id) {
        errors.push(`upload_completion.upload_receipts.${kind}.asset_id must match upload_completion.asset_ids.${kind}`);
      }
    }
  }
  if (assetIds && receipts && Boolean(assetIds.reference) !== Boolean(receipts.reference)) {
    errors.push("upload_completion reference asset and receipt must either both be present or both be omitted");
  }
  if (assetIds && typeof assetIds.failed === "string" && assetIds.failed === assetIds.reference) {
    errors.push("upload_completion.asset_ids must be distinct");
  }
  return result(errors);
}

function validateProgress(value: unknown, path: string, errors: ErrorList): AnalysisProgressStage | undefined {
  const progress = objectAt(value, path, errors);
  if (!progress) return undefined;
  const validStage = enumAt(progress.stage, PROGRESS_STAGES, `${path}.stage`, errors);
  if (typeof progress.percent !== "number" || !Number.isFinite(progress.percent) || progress.percent < 0 || progress.percent > 100) {
    errors.push(`${path}.percent must be between 0 and 100`);
  }
  timestampAt(progress.updated_at, `${path}.updated_at`, errors);
  if (progress.message !== undefined) stringAt(progress.message, `${path}.message`, errors);
  return validStage ? progress.stage as AnalysisProgressStage : undefined;
}

export function validateAnalysisJob(value: unknown): ContractValidationResult {
  const errors: ErrorList = [];
  const job = objectAt(value, "job", errors);
  if (!job) return result(errors);
  validateVersion(job, errors);
  stringAt(job.job_id, "job.job_id", errors);
  const validState = enumAt(job.state, JOB_STATES, "job.state", errors);
  timestampAt(job.created_at, "job.created_at", errors);
  timestampAt(job.updated_at, "job.updated_at", errors);
  const stage = validateProgress(job.progress, "job.progress", errors);

  if (validState && job.state === "succeeded") {
    stringAt(job.result_url, "job.result_url", errors);
    if (stage !== "complete") errors.push("job.progress.stage must be complete when job.state is succeeded");
  } else if (job.result_url !== undefined) {
    errors.push("job.result_url is only allowed when job.state is succeeded");
  }

  if (validState && job.state === "failed") {
    const error = objectAt(job.error, "job.error", errors);
    if (error) {
      enumAt(error.code, ERROR_CODES, "job.error.code", errors);
      stringAt(error.message, "job.error.message", errors);
      if (typeof error.retryable !== "boolean") errors.push("job.error.retryable must be a boolean");
      if (error.attempt !== undefined) enumAt(error.attempt, ["failed", "reference"], "job.error.attempt", errors);
    }
  } else if (job.error !== undefined) {
    errors.push("job.error is only allowed when job.state is failed");
  }
  return result(errors);
}

export function validateAnalysisEvidenceInput(value: unknown): ContractValidationResult {
  const errors: ErrorList = [];
  const input = objectAt(value, "evidence_input", errors);
  if (!input) return result(errors);
  validateVersion(input, errors);
  stringAt(input.job_id, "evidence_input.job_id", errors);
  validateAttempts(input.attempts, "evidence_input.attempts", errors);
  timestampAt(input.received_at, "evidence_input.received_at", errors);
  return result(errors);
}

export function validateGroundedReviewOutput(value: unknown): ContractValidationResult {
  const errors: ErrorList = [];
  const output = objectAt(value, "grounded_review", errors);
  if (!output) return result(errors);
  validateVersion(output, errors);
  stringAt(output.job_id, "grounded_review.job_id", errors);
  timestampAt(output.generated_at, "grounded_review.generated_at", errors);
  const evidence = objectAt(output.evidence, "grounded_review.evidence", errors);
  const review = objectAt(output.review, "grounded_review.review", errors);
  if (evidence && !["0.1.0", "0.2.0"].includes(evidence.contract_version as string)) {
    errors.push("grounded_review.evidence.contract_version must equal 0.1.0 or 0.2.0");
  }
  if (evidence) {
    stringAt(evidence.pipeline_version, "grounded_review.evidence.pipeline_version", errors);
    objectAt(evidence.route, "grounded_review.evidence.route", errors);
    objectAt(evidence.attempts, "grounded_review.evidence.attempts", errors);
    if (!Array.isArray(evidence.divergence_candidates)) errors.push("grounded_review.evidence.divergence_candidates must be an array");
    if (!Array.isArray(evidence.evidence_frames)) errors.push("grounded_review.evidence.evidence_frames must be an array");
    if (!Array.isArray(evidence.limitations)) errors.push("grounded_review.evidence.limitations must be an array");
  }
  if (review && !["0.1.0", "0.2.0"].includes(review.contract_version as string)) {
    errors.push("grounded_review.review.contract_version must equal 0.1.0 or 0.2.0");
  }
  if (review) {
    stringAt(review.summary, "grounded_review.review.summary", errors);
    objectAt(review.first_divergence, "grounded_review.review.first_divergence", errors);
    if (!Array.isArray(review.timeline_marks)) errors.push("grounded_review.review.timeline_marks must be an array");
    stringAt(review.one_cue, "grounded_review.review.one_cue", errors);
    stringAt(review.drill, "grounded_review.review.drill", errors);
    if (!Array.isArray(review.limitations)) errors.push("grounded_review.review.limitations must be an array");
  }
  if (evidence && review) {
    try {
      const references = validateGroundingReferences(evidence as unknown as CvEvidence, review as unknown as Review);
      errors.push(...references.errors.map((error) => `grounded_review.review: ${error}`));

      const firstDivergence = review.first_divergence as JsonObject;
      const frames = evidence.evidence_frames as unknown[];
      const failedFrame = frames.find((frame) => (frame as JsonObject).frame_id === firstDivergence.failed_frame_id) as JsonObject | undefined;
      const referenceFrame = frames.find((frame) => (frame as JsonObject).frame_id === firstDivergence.reference_frame_id) as JsonObject | undefined;
      if (failedFrame && failedFrame.attempt !== "failed") {
        errors.push("grounded_review.review.first_divergence.failed_frame_id must cite a failed-attempt frame");
      }
      if (referenceFrame && referenceFrame.attempt !== "reference") {
        errors.push("grounded_review.review.first_divergence.reference_frame_id must cite a reference-attempt frame");
      }
      if (failedFrame && failedFrame.phase_id !== firstDivergence.phase_id) {
        errors.push("grounded_review.review.first_divergence.failed_frame_id must cite the divergence phase");
      }
      if (referenceFrame && referenceFrame.phase_id !== firstDivergence.phase_id) {
        errors.push("grounded_review.review.first_divergence.reference_frame_id must cite the divergence phase");
      }
    } catch {
      errors.push("grounded_review evidence and review must have valid 0.1.0 shapes");
    }
  }
  return result(errors);
}
