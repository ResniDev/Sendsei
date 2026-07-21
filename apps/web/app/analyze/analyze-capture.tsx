"use client";

import Link from "next/link";
import { ChangeEvent, useCallback, useEffect, useRef, useState } from "react";
import {
  MAX_ANALYSIS_WINDOW_DURATION_MS,
  MAX_SOURCE_VIDEO_DURATION_MS,
  MAX_SOURCE_VIDEO_SIZE_BYTES,
  MIN_ANALYSIS_WINDOW_DURATION_MS,
  type CaptureQualityReport,
  type ConfirmedRouteMap,
  type OnDevicePoseEvidence,
  type OnDeviceVideoEvidence,
} from "@sendsei/contracts";
import { analyzeVideoQuality } from "@/lib/capture/quality-analyzer";
import { analyzeBrowserVideoEvidence } from "@/lib/analysis/browser-video-evidence";
import { analyzeBrowserPose } from "@/lib/analysis/browser-pose-landmarker";
import { createAnalysisJob, type ClipUploadMetadata } from "./analysis-client";
import { CameraSetupCheck } from "./camera-setup-check";
import { RouteColorLock } from "./route-color-lock";
import styles from "./analyze.module.css";

type Slot = "failed" | "reference";

type Clip = {
  file: File;
  source: "camera" | "library";
  duration: number | null;
  analysisStartMs: number;
  analysisEndMs: number;
  width: number | null;
  height: number | null;
  previewUrl: string;
  errors: string[];
  warnings: string[];
  quality: CaptureQualityReport | null;
  motion: OnDeviceVideoEvidence | null;
  pose: OnDevicePoseEvidence | null;
  saved: boolean;
};

type StoredClip = {
  slot: Slot;
  name: string;
  size: number;
  type: string;
  lastModified: number;
  updatedAt: string;
};

const DRAFT_KEY = "sendsei:capture-draft-v1";
const PENDING_JOB_KEY = "sendsei:pending-analysis-v1";
const MIN_DURATION = 2;
const SUPPORTED_TYPES = new Set(["video/mp4", "video/quicktime", "video/webm", "video/x-m4v"]);

function readDrafts(): StoredClip[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? "[]") as unknown;
    return Array.isArray(parsed) ? parsed as StoredClip[] : [];
  } catch {
    return [];
  }
}

function storeDraft(slot: Slot, file: File): boolean {
  try {
    const next = readDrafts().filter((draft) => draft.slot !== slot);
    next.push({ slot, name: file.name, size: file.size, type: file.type, lastModified: file.lastModified, updatedAt: new Date().toISOString() });
    localStorage.setItem(DRAFT_KEY, JSON.stringify(next));
    return true;
  } catch {
    return false;
  }
}

function deleteDraft(slot?: Slot): void {
  if (!slot) localStorage.removeItem(DRAFT_KEY);
  else localStorage.setItem(DRAFT_KEY, JSON.stringify(readDrafts().filter((draft) => draft.slot !== slot)));
}

