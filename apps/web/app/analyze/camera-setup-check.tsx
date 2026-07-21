"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { CaptureQualityReport, ConfirmedRouteMap } from "@sendsei/contracts";
import { measureImageData, summarizeFrameMeasurements, type FrameMeasurements } from "@/lib/capture/quality-analyzer";
import { createCandidateContactTracker, type CandidateContact } from "@/lib/analysis/live-contact-analysis";
import { startLiveClimbingAnalysis, type LiveClimbingUpdate, type LivePoseSession } from "@/lib/analysis/live-climbing-analyzer";
import { createLiveAttemptDetector, type LiveAttemptPhase } from "@/lib/analysis/live-attempt-detector";
import styles from "./analyze.module.css";

type CameraState = "idle" | "starting" | "running" | "blocked";
type RecordingState = "idle" | "sampling_wall" | "recording";

function recorderMimeType() {
  if (typeof MediaRecorder === "undefined") return "";
  return ["video/mp4;codecs=avc1.42E01E", "video/mp4", "video/webm;codecs=vp8", "video/webm"]
    .find((type) => MediaRecorder.isTypeSupported(type)) ?? "";
}

export function CameraSetupCheck({ target, routeMap, disabled, onRecorded, onWallSample }: {
  target: "failed" | "reference";
  routeMap: ConfirmedRouteMap | null;
  disabled: boolean;
  onRecorded: (target: "failed" | "reference", file: File) => void;
  onWallSample: (file: File) => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordingRef = useRef(false);
  const recordTimerRef = useRef<number | null>(null);
  const samplesRef = useRef<FrameMeasurements[]>([]);
  const poseSessionRef = useRef<LivePoseSession | null>(null);
  const contactTrackerRef = useRef(createCandidateContactTracker());
  const routeMapRef = useRef(routeMap);
  const startGenerationRef = useRef(0);
  const attemptDetectorRef = useRef(createLiveAttemptDetector());
  const [state, setState] = useState<CameraState>("idle");
  const [recording, setRecording] = useState<RecordingState>("idle");
  const [elapsed, setElapsed] = useState(0);
  const [report, setReport] = useState<CaptureQualityReport | null>(null);
  const [livePose, setLivePose] = useState<LiveClimbingUpdate | null>(null);
  const [contacts, setContacts] = useState<CandidateContact[]>([]);
  const [attemptPhase, setAttemptPhase] = useState<LiveAttemptPhase>("waiting");
  const [message, setMessage] = useState("Open the rear camera, capture a clear wall map, then record without leaving this page.");
  const supported =
    typeof window !== "undefined" &&
    typeof navigator.mediaDevices?.getUserMedia === "function" &&
    Boolean(recorderMimeType());
  const activeHolds = useMemo(() => new Set(contacts.map((contact) => contact.holdId)), [contacts]);

  useEffect(() => { routeMapRef.current = routeMap; }, [routeMap]);

  const stopCamera = () => {
    startGenerationRef.current += 1;
    if (timerRef.current !== null) window.clearInterval(timerRef.current);
    if (recordTimerRef.current !== null) window.clearInterval(recordTimerRef.current);
    timerRef.current = null;
    recordTimerRef.current = null;
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
    recorderRef.current = null;
    recordingRef.current = false;
    poseSessionRef.current?.stop();
    poseSessionRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    samplesRef.current = [];
    setLivePose(null);
    setContacts([]);
    setRecording("idle");
    setAttemptPhase("waiting");
    setState("idle");
  };

  useEffect(() => () => stopCamera(), []);

  const startCamera = async () => {
    if (!supported) {
      setState("blocked");
      setMessage("In-page recording is unavailable here. Use Record with phone camera or Choose from phone below.");
      return;
    }
    const generation = ++startGenerationRef.current;
    setState("starting");
    setReport(null);
    setMessage("Opening the rear camera…");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } } });
      if (generation !== startGenerationRef.current) { stream.getTracks().forEach((track) => track.stop()); return; }
      streamRef.current = stream;
      const video = videoRef.current;
      if (!video) throw new Error("preview unavailable");
      video.srcObject = stream;
      await video.play();
      setState("running");
      setMessage("Set the phone down. First capture a clear wall map with no climber blocking the holds.");
      const canvas = document.createElement("canvas");
      canvas.width = 160; canvas.height = 90;
      const context = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
      if (context) timerRef.current = window.setInterval(() => {
        if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        const samples = [...samplesRef.current, measureImageData(context.getImageData(0, 0, canvas.width, canvas.height))].slice(-6);
        samplesRef.current = samples;
        if (samples.length >= 3) setReport(summarizeFrameMeasurements(samples));
      }, 500);
      try {
        poseSessionRef.current = await startLiveClimbingAnalysis(video, (update) => {
          setLivePose(update);
          const activeRoute = routeMapRef.current;
          const nextContacts = activeRoute ? contactTrackerRef.current(update.points, activeRoute, update.timestampMs) : [];
          setContacts(nextContacts);
          if (recordingRef.current) {
            const detection = attemptDetectorRef.current.observe(update, nextContacts.length);
            setAttemptPhase(detection.phase);
            if (detection.phase === "possible_fall") {
              setMessage("Possible fall detected. If you recover, recording continues automatically.");
            } else if (detection.phase === "finished" && recorderRef.current?.state === "recording") {
              setMessage("Fall detected. Finishing the recording and preparing the attempt for review.");
              recorderRef.current.stop();
            }
          }
        });
      } catch { setMessage("Recording is ready. The advisory overlay is unavailable, so use the framing and lighting checks."); }
    } catch {
      setState("blocked");
      setMessage("Camera access was not available. Use your phone camera or library below.");
    }
  };

  const capture = (kind: Exclude<RecordingState, "idle">, durationMs?: number) => {
    const stream = streamRef.current;
    const mimeType = recorderMimeType();
    if (!stream || !mimeType) return;
    const chunks: Blob[] = [];
    const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: kind === "recording" ? 4_000_000 : 1_500_000 });
    recorderRef.current = recorder;
    recordingRef.current = kind === "recording";
    attemptDetectorRef.current.reset();
    setAttemptPhase("waiting");
    setRecording(kind);
    setElapsed(0);
    const started = performance.now();
    recordTimerRef.current = window.setInterval(() => {
      const seconds = Math.round((performance.now() - started) / 1_000);
      setElapsed(seconds);
      if (kind === "recording" && seconds >= 300 && recorder.state === "recording") recorder.stop();
    }, 250);
    recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
    recorder.onstop = () => {
      if (recordTimerRef.current !== null) window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
      recordingRef.current = false;
      setRecording("idle");
      const baseMime = mimeType.split(";", 1)[0];
      const extension = baseMime === "video/mp4" ? "mp4" : "webm";
      const file = new File(chunks, `${kind === "recording" ? target : "wall-map"}-${Date.now()}.${extension}`, { type: baseMime, lastModified: Date.now() });
      if (kind === "recording") { onRecorded(target, file); setMessage("Recording complete. Sendsei is checking the attempt, then upload and move-by-move analysis start automatically."); }
      else { onWallSample(file); setMessage("Wall map captured. Confirm the route color and holds below before recording."); }
    };
    recorder.start(2_000);
    if (durationMs) window.setTimeout(() => { if (recorder.state === "recording") recorder.stop(); }, durationMs);
  };

  const status = report?.rating === "good" ? "View looks ready" : report?.rating === "poor" ? "Adjust before filming" : state === "running" ? "Camera ready" : "In-page recorder";
  return <section className={styles.liveCheck} data-active={state === "running"}>
    <div className={styles.liveCheckHeading}><div><p>Live attempt capture</p><h2>{status}</h2></div><span data-rating={report?.rating ?? state}>{recording === "recording" ? `${elapsed}s · ${attemptPhase.replace("_", " ")}` : state === "running" ? "Live" : "Private"}</span></div>
    <div className={styles.livePreview} hidden={state !== "running" && state !== "starting"}>
      <video ref={videoRef} autoPlay muted playsInline aria-label="Live rear-camera recorder" />
      <svg className={styles.liveSkeleton} viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">
        {routeMap?.holds.map((hold) => <polygon key={hold.id} points={hold.polygon.map(([x,y]) => `${x},${y}`).join(" ")} data-contact={activeHolds.has(hold.id)} />)}
        {livePose && ([[1,2],[1,3],[3,5],[2,4],[4,6],[1,7],[2,8],[7,8],[7,9],[9,11],[8,10],[10,12]] as const).map(([a,b]) => livePose.points[a] && livePose.points[b] ? <line key={`${a}-${b}`} x1={livePose.points[a]![0]} y1={livePose.points[a]![1]} x2={livePose.points[b]![0]} y2={livePose.points[b]![1]} /> : null)}
        {livePose?.points.map((point, index) => point ? <circle key={index} cx={point[0]} cy={point[1]} r=".009" /> : null)}
        {livePose?.metrics.projectedCenter ? <circle className={styles.projectedCenter} cx={livePose.metrics.projectedCenter.x} cy={livePose.metrics.projectedCenter.y} r=".025" /> : null}
      </svg>
      <div aria-hidden="true"><span>{contacts.length ? `${contacts.length} candidate contact${contacts.length === 1 ? "" : "s"}` : "Projected body center · candidates only"}</span></div>
    </div>
    <p className={styles.liveMessage} aria-live="polite">{message}</p>
    {report && <div className={styles.qualitySummary} data-rating={report.rating}><span><b>{Math.round(report.mean_brightness*100)}%</b> light</span><span><b>{Math.round(report.detail_score*100)}%</b> detail</span><span><b>{report.sample_count}</b> live frames</span></div>}
    {livePose && <div className={styles.biomechanicsSummary} data-tracking={livePose.status === "tracking"}><span><b>{Math.round(livePose.coverage*100)}%</b> body coverage</span><span><b>{livePose.inferenceMs || "—"} ms</b> worker latency</span><span><b>{livePose.processingFps} fps</b> adaptive rate</span><span><b>{contacts.length}</b> candidate contacts</span></div>}
    <div className={styles.liveControls}>
      {state !== "running" ? <button type="button" className={styles.liveButton} onClick={startCamera} disabled={disabled || state === "starting"}>{state === "starting" ? "Opening camera…" : "Open in-page recorder"}</button> : <>
        <button type="button" className={styles.liveButton} onClick={() => capture("sampling_wall", 1200)} disabled={disabled || recording !== "idle"}>Capture wall map</button>
        <button type="button" className={styles.liveRecordButton} onClick={() => recording === "recording" ? recorderRef.current?.stop() : capture("recording")} disabled={disabled || recording === "sampling_wall" || (!routeMap && recording !== "recording")}>{recording === "recording" ? `Finish climb · ${elapsed}s` : `Record ${target === "failed" ? "attempt" : "reference"}`}</button>
        <button type="button" className={styles.liveButton} onClick={stopCamera} disabled={recording !== "idle"}>Close</button>
      </>}
    </div>
  </section>;
}
