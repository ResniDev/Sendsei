"use client";

import type { AttemptKind, CvEvidence, LandmarkFrame, Phase, Review } from "@sendsei/contracts";
import { useEffect, useMemo, useState } from "react";

const fallbackPoints = {
  head: { x: 0.46, y: 0.34 }, left_shoulder: { x: 0.39, y: 0.42 }, right_shoulder: { x: 0.53, y: 0.42 },
  left_hand: { x: 0.30, y: 0.52 }, right_hand: { x: 0.64, y: 0.53 }, hip: { x: 0.47, y: 0.58 },
  left_foot: { x: 0.35, y: 0.76 }, right_foot: { x: 0.58, y: 0.78 },
};

function formatTime(ms: number) { return `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, "0")}`; }
function findPhase(phases: Phase[], time: number) { return phases.find((phase) => time >= phase.start_ms && time < phase.end_ms) ?? phases.at(-1)!; }
function phaseFrame(phase: Phase): LandmarkFrame { return phase.landmarks[0] ?? { time_ms: phase.start_ms, points: fallbackPoints }; }

function ReviewStage({ kind, phase, holds, time }: { kind: AttemptKind; phase: Phase; holds: CvEvidence["route"]["holds"]; time: number }) {
  const points = phaseFrame(phase).points;
  const p = (key: string) => points[key] ?? fallbackPoints[key as keyof typeof fallbackPoints];
  const lines: [string, string][] = [["head", "left_shoulder"], ["head", "right_shoulder"], ["left_shoulder", "right_shoulder"], ["left_shoulder", "left_hand"], ["right_shoulder", "right_hand"], ["left_shoulder", "hip"], ["right_shoulder", "hip"], ["hip", "left_foot"], ["hip", "right_foot"]];
  return (
    <article className={`review-stage ${kind}`}>
      <div className="stage-label"><span>{kind === "failed" ? "Failed attempt" : "Reference send"}</span><time>{formatTime(time)}</time></div>
      <div className="video-surface">
        <div className="stage-grid" />
        <svg viewBox="0 0 1000 700" preserveAspectRatio="none" aria-label={`${kind} pose and hold overlay`}>
          {holds.map((hold) => <polygon key={hold.id} points={hold.polygon.map(([x, y]) => `${x * 1000},${y * 700}`).join(" ")} className={`route-hold role-${hold.role}`} />)}
          {lines.map(([from, to]) => <line key={`${from}-${to}`} x1={p(from).x * 1000} y1={p(from).y * 700} x2={p(to).x * 1000} y2={p(to).y * 700} className="skeleton-line" />)}
          {Object.entries(points).map(([id, point]) => <circle key={id} cx={point.x * 1000} cy={point.y * 700} r="8" className="skeleton-point" />)}
        </svg>
        <span className="fixture-badge">Fixture overlay · synthetic stage</span>
      </div>
    </article>
  );
}

export function ReviewExperience({ evidence, review }: { evidence: CvEvidence; review: Review }) {
  const duration = evidence.attempts.failed.duration_ms;
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => setTime((current) => current >= duration ? 0 : Math.min(duration, current + 100)), 100);
    return () => window.clearInterval(timer);
  }, [playing, duration]);
  const referenceTime = Math.round((time / duration) * evidence.attempts.reference.duration_ms);
  const failedPhase = useMemo(() => findPhase(evidence.attempts.failed.phases, time), [evidence, time]);
  const referencePhase = useMemo(() => findPhase(evidence.attempts.reference.phases, referenceTime), [evidence, referenceTime]);
  const qualityReason = failedPhase.low_quality_reasons[0];

  return (
    <div className="review-shell shell">
      <header className="review-heading">
        <div><p className="eyebrow">Sample Game Review</p><h1>{evidence.route.name}</h1></div>
        <div className="review-status"><span className="quality-dot" /> Evidence quality: <strong>{review.first_divergence.evidence_quality}</strong></div>
      </header>
      <div className="stage-pair"><ReviewStage kind="failed" phase={failedPhase} holds={evidence.route.holds} time={time} /><ReviewStage kind="reference" phase={referencePhase} holds={evidence.route.holds} time={referenceTime} /></div>
      <div className="player-controls">
        <button className="play-button" onClick={() => setPlaying(!playing)} aria-label={playing ? "Pause comparison" : "Play comparison"}>{playing ? "Ⅱ" : "▶"}</button>
        <span>{formatTime(time)}</span>
        <input aria-label="Comparison timeline" type="range" min="0" max={duration} step="100" value={time} onChange={(event) => { setPlaying(false); setTime(Number(event.target.value)); }} />
        <span>{formatTime(duration)}</span>
        <button className="jump-button" onClick={() => { setPlaying(false); setTime(evidence.evidence_frames.find((frame) => frame.frame_id === review.first_divergence.failed_frame_id)?.time_ms ?? 0); }}>Jump to divergence</button>
      </div>
      <div className="phase-timeline" aria-label="Movement phases">
        {evidence.attempts.failed.phases.map((phase) => <button key={phase.phase_id} className={failedPhase.phase_id === phase.phase_id ? "active" : ""} onClick={() => { setPlaying(false); setTime(phase.start_ms); }}><span>{phase.phase_id}</span>{phase.label}</button>)}
      </div>
      {qualityReason && <div className="evidence-warning"><strong>Evidence note</strong><span>{qualityReason}</span></div>}

      <section className="review-grid">
        <article className="divergence-card">
          <div className="card-kicker"><span>First divergence</span><strong>{review.first_divergence.phase_id}</strong></div>
          <h2>{review.summary}</h2>
          <div className="claim observed"><span>Observed</span><p>{review.first_divergence.observation}</p></div>
          <div className="claim inferred"><span>Inferred</span><p>{review.first_divergence.inference}</p></div>
          <button className="text-button" onClick={() => setTime(17640)}>View evidence frames →</button>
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
