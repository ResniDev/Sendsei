"use client";

import type { AttemptKind, CvEvidence, LandmarkFrame, Phase, Point, Review } from "@sendsei/contracts";
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { alignedTime } from "@/lib/analysis/timeline-alignment";
import { projectedCenterOfMass, type Point2D } from "@/lib/analysis/pose-biomechanics";
import type { PoseLandmarkName } from "@/lib/analysis/pose-evidence";
import { buildMoveAnalysis } from "@/lib/analysis/review-move-analysis";

const LIMB_LINES: [string, string][] = [
  ["head", "left_shoulder"],
  ["head", "right_shoulder"],
  ["left_shoulder", "right_shoulder"],
  ["left_shoulder", "left_elbow"],
  ["left_elbow", "left_hand"],
  ["right_shoulder", "right_elbow"],
  ["right_elbow", "right_hand"],
  ["left_shoulder", "left_hip"],
  ["right_shoulder", "right_hip"],
  ["left_hip", "right_hip"],
  ["left_hip", "left_knee"],
  ["left_knee", "left_foot"],
  ["right_hip", "right_knee"],
  ["right_knee", "right_foot"],
];

function formatTime(ms: number) {
  return `${Math.floor(ms / 60_000)}:${String(Math.floor((ms % 60_000) / 1000)).padStart(2, "0")}`;
}

function formatMetricValue(value: number, unit: string) {
  if (unit === "ms") return `${Math.round(value)} ms`;
  if (unit === "degrees") return `${value.toFixed(1)}°`;
  if (unit === "ratio") return value.toFixed(2);
  return value.toFixed(3);
}

function findPhase(phases: Phase[], time: number) {
  return phases.find((phase) => time >= phase.start_ms && time < phase.end_ms) ?? phases.at(-1)!;
}

function nearestFrame(phase: Phase, time: number): LandmarkFrame | null {
  return phase.landmarks.reduce<LandmarkFrame | null>((nearest, frame) =>
    !nearest || Math.abs(frame.time_ms - time) < Math.abs(nearest.time_ms - time) ? frame : nearest, null);
}

function playableVideoUrl(value: string) {
  return /^(https?:\/\/|\/|blob:)/.test(value);
}

function visiblePoint(point: Point | undefined): point is Point {
  return Boolean(point && (point.visibility === undefined || point.visibility >= 0.35));
}

