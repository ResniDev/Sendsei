"use client";

import { useEffect, useRef, useState } from "react";
import type { CaptureQualityReport } from "@sendsei/contracts";
import { measureImageData, summarizeFrameMeasurements, type FrameMeasurements } from "@/lib/capture/quality-analyzer";
import {
  startLiveClimbingAnalysis,
  type LiveClimbingUpdate,
  type LivePoseSession,
} from "@/lib/analysis/live-climbing-analyzer";
import styles from "./analyze.module.css";

type CameraState = "idle" | "starting" | "running" | "blocked";

export function CameraSetupCheck() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);
  const samplesRef = useRef<FrameMeasurements[]>([]);
  const poseSessionRef = useRef<LivePoseSession | null>(null);
  const startGenerationRef = useRef(0);
  const [state, setState] = useState<CameraState>("idle");
  const [report, setReport] = useState<CaptureQualityReport | null>(null);
  const [livePose, setLivePose] = useState<LiveClimbingUpdate | null>(null);
  const [message, setMessage] = useState("Check the wall view before recording. This preview never leaves your phone.");

  const stopCamera = () => {
    startGenerationRef.current += 1;
    if (timerRef.current !== null) window.clearInterval(timerRef.current);
    timerRef.current = null;
    poseSessionRef.current?.stop();
    poseSessionRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    samplesRef.current = [];
    setLivePose(null);
    setState("idle");
  };

  useEffect(() => {
    const stopWhenHidden = () => {
      if (document.hidden && streamRef.current) stopCamera();
    };
    document.addEventListener("visibilitychange", stopWhenHidden);
    return () => {
      document.removeEventListener("visibilitychange", stopWhenHidden);
      if (timerRef.current !== null) window.clearInterval(timerRef.current);
      poseSessionRef.current?.stop();
      streamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  const startCamera = async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setState("blocked");
      setMessage("Live camera checks need a secure mobile browser. You can still record or choose clips below.");
      return;
    }

    const generation = ++startGenerationRef.current;
    setState("starting");
    setReport(null);
    setMessage("Opening the rear camera…");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
      });
      if (generation !== startGenerationRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;
      const video = videoRef.current;
      if (!video) throw new Error("preview unavailable");
      video.srcObject = stream;
      await video.play();
      setState("running");
      setMessage("Reading light and image detail live. Set the phone down and keep the wall in view.");

      const canvas = document.createElement("canvas");
      canvas.width = 160;
      canvas.height = 90;
      const context = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
      if (!context) throw new Error("camera check unavailable");

      timerRef.current = window.setInterval(() => {
        if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        const samples = [...samplesRef.current, measureImageData(context.getImageData(0, 0, canvas.width, canvas.height))].slice(-6);
        samplesRef.current = samples;
        if (samples.length >= 3) setReport(summarizeFrameMeasurements(samples));
      }, 500);

      try {
        const session = await startLiveClimbingAnalysis(video, setLivePose);
        if (generation !== startGenerationRef.current) session.stop();
        else poseSessionRef.current = session;
        setMessage("Reading light, body position, and movement live. These are projected 2D cues and stay on this phone.");
      } catch {
        setMessage("Light and detail are live. Body tracking is unavailable on this device, but clip analysis can still use movement timing.");
      }
    } catch {
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      setState("blocked");
      setMessage("Camera access was not available. You can still use your phone camera or library below.");
    }
  };

  const status = report?.rating === "good"
    ? "View looks ready"
    : report?.rating === "poor"
      ? "Adjust before filming"
      : report
        ? "One quick check"
        : state === "running"
          ? "Checking view…"
          : "Optional live check";

  return (
    <section className={styles.liveCheck} data-active={state === "running"}>
      <div className={styles.liveCheckHeading}>
        <div>
          <p>Live camera setup</p>
          <h2>{status}</h2>
        </div>
        <span data-rating={report?.rating ?? state}>{state === "running" ? "Live" : "Private"}</span>
      </div>

      <div className={styles.livePreview} hidden={state !== "running" && state !== "starting"}>
        <video ref={videoRef} autoPlay muted playsInline aria-label="Live rear-camera setup preview" />
        {livePose?.points.length ? <svg className={styles.liveSkeleton} viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">
          {([[1, 2], [1, 3], [3, 5], [2, 4], [4, 6], [1, 7], [2, 8], [7, 8], [7, 9], [9, 11], [8, 10], [10, 12]] as const).map(([first, second]) => {
            const start = livePose.points[first];
            const end = livePose.points[second];
            return start && end ? <line key={`${first}-${second}`} x1={start[0]} y1={start[1]} x2={end[0]} y2={end[1]} /> : null;
          })}
          {livePose.points.map((point, index) => point ? <circle key={index} cx={point[0]} cy={point[1]} r=".009" /> : null)}
        </svg> : null}
        <div aria-hidden="true"><span>Keep climber + holds inside</span></div>
      </div>

      <p className={styles.liveMessage} aria-live="polite">{message}</p>
      {report && (
        <div className={styles.qualitySummary} data-rating={report.rating}>
          <span><b>{Math.round(report.mean_brightness * 100)}%</b> light</span>
          <span><b>{Math.round(report.detail_score * 100)}%</b> detail</span>
          <span><b>{report.sample_count}</b> live frames</span>
        </div>
      )}
      {livePose && (
        <div className={styles.biomechanicsSummary} data-tracking={livePose.status === "tracking"}>
          <span><b>{Math.round(livePose.coverage * 100)}%</b> body coverage</span>
          <span><b>{livePose.inferenceMs || "—"} ms</b> pose latency</span>
          <span><b>{livePose.processingFps} fps</b> adaptive rate</span>
          <span><b>{livePose.metrics.torsoLeanDegrees === null ? "—" : `${Math.abs(Math.round(livePose.metrics.torsoLeanDegrees))}°`}</b> 2D torso lean</span>
        </div>
      )}
      {report?.warnings.length ? <ul className={styles.warningList}>{report.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul> : null}

      <button type="button" className={styles.liveButton} onClick={state === "running" ? stopCamera : startCamera} disabled={state === "starting"}>
        {state === "running" ? "Close live check" : state === "starting" ? "Opening camera…" : "Check rear camera live"}
      </button>
    </section>
  );
}