function formatBytes(bytes: number) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(bytes >= 10 * 1024 * 1024 ? 0 : 1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function formatDuration(seconds: number | null) {
  if (seconds === null) return "Length unavailable";
  const minutes = Math.floor(seconds / 60);
  const remainder = Math.round(seconds % 60).toString().padStart(2, "0");
  return `${minutes}:${remainder}`;
}

function isLikelyVideo(file: File) {
  return file.type.startsWith("video/") || /\.(mp4|mov|m4v|webm|avi)$/i.test(file.name);
}

function normalizedMimeType(file: File) {
  if (file.type) return file.type;
  if (/\.mov$/i.test(file.name)) return "video/quicktime";
  if (/\.m4v$/i.test(file.name)) return "video/x-m4v";
  if (/\.webm$/i.test(file.name)) return "video/webm";
  if (/\.mp4$/i.test(file.name)) return "video/mp4";
  return "";
}

async function inspectClip(
  file: File,
  source: Clip["source"],
  selectedWindow?: { startMs: number; endMs: number },
  existingPreviewUrl?: string,
): Promise<Omit<Clip, "saved">> {
  const previewUrl = existingPreviewUrl ?? URL.createObjectURL(file);
  let duration: number | null = null;
  let width: number | null = null;
  let height: number | null = null;

  try {
    const metadata = await new Promise<{ duration: number; width: number; height: number }>((resolve, reject) => {
      const video = document.createElement("video");
      const timer = window.setTimeout(() => reject(new Error("metadata timeout")), 8000);
      video.preload = "metadata";
      video.onloadedmetadata = () => {
        window.clearTimeout(timer);
        resolve({ duration: video.duration, width: video.videoWidth, height: video.videoHeight });
      };
      video.onerror = () => {
        window.clearTimeout(timer);
        reject(new Error("metadata unavailable"));
      };
      video.src = previewUrl;
    });
    duration = Number.isFinite(metadata.duration) ? metadata.duration : null;
    width = metadata.width || null;
    height = metadata.height || null;
  } catch {
    // Some mobile browsers can play a clip even when they do not expose its metadata here.
  }

  const errors: string[] = [];
  const warnings: string[] = [];
  if (!isLikelyVideo(file)) errors.push("Choose a video file from your camera or photo library.");
  if (!SUPPORTED_TYPES.has(normalizedMimeType(file))) errors.push("Use an MP4, MOV, M4V, or WebM clip.");
  if (file.size > MAX_SOURCE_VIDEO_SIZE_BYTES) errors.push("This source video is over 500 MB. Export a shorter copy, then choose it again.");
  if (file.size === 0) errors.push("This file is empty. Record or choose the clip again.");
  if (duration !== null && duration < MIN_DURATION) errors.push("This clip is too short to compare. Include the setup and the move.");
  if (duration !== null && duration * 1000 > MAX_SOURCE_VIDEO_DURATION_MS) errors.push("This source video is over 5 minutes. Export a shorter copy, then choose it again.");
  if (duration === null) errors.push("We could not read this clip's length. Export it as MP4 or MOV, then choose it again.");
  if (width === null || height === null) errors.push("We could not read this clip's resolution. Export it as MP4 or MOV, then choose it again.");
  if (width && height && Math.max(width, height) < 720) warnings.push("Low resolution may hide hands or feet. A 720p or better clip works best.");

  const sourceDurationMs = Math.max(0, Math.round((duration ?? 0) * 1000));
  const analysisStartMs = Math.min(
    Math.max(0, sourceDurationMs - MIN_ANALYSIS_WINDOW_DURATION_MS),
    Math.max(0, Math.round(selectedWindow?.startMs ?? 0)),
  );
  const analysisEndMs = Math.min(
    sourceDurationMs,
    Math.max(
      analysisStartMs + MIN_ANALYSIS_WINDOW_DURATION_MS,
      Math.min(
        Math.round(selectedWindow?.endMs ?? Math.min(sourceDurationMs, MAX_ANALYSIS_WINDOW_DURATION_MS)),
        analysisStartMs + MAX_ANALYSIS_WINDOW_DURATION_MS,
      ),
    ),
  );
  if (duration !== null && sourceDurationMs > MAX_ANALYSIS_WINDOW_DURATION_MS) {
    warnings.push("Only the selected 90-second attempt window will be analyzed. The rest stays in the source video.");
  }

  let quality: CaptureQualityReport | null = null;
  let motion: OnDeviceVideoEvidence | null = null;
  let pose: OnDevicePoseEvidence | null = null;
  if (errors.length === 0) {
    try {
      quality = await analyzeVideoQuality(previewUrl, 6, { startMs: analysisStartMs, endMs: analysisEndMs });
      warnings.push(...quality.warnings);
    } catch {
      warnings.push("This phone could not finish the light and detail check. Keep the wall bright and the phone fixed.");
    }
    try {
      motion = await analyzeBrowserVideoEvidence(file, { startMs: analysisStartMs, endMs: analysisEndMs });
    } catch {
      // The abstention below gives the user one consistent recovery path.
    }
    if (!motion || motion.status === "abstained") warnings.push(motion?.abstention.message || "Quick movement preview is unavailable. Cloud analysis will still inspect the uploaded clip.");
    if (motion?.status === "completed") {
      try {
        const priorityTimestampsMs = [
          motion.keyMoments.firstMovementMs,
          motion.keyMoments.peakMotionMs,
          motion.keyMoments.longestStall?.startMs,
          motion.keyMoments.longestStall?.endMs,
          ...motion.phases.flatMap((phase) => [phase.startMs, phase.endMs]),
        ].filter((value): value is number => typeof value === "number");
        pose = await analyzeBrowserPose(file, { priorityTimestampsMs, startMs: analysisStartMs, endMs: analysisEndMs });
      } catch {
        // Pose is optional evidence; movement timing can still produce a useful comparison.
      }
      if (!pose || pose.status === "abstained") {
        warnings.push(pose?.abstention.message || "Body position could not be read reliably. The review will use movement timing instead.");
      }
    }
  }

  return { file, source, duration, analysisStartMs, analysisEndMs, width, height, previewUrl, errors, warnings, quality, motion, pose };
}

function fileFingerprint(file: File) {
  return `${file.name}:${file.size}:${file.lastModified}`;
}

function draftFingerprint(draft: StoredClip) {
  return `${draft.name}:${draft.size}:${draft.lastModified}`;
}

function clipFingerprint(clip: Clip) {
  return fileFingerprint(clip.file);
}

function ClipCard({
  slot,
  title,
  description,
  clip,
  busy,
  disabled,
  onFile,
  onRemove,
  onWindowChange,
}: {
  slot: Slot;
  title: string;
  description: string;
  clip: Clip | null;
  busy: boolean;
  disabled: boolean;
  onFile: (slot: Slot, file: File, source: Clip["source"]) => void;
  onRemove: (slot: Slot) => void;
  onWindowChange: (slot: Slot, startMs: number, endMs: number) => void;
}) {
  const cameraRef = useRef<HTMLInputElement>(null);
  const libraryRef = useRef<HTMLInputElement>(null);
  const [windowStartMs, setWindowStartMs] = useState(clip?.analysisStartMs ?? 0);
  const [windowEndMs, setWindowEndMs] = useState(clip?.analysisEndMs ?? 0);

  const selectFile = (event: ChangeEvent<HTMLInputElement>, source: Clip["source"]) => {
    const file = event.target.files?.[0];
    if (file) onFile(slot, file, source);
    event.target.value = "";
  };

  return (
    <section className={`${styles.clipCard} ${clip && !clip.errors.length ? styles.clipReady : ""}`} aria-labelledby={`${slot}-title`}>
      <div className={styles.clipHeading}>
        <span className={styles.clipNumber}>{slot === "failed" ? "01" : "02"}</span>
        <div>
          <h2 id={`${slot}-title`}>{title}</h2>
          <p>{description}</p>
        </div>
        <span className={styles.statusPill} data-ready={Boolean(clip && !clip.errors.length)}>
          {busy ? "Checking" : clip && !clip.errors.length ? "Ready" : "Needed"}
        </span>
      </div>

      {clip ? (
        <div className={styles.clipBody}>
          <video className={styles.preview} src={clip.previewUrl} controls playsInline preload="metadata" aria-label={`${title} preview`} />
          <div className={styles.fileDetails}>
            <div>
              <strong>{clip.file.name}</strong>
              <span>{formatDuration(clip.duration)} / {formatBytes(clip.file.size)}</span>
            </div>
            <button type="button" onClick={() => onRemove(slot)} className={styles.textButton} disabled={disabled}>Remove</button>
          </div>
          {clip.duration !== null && clip.duration * 1000 > MAX_ANALYSIS_WINDOW_DURATION_MS && (
            <section className={styles.windowSelector} aria-label={`${title} analysis window`}>
              <div>
                <strong>Attempt window</strong>
                <span>{formatDuration(windowStartMs / 1000)}–{formatDuration(windowEndMs / 1000)} · {formatDuration((windowEndMs - windowStartMs) / 1000)} analyzed</span>
              </div>
              <label>
                Start
                <input
                  type="range"
                  min={0}
                  max={Math.max(0, Math.round(clip.duration * 1000) - MIN_ANALYSIS_WINDOW_DURATION_MS)}
                  step={500}
                  value={windowStartMs}
                  disabled={disabled}
                  onChange={(event) => {
                    const nextStart = Number(event.target.value);
                    setWindowStartMs(nextStart);
                    setWindowEndMs((current) => Math.min(
                      Math.round(clip.duration! * 1000),
                      Math.max(nextStart + MIN_ANALYSIS_WINDOW_DURATION_MS, Math.min(current, nextStart + MAX_ANALYSIS_WINDOW_DURATION_MS)),
                    ));
                  }}
                />
              </label>
              <label>
                End
                <input
                  type="range"
                  min={Math.min(Math.round(clip.duration * 1000), windowStartMs + MIN_ANALYSIS_WINDOW_DURATION_MS)}
                  max={Math.min(Math.round(clip.duration * 1000), windowStartMs + MAX_ANALYSIS_WINDOW_DURATION_MS)}
                  step={500}
                  value={windowEndMs}
                  disabled={disabled}
                  onChange={(event) => setWindowEndMs(Number(event.target.value))}
                />
              </label>
              <button
                type="button"
                disabled={disabled || (windowStartMs === clip.analysisStartMs && windowEndMs === clip.analysisEndMs)}
                onClick={() => onWindowChange(slot, windowStartMs, windowEndMs)}
              >Analyze this section</button>
            </section>
          )}
          {clip.errors.length > 0 && <ul className={styles.errorList} role="alert">{clip.errors.map((error) => <li key={error}>{error}</li>)}</ul>}
          {clip.warnings.length > 0 && <ul className={styles.warningList}>{clip.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>}
          {clip.quality && (
            <div className={styles.qualitySummary} data-rating={clip.quality.rating}>
              <span><b>{Math.round(clip.quality.mean_brightness * 100)}%</b> light</span>
              <span><b>{Math.round(clip.quality.detail_score * 100)}%</b> detail</span>
              <span><b>{clip.quality.sample_count}</b> sampled frames</span>
            </div>
          )}
          {clip.motion?.status === "completed" && (
            <div className={styles.qualitySummary}>
              <span><b>{clip.motion.sampleCount}</b> motion samples</span>
              <span><b>{clip.motion.phases.filter((phase) => phase.kind === "movement").length}</b> movement windows</span>
              <span><b>{clip.motion.phases.filter((phase) => phase.kind === "stall").length}</b> still windows</span>
            </div>
          )}
          {clip.pose?.status === "completed" && (
            <div className={styles.qualitySummary}>
              <span><b>{clip.pose.usable_frame_count}</b> pose frames</span>
              <span><b>{Math.round(clip.pose.coverage * 100)}%</b> visible joints</span>
              <span><b>2D</b> body shape</span>
            </div>
          )}
          <p className={styles.saveState}>{clip.saved ? "File details saved locally; the video stays only in this open page" : "The video stays only while this page remains open"}</p>
        </div>
      ) : (
        <div className={styles.emptyClip}>
          <div className={styles.frameGuide} aria-hidden="true"><span>Keep climber + holds in frame</span></div>
        </div>
      )}

      <div className={styles.clipActions}>
        <button type="button" className={styles.recordButton} onClick={() => cameraRef.current?.click()} disabled={disabled}>
          {clip ? "Record again" : "Record with rear camera"}
        </button>
        <button type="button" className={styles.chooseButton} onClick={() => libraryRef.current?.click()} disabled={disabled}>
          {clip ? "Choose another" : "Choose from phone"}
        </button>
      </div>
      <input ref={cameraRef} className={styles.hiddenInput} type="file" accept="video/*" capture="environment" onChange={(event) => selectFile(event, "camera")} />
      <input ref={libraryRef} className={styles.hiddenInput} type="file" accept="video/*,.mov,.m4v" onChange={(event) => selectFile(event, "library")} />
    </section>
  );
}

export function AnalyzeCapture({ liveRecordingOverlayEnabled = false }: { liveRecordingOverlayEnabled?: boolean }) {
  const [mode, setMode] = useState<"standalone" | "comparison">("standalone");
  const [failed, setFailed] = useState<Clip | null>(null);
  const [reference, setReference] = useState<Clip | null>(null);
  const [pendingInspections, setPendingInspections] = useState<Record<Slot, number>>({ failed: 0, reference: 0 });
  const [restoring, setRestoring] = useState(true);
  const [analysisStage, setAnalysisStage] = useState<"idle" | "creating" | "uploading" | "finalizing" | "error">("idle");
  const [uploadPercent, setUploadPercent] = useState(0);
  const [analysisError, setAnalysisError] = useState("");
  const [online, setOnline] = useState(true);
  const [expectedDrafts, setExpectedDrafts] = useState<StoredClip[]>([]);
  const [routeMap, setRouteMap] = useState<ConfirmedRouteMap | null>(null);
  const [wallSample, setWallSample] = useState<File | null>(null);
  const [draftMessage, setDraftMessage] = useState("Videos stay in memory only until analysis starts.");
  const clipsRef = useRef<{ failed: Clip | null; reference: Clip | null }>({ failed: null, reference: null });
  const inspectionQueueRef = useRef<Promise<void>>(Promise.resolve());
  const transferActiveRef = useRef(false);
  const autoStartRef = useRef(false);
  const startAnalysisRef = useRef<() => Promise<void>>(async () => undefined);
  const [autoStartVersion, setAutoStartVersion] = useState(0);
  const handleRouteMap = useCallback((map: ConfirmedRouteMap | null) => setRouteMap(map), []);

  useEffect(() => {
    clipsRef.current = { failed, reference };
  }, [failed, reference]);

  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    const guardActiveTransfer = (event: BeforeUnloadEvent) => {
      if (!transferActiveRef.current) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    window.addEventListener("beforeunload", guardActiveTransfer);

    let mounted = true;
    queueMicrotask(() => {
      if (!mounted) return;
      setOnline(navigator.onLine);
      const drafts = readDrafts();
      setExpectedDrafts(drafts);
      if (drafts.length) setDraftMessage("Draft details found. Reselect the same files to safely resume; videos were not stored in the browser.");
      setRestoring(false);
    });

    return () => {
      mounted = false;
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("beforeunload", guardActiveTransfer);
      const current = clipsRef.current;
      if (current.failed) URL.revokeObjectURL(current.failed.previewUrl);
      if (current.reference) URL.revokeObjectURL(current.reference.previewUrl);
    };
  }, []);

  const setSlot = (slot: Slot, next: Clip | null) => {
    const current = clipsRef.current[slot];
    if (current && current.previewUrl !== next?.previewUrl) URL.revokeObjectURL(current.previewUrl);
    clipsRef.current = { ...clipsRef.current, [slot]: next };
    if (slot === "failed") setFailed(next);
    else setReference(next);
    if (!wallSample) setRouteMap(null);
  };

  const handleFile = async (slot: Slot, file: File, source: Clip["source"]) => {
    if (transferActiveRef.current) return;
    setAnalysisError("");
    setPendingInspections((current) => ({ ...current, [slot]: current[slot] + 1 }));
    const inspection = inspectionQueueRef.current.catch(() => undefined).then(async () => {
      const inspected = await inspectClip(file, source);
      const expected = readDrafts().find((draft) => draft.slot === slot);
      if (expected && draftFingerprint(expected) !== fileFingerprint(file)) {
        inspected.warnings.push(`This is not the saved ${slot === "failed" ? "attempt" : "reference"} (${expected.name}). It will replace those draft details.`);
      }
      const saved = inspected.errors.length === 0 ? storeDraft(slot, file) : false;
      if (inspected.errors.length) deleteDraft(slot);
      setSlot(slot, { ...inspected, saved });
      setExpectedDrafts(readDrafts());
      setDraftMessage(saved ? "Only file details were saved. If this tab closes, reselect the same videos to resume." : "This clip is available for this open page only.");
    });
    inspectionQueueRef.current = inspection.then(() => undefined, () => undefined);
    try {
      await inspection;
    } catch {
      setAnalysisError("This phone could not finish reading that clip. Choose it again or export it as MP4.");
    } finally {
      setPendingInspections((current) => ({ ...current, [slot]: Math.max(0, current[slot] - 1) }));
    }
  };

  const handleRemove = (slot: Slot) => {
    if (transferActiveRef.current) return;
    setSlot(slot, null);
    deleteDraft(slot);
    setExpectedDrafts(readDrafts());
  };

  const handleWindowChange = async (slot: Slot, startMs: number, endMs: number) => {
    if (transferActiveRef.current) return;
    const current = clipsRef.current[slot];
    if (!current) return;
    setAnalysisError("");
    setPendingInspections((value) => ({ ...value, [slot]: value[slot] + 1 }));
    try {
      const inspected = await inspectClip(current.file, current.source, { startMs, endMs }, current.previewUrl);
      setSlot(slot, { ...inspected, saved: current.saved });
    } catch {
      setAnalysisError("This phone could not read that part of the video. Choose a different attempt window.");
    } finally {
      setPendingInspections((value) => ({ ...value, [slot]: Math.max(0, value[slot] - 1) }));
    }
  };

  const handleClear = async () => {
    if (transferActiveRef.current) return;
    setSlot("failed", null);
    setSlot("reference", null);
    setWallSample(null);
    setRouteMap(null);
    deleteDraft();
    localStorage.removeItem(PENDING_JOB_KEY);
    sessionStorage.removeItem("sendsei:analysis-handoff");
    setExpectedDrafts([]);
    setDraftMessage("Local draft cleared.");
  };

  const duplicate = Boolean(mode === "comparison" && failed && reference && clipFingerprint(failed) === clipFingerprint(reference));
  const inspecting = pendingInspections.failed + pendingInspections.reference > 0;
  const ready = Boolean(failed && !failed.errors.length && routeMap && !duplicate && !inspecting
    && (mode === "standalone" || (reference && !reference.errors.length)));

  const startAnalysis = useCallback(async () => {
    if (!failed || !routeMap || !ready || transferActiveRef.current) return;
    transferActiveRef.current = true;
    setAnalysisError("");
    setUploadPercent(0);

    const toMetadata = (clip: Clip): ClipUploadMetadata => ({
      file_name: clip.file.name,
      last_modified_ms: clip.file.lastModified,
      size_bytes: clip.file.size,
      mime_type: normalizedMimeType(clip.file),
      duration_ms: Math.round((clip.duration ?? 0) * 1000),
      width_px: clip.width ?? 0,
      height_px: clip.height ?? 0,
      rotation_degrees: 0,
    });

    let sessionId = sessionStorage.getItem("sendsei:session-id");
    if (!sessionId) {
      sessionId = typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `phone-${Date.now()}-${Math.random().toString(16).slice(2)}`;
      sessionStorage.setItem("sendsei:session-id", sessionId);
    }

    try {
      const job = await createAnalysisJob(sessionId, {
        failed: { file: failed.file, metadata: toMetadata(failed), analysisWindow: { start_ms: failed.analysisStartMs, end_ms: failed.analysisEndMs }, source: failed.source, quality: failed.quality, motion: failed.motion, pose: failed.pose },
        ...(mode === "comparison" && reference ? { reference: { file: reference.file, metadata: toMetadata(reference), analysisWindow: { start_ms: reference.analysisStartMs, end_ms: reference.analysisEndMs }, source: reference.source, quality: reference.quality, motion: reference.motion, pose: reference.pose } } : {}),
      }, routeMap, (stage, percent) => {
        setAnalysisStage(stage);
        if (typeof percent === "number") setUploadPercent(percent);
      }, (createdJob) => {
        localStorage.setItem(PENDING_JOB_KEY, JSON.stringify({
          job_id: createdJob.job_id,
          session_id: sessionId,
          createdAt: new Date().toISOString(),
          upload_ids: {
            failed: createdJob.upload_targets.failed.asset_id,
            ...(createdJob.upload_targets.reference ? { reference: createdJob.upload_targets.reference.asset_id } : {}),
          },
          clips: {
            failed: fileFingerprint(failed.file),
            ...(mode === "comparison" && reference ? { reference: fileFingerprint(reference.file) } : {}),
          },
        }));
      });

      sessionStorage.setItem("sendsei:analysis-handoff", JSON.stringify({
        version: 1,
        job_id: job.job_id,
        session_id: sessionId,
        source: DRAFT_KEY,
        createdAt: new Date().toISOString(),
      }));
      localStorage.removeItem(PENDING_JOB_KEY);
      transferActiveRef.current = false;
      window.location.assign(`/analyze/status?job_id=${encodeURIComponent(job.job_id)}`);
    } catch (error) {
      transferActiveRef.current = false;
      setAnalysisStage("error");
      setAnalysisError(error instanceof Error ? error.message : "Analysis could not start. Your draft is still safe on this device.");
    }
  }, [failed, mode, ready, reference, routeMap]);
  const starting = analysisStage === "creating" || analysisStage === "uploading" || analysisStage === "finalizing";

  useEffect(() => {
    startAnalysisRef.current = startAnalysis;
  }, [startAnalysis]);

  useEffect(() => {
    if (!autoStartRef.current || !ready || inspecting || starting || !online) return;
    autoStartRef.current = false;
    void startAnalysisRef.current();
  }, [autoStartVersion, ready, inspecting, starting, online]);
  const actionLabel = analysisStage === "creating"
    ? "Starting analysis..."
    : analysisStage === "uploading"
      ? `Uploading ${mode === "comparison" ? "both clips" : "attempt"}… ${uploadPercent}%`
      : analysisStage === "finalizing"
        ? mode === "comparison" ? "Preparing comparison..." : "Preparing game review..."
        : analysisStage === "error"
          ? "Retry analysis"
          : "Start analysis";

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <Link className={styles.brand} href="/" aria-label="Sendsei home" aria-disabled={starting} onClick={(event) => { if (transferActiveRef.current) event.preventDefault(); }}><span>S</span> Sendsei</Link>
        <div className={styles.connection}><i data-online={online} />{online ? "Online" : "Offline draft"}</div>
      </header>

      <div className={styles.shell}>
        <nav className={styles.progress} aria-label="Analysis steps">
          <span data-current="true"><b>1</b> Capture</span>
          <span><b>2</b> Map candidates</span>
          <span><b>3</b> Get cue</span>
        </nav>

        <section className={styles.intro}>
          <p className={styles.eyebrow}>Phone-first game review</p>
          <h1>Film at the wall.<br />Review on your phone.</h1>
          <p>Analyze one attempt on its own, or add a successful send for a direct comparison. Nothing leaves this device until you start.</p>
        </section>

        <section className={styles.modePicker} aria-label="Analysis type">
          <button type="button" data-active={mode === "standalone"} onClick={() => { setMode("standalone"); if (!wallSample) setRouteMap(null); }} disabled={starting}>
            <strong>Game review</strong><span>One attempt · no successful send needed</span>
          </button>
          <button type="button" data-active={mode === "comparison"} onClick={() => { setMode("comparison"); if (!wallSample) setRouteMap(null); }} disabled={starting}>
            <strong>Compare sends</strong><span>Attempt + successful reference</span>
          </button>
        </section>

        <aside className={styles.cameraGuide} aria-label="Camera setup guidance">
          <strong>Set the phone down first</strong>
          <div><span>1</span><p><b>Show the whole wall</b>Keep every hand, foot, and route hold visible.</p></div>
          <div><span>2</span><p><b>Use one angle</b>Do not move the phone between attempts.</p></div>
          <div><span>3</span><p><b>Select the attempt</b>Long video is fine; choose up to 90 seconds for move-by-move analysis.</p></div>
        </aside>

        {liveRecordingOverlayEnabled && <CameraSetupCheck
          target={mode === "comparison" && failed ? "reference" : "failed"}
          routeMap={routeMap}
          disabled={inspecting || starting}
          onRecorded={(slot, file) => {
            autoStartRef.current = mode === "standalone" || slot === "reference";
            setAutoStartVersion((value) => value + 1);
            void handleFile(slot, file, "camera");
          }}
          onWallSample={(file) => { setWallSample(file); setRouteMap(null); }}
        />}

        {wallSample && (
          <RouteColorLock
            key={`wall:${fileFingerprint(wallSample)}`}
            failedFile={wallSample}
            disabled={inspecting || starting}
            onChange={handleRouteMap}
          />
        )}

        <div className={styles.clipStack} aria-busy={restoring || inspecting}>
          {restoring && <p className={styles.restoring}>Checking this phone for saved file details...</p>}
          {inspecting && <p className={styles.restoring} role="status">Reading visible movement and body position one clip at a time. Keep this page open for a moment.</p>}
          {!restoring && expectedDrafts.length > 0 && !failed && !reference && (
            <p className={styles.restoring}>Resume safely by reselecting: {expectedDrafts.map((draft) => draft.name).join(" and ")}.</p>
          )}
          <ClipCard key={`failed:${failed?.previewUrl ?? "empty"}:${failed?.analysisStartMs ?? 0}:${failed?.analysisEndMs ?? 0}`} slot="failed" title="Your attempt" description="The attempt you want to understand" clip={failed} busy={pendingInspections.failed > 0} disabled={inspecting || starting} onFile={handleFile} onRemove={handleRemove} onWindowChange={handleWindowChange} />
          {mode === "comparison" && <ClipCard key={`reference:${reference?.previewUrl ?? "empty"}:${reference?.analysisStartMs ?? 0}:${reference?.analysisEndMs ?? 0}`} slot="reference" title="Reference send" description="A successful attempt on the same route" clip={reference} busy={pendingInspections.reference > 0} disabled={inspecting || starting} onFile={handleFile} onRemove={handleRemove} onWindowChange={handleWindowChange} />}
        </div>

        {!wallSample && failed && !failed.errors.length && (mode === "standalone" || (reference && !reference.errors.length)) && (
          <RouteColorLock
            key={`${mode}:${fileFingerprint(failed.file)}:${reference ? fileFingerprint(reference.file) : "none"}`}
            failedFile={failed.file}
            failedPose={failed.pose}
            {...(mode === "comparison" && reference ? { referenceFile: reference.file } : {})}
            {...(mode === "comparison" && reference ? { referencePose: reference.pose } : {})}
            disabled={inspecting || starting}
            onChange={handleRouteMap}
          />
        )}

        {duplicate && <p className={styles.duplicateWarning} role="alert">These appear to be the same file. Choose a different reference send.</p>}

        {analysisError && (
          <section className={styles.analysisError} role="alert">
            <strong>Analysis did not start</strong>
            <p>{analysisError}</p>
          </section>
        )}

        <section className={styles.privacyNote}>
          <div><strong>Private local draft</strong><p>{draftMessage}</p></div>
          {(failed || reference) && <button type="button" onClick={handleClear} disabled={inspecting || starting}>Clear both clips</button>}
        </section>
      </div>

      <div className={styles.bottomBar}>
        <div>
          <strong>{starting ? "Keep this page open" : ready ? mode === "comparison" ? "Both clips are ready" : "Your attempt is ready" : mode === "comparison" ? "Add two valid clips" : "Add one valid attempt"}</strong>
          <span>{analysisStage === "uploading" ? `${uploadPercent}% securely uploaded` : starting ? "Large phone videos can take a moment" : online ? mode === "comparison" ? "Candidate holds are compared after upload" : "Key moments and candidate transitions are reviewed after upload" : "Reconnect before starting analysis"}</span>
        </div>
        <button type="button" onClick={startAnalysis} disabled={!ready || !online || starting}>
          {actionLabel}
        </button>
      </div>
    </main>
  );
}