function ReviewStage({
  kind,
  phase,
  holds,
  graph,
  time,
  videoUrl,
  videoRef,
  onTimeUpdate,
  onEnded,
  standalone = false,
}: {
  kind: AttemptKind;
  phase: Phase;
  holds: CvEvidence["route"]["holds"];
  graph?: CvEvidence["route"]["graph"];
  time: number;
  videoUrl: string;
  videoRef: RefObject<HTMLVideoElement | null>;
  onTimeUpdate?: () => void;
  onEnded?: () => void;
  standalone?: boolean;
}) {
  const frame = nearestFrame(phase, time);
  const points = frame?.points ?? {};
  const massCenter = projectedCenterOfMass(points as Partial<Record<PoseLandmarkName, Point2D>>);
  const contactCenters = phase.contacts.flatMap((contact) => {
    const hold = holds.find((candidate) => candidate.id === contact.hold_id);
    if (!hold?.polygon.length) return [];
    return [{
      x: hold.polygon.reduce((total, point) => total + point[0], 0) / hold.polygon.length,
      y: hold.polygon.reduce((total, point) => total + point[1], 0) / hold.polygon.length,
    }];
  });
  const supportBounds = contactCenters.length >= 2 ? {
    minX: Math.min(...contactCenters.map((point) => point.x)),
    maxX: Math.max(...contactCenters.map((point) => point.x)),
    centerX: (Math.min(...contactCenters.map((point) => point.x)) + Math.max(...contactCenters.map((point) => point.x))) / 2,
  } : null;
  const hasVideo = playableVideoUrl(videoUrl);
  const suggestedPairs = graph?.suggested.hold_ids.slice(1).map((to, index) => ({ from: graph.suggested.hold_ids[index], to })) ?? [];
  const graphNodes = new Map(graph?.nodes.map((node) => [node.hold_id, node.centroid]) ?? []);

  return (
    <article className={`review-stage ${kind}`}>
      <div className="stage-label">
        <span>{kind === "failed" ? standalone ? "Your attempt" : "Failed attempt" : "Reference send"}</span>
        <time>{formatTime(time)}</time>
      </div>
      <div className="video-surface">
        {hasVideo ? (
          <video
            ref={videoRef}
            src={videoUrl}
            muted
            playsInline
            preload="metadata"
            onTimeUpdate={onTimeUpdate}
            onEnded={onEnded}
            aria-label={`${kind} attempt video`}
          />
        ) : <div className="stage-grid" />}
        <svg viewBox="0 0 1000 700" preserveAspectRatio="none" aria-label={`${kind} pose and hold overlay`}>
          {suggestedPairs.map((edge) => {
            const from = graphNodes.get(edge.from);
            const to = graphNodes.get(edge.to);
            return from && to ? <line key={`${edge.from}-${edge.to}`} x1={from[0] * 1000} y1={from[1] * 700} x2={to[0] * 1000} y2={to[1] * 700} className="suggested-route-line" /> : null;
          })}
          {holds.map((hold) => (
            <polygon
              key={hold.id}
              points={hold.polygon.map(([x, y]) => `${x * 1000},${y * 700}`).join(" ")}
              className={`route-hold role-${hold.role}`}
            />
          ))}
          {LIMB_LINES.map(([from, to]) => visiblePoint(points[from]) && visiblePoint(points[to]) ? (
            <line
              key={`${from}-${to}`}
              x1={points[from].x * 1000}
              y1={points[from].y * 700}
              x2={points[to].x * 1000}
              y2={points[to].y * 700}
              className="skeleton-line"
            />
          ) : null)}
          {Object.entries(points).map(([id, point]) => visiblePoint(point) ? (
            <circle key={id} cx={point.x * 1000} cy={point.y * 700} r="8" className="skeleton-point" />
          ) : null)}
          {massCenter && supportBounds && <>
            <line x1={supportBounds.minX * 1000} y1={massCenter.y * 700} x2={supportBounds.maxX * 1000} y2={massCenter.y * 700} className="support-span-line" />
            <line x1={supportBounds.centerX * 1000} y1={massCenter.y * 700} x2={massCenter.x * 1000} y2={massCenter.y * 700} className="moment-arm-line" />
            <circle cx={massCenter.x * 1000} cy={massCenter.y * 700} r="13" className="mass-center-point" />
          </>}
        </svg>
        {!hasVideo && <span className="fixture-badge">Sample visualization · no source video</span>}
        {hasVideo && !frame && <span className="fixture-badge">Pose unavailable at this moment</span>}
      </div>
    </article>
  );
}

export function ReviewExperience({ evidence, review }: { evidence: CvEvidence; review: Review }) {
  const duration = evidence.attempts.failed.duration_ms;
  const reference = evidence.attempts.reference;
  const standalone = review.analysis_mode === "standalone" || !reference;
  const failedVideoRef = useRef<HTMLVideoElement>(null);
  const referenceVideoRef = useRef<HTMLVideoElement>(null);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const hasRealVideos = playableVideoUrl(evidence.attempts.failed.video_url)
    && (standalone || Boolean(reference && playableVideoUrl(reference.video_url)));
  const referenceTime = reference ? alignedTime(
    time,
    duration,
    reference.duration_ms,
    evidence.attempts.failed.phases,
    reference.phases,
  ) : time;

  useEffect(() => {
    if (!playing || hasRealVideos) return;
    const timer = window.setInterval(() => {
      setTime((current) => current >= duration ? 0 : Math.min(duration, current + 100));
    }, 100);
    return () => window.clearInterval(timer);
  }, [playing, duration, hasRealVideos]);

  useEffect(() => {
    if (!hasRealVideos) return;
    const failedVideo = failedVideoRef.current;
    const referenceVideo = referenceVideoRef.current;
    if (!failedVideo || (!standalone && !referenceVideo)) return;
    if (!playing) {
      failedVideo.pause();
      referenceVideo?.pause();
      return;
    }
    void Promise.allSettled([failedVideo.play(), ...(referenceVideo ? [referenceVideo.play()] : [])]).then((results) => {
      if (results.some((result) => result.status === "rejected")) setPlaying(false);
    });
  }, [hasRealVideos, playing, standalone]);

  const seek = useCallback((nextTime: number) => {
    const bounded = Math.min(duration, Math.max(0, nextTime));
    setTime(bounded);
    if (failedVideoRef.current) failedVideoRef.current.currentTime = bounded / 1000;
    const mapped = reference ? alignedTime(
      bounded,
      duration,
      reference.duration_ms,
      evidence.attempts.failed.phases,
      reference.phases,
    ) : bounded;
    if (referenceVideoRef.current) referenceVideoRef.current.currentTime = mapped / 1000;
  }, [duration, evidence, reference]);

  const syncFromFailedVideo = useCallback(() => {
    const failedVideo = failedVideoRef.current;
    const referenceVideo = referenceVideoRef.current;
    if (!failedVideo) return;
    const current = Math.min(duration, Math.round(failedVideo.currentTime * 1000));
    setTime(current);
    if (referenceVideo) {
      const mapped = reference ? alignedTime(
        current,
        duration,
        reference.duration_ms,
        evidence.attempts.failed.phases,
        reference.phases,
      ) / 1000 : current / 1000;
      if (Math.abs(referenceVideo.currentTime - mapped) > 0.14) referenceVideo.currentTime = mapped;
    }
  }, [duration, evidence, reference]);

  const failedPhase = useMemo(() => findPhase(evidence.attempts.failed.phases, time), [evidence, time]);
  const referencePhase = useMemo(() => reference ? findPhase(reference.phases, referenceTime) : null, [reference, referenceTime]);
  const qualityReason = failedPhase.low_quality_reasons[0];
  const biomechanics = failedPhase.metrics.filter((metric) => (
    metric.unit === "degrees"
    || /mass-center|support|balance|moment-arm|hip travel|wrist span/i.test(metric.label)
  )).slice(0, 10);
  const divergenceTime = evidence.evidence_frames.find((frame) =>
    frame.frame_id === review.first_divergence.failed_frame_id)?.time_ms ?? 0;
  const moveAnalysis = useMemo(
    () => buildMoveAnalysis(evidence.attempts.failed.phases, review),
    [evidence.attempts.failed.phases, review],
  );

  return (
    <div className="review-shell shell">
      <header className="review-heading">
        <div><p className="eyebrow">{standalone ? "Single-attempt game review" : hasRealVideos ? "Comparison game review" : "Sample game review"}</p><h1>{evidence.route.name}</h1></div>
        <div className="review-status"><span className="quality-dot" /> Evidence quality: <strong>{review.first_divergence.evidence_quality}</strong></div>
      </header>
      <div className={`stage-pair ${standalone ? "standalone-stage" : ""}`}>
        <ReviewStage kind="failed" phase={failedPhase} holds={evidence.route.holds} graph={evidence.route.graph} time={time} videoUrl={evidence.attempts.failed.video_url} videoRef={failedVideoRef} onTimeUpdate={syncFromFailedVideo} onEnded={() => setPlaying(false)} standalone={standalone} />
        {reference && referencePhase && <ReviewStage kind="reference" phase={referencePhase} holds={evidence.route.holds} graph={evidence.route.graph} time={referenceTime} videoUrl={reference.video_url} videoRef={referenceVideoRef} />}
      </div>
      <div className="player-controls">
        <button className="play-button" onClick={() => setPlaying(!playing)} aria-label={playing ? "Pause comparison" : "Play comparison"}>{playing ? "Ⅱ" : "▶"}</button>
        <span>{formatTime(time)}</span>
        <input aria-label="Comparison timeline" type="range" min="0" max={duration} step="100" value={time} onChange={(event) => { setPlaying(false); seek(Number(event.target.value)); }} />
        <span>{formatTime(duration)}</span>
        <button className="jump-button" onClick={() => { setPlaying(false); seek(divergenceTime); }}>{standalone ? "Jump to key moment" : "Jump to divergence"}</button>
      </div>
      <section className="move-review" aria-label="Move-by-move analysis">
        <div className="move-review-heading">
          <div><p className="eyebrow">Move review</p><h2>Where the attempt changed.</h2></div>
          <p>Deterministic CV signals plus grounded review. Symbols describe evidence—not a climbing grade or success score.</p>
        </div>
        <div className="evaluation-track" aria-hidden="true">
          {moveAnalysis.map((move) => (
            <span
              key={move.phaseId}
              className={`evaluation-marker verdict-${move.verdict}`}
              style={{ left: `${Math.min(100, Math.max(0, move.atMs / duration * 100))}%` }}
            >{move.symbol}</span>
          ))}
        </div>
        <div className="move-list">
          {moveAnalysis.map((move, index) => (
            <button
              key={move.phaseId}
              className={`move-row verdict-${move.verdict} ${failedPhase.phase_id === move.phaseId ? "active" : ""}`}
              onClick={() => { setPlaying(false); seek(move.atMs); }}
            >
              <span className="move-number">{index + 1}</span>
              <span className="move-verdict" aria-label={move.verdictLabel}>{move.symbol}</span>
              <span className="move-copy"><strong>{move.phaseLabel}</strong><small>{move.note}</small></span>
              <span className="move-meta"><strong>{move.verdictLabel}</strong><time>{formatTime(move.atMs)}</time></span>
            </button>
          ))}
        </div>
      </section>
      {qualityReason && <div className="evidence-warning"><strong>Evidence note</strong><span>{qualityReason}</span></div>}

      {evidence.route.color_filter && (
        <section className="route-plan-panel" aria-label="Color-locked route and plausible beta">
          <div className="route-plan-heading">
            <span className="route-color-chip" style={{ backgroundColor: evidence.route.color_filter.display_hex }} />
            <div><p className="eyebrow">Confirmed color-locked route</p><h2>{evidence.route.holds.length} holds drive this analysis.</h2></div>
          </div>
          {evidence.route.graph?.suggested.source === "unavailable" ? (
            <p>Visible pose scale was insufficient for a route suggestion. Confirmed-hold contact analysis remains available.</p>
          ) : (
            <>
              <p><strong>{evidence.route.graph?.suggested.source === "reference_observed" ? "Successful reference sequence" : "Plausible 2D sequence"}:</strong> {evidence.route.graph?.suggested.hold_ids.join(" → ") || "No complete sequence found"}</p>
              {Boolean(evidence.route.graph?.suggested.next_options.length) && <div className="route-options">{evidence.route.graph!.suggested.next_options.map((option) => <article key={option.id}><strong>{option.from_hold_id} → {option.to_hold_id}</strong><span>{Math.round(option.score * 100)}% relative rank</span><p>{option.rationale}</p></article>)}</div>}
            </>
          )}
          <small>These are image-plane estimates, not an optimal beta. Wall angle, depth, grip quality, force, and fatigue are not modeled.</small>
        </section>
      )}

      {biomechanics.length > 0 && (
        <section className="biomechanics-panel" aria-label="Visible 2D biomechanics for the current phase">
          <div className="biomechanics-heading">
            <div><p className="eyebrow">Current phase · 2D biomechanics</p><h2>Measured on the image, not inferred as force.</h2></div>
            <p>Negative balance margin means the projected mass-center proxy sits outside the horizontal candidate-contact span. Moment arm is normalized—not torque.</p>
          </div>
          <div className="biomechanics-grid">
            {biomechanics.map((metric) => (
              <article key={metric.id}>
                <span>{metric.label}</span>
                <strong>{formatMetricValue(metric.value, metric.unit)}</strong>
                <p>{metric.description}</p>
              </article>
            ))}
          </div>
        </section>
      )}

      <section className="review-grid">
        <article className="divergence-card">
          <div className="card-kicker"><span>{standalone ? "Priority moment" : "First divergence"}</span><strong>{review.first_divergence.phase_id}</strong></div>
          <h2>{review.summary}</h2>
          <div className="claim observed"><span>Observed</span><p>{review.first_divergence.observation}</p></div>
          <div className="claim inferred"><span>Inferred</span><p>{review.first_divergence.inference}</p></div>
          <button className="text-button" onClick={() => { setPlaying(false); seek(divergenceTime); }}>View evidence frames →</button>
        </article>
        <aside className="cue-card">
          <p className="eyebrow">One cue</p><blockquote>“{review.one_cue}”</blockquote>
          <div className="drill"><span>Try this drill</span><p>{review.drill}</p></div>
        </aside>
      </section>

      <section className="limitations"><div><p className="eyebrow">Known limitations</p><h2>What this review cannot tell you.</h2></div><ul>{review.limitations.map((limitation) => <li key={limitation}>{limitation}</li>)}</ul></section>
    </div>
  );
}
