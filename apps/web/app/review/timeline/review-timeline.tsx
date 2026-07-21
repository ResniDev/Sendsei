"use client";

import type { KeyMoment, Phase, PhaseFlag, TimelineMark } from "@sendsei/contracts";
import { useCallback, useRef } from "react";
import { formatTime } from "../review-data";

/** Glyphs mirror pipeline/render_review.py so the reel and the web agree. */
const FLAG_GLYPH: Record<PhaseFlag["kind"], string> = {
  crux_candidate: "★",
  regrab: "↻",
  high_sway: "∿",
  long_dwell: "◷",
  quick_execution: "»",
  low_visibility: "◍",
};

export interface SelectedMoment {
  id: string;
  phaseId: string;
  atMs: number;
  title: string;
  detail: string;
  /** The literal rule that fired — only present for pipeline measurements. */
  formula?: string;
  metricIds: string[];
  evidenceQuality?: string;
  qualityReasons?: string[];
  origin: "pipeline" | "reviewer";
}

export function ReviewTimeline({
  phases,
  flags,
  keyMoments,
  marks,
  spanMs,
  durationMs,
  timeMs,
  activePhaseId,
  selectedId,
  onSeek,
  onSelect,
}: {
  phases: Phase[];
  flags: PhaseFlag[];
  keyMoments: KeyMoment[];
  marks: TimelineMark[];
  spanMs: number;
  durationMs: number;
  timeMs: number;
  activePhaseId: string | null;
  selectedId: string | null;
  onSeek: (ms: number) => void;
  onSelect: (moment: SelectedMoment) => void;
}) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const dragging = useRef(false);

  const pct = (ms: number) => `${Math.min(100, Math.max(0, (ms / spanMs) * 100))}%`;

  const seekFromPointer = useCallback(
    (clientX: number) => {
      const el = trackRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
      onSeek(Math.round(ratio * spanMs));
    },
    [onSeek, spanMs],
  );

  const onKeyDown = (event: React.KeyboardEvent) => {
    const step = event.shiftKey ? 5000 : 1000;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      onSeek(Math.max(0, timeMs - step));
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      onSeek(Math.min(spanMs, timeMs + step));
    }
  };

  const momentRank = new Map(keyMoments.map((m) => [`${m.phase_id}:${m.kind}`, m.rank]));

  return (
    <div className="review-track-wrap">
      {/* Reviewer-written marks sit above the track. */}
      <span className="lane-label">Written by the reviewer</span>
      <div className="track-lane lane-reviewer">
        {marks.map((mark) => (
          <button
            key={mark.id}
            className={`mark-pin cat-${mark.category}${selectedId === mark.id ? " is-selected" : ""}`}
            style={{ left: pct(mark.at_ms) }}
            title={`${mark.label} — ${mark.category}`}
            onClick={() => {
              onSeek(mark.at_ms);
              onSelect({
                id: mark.id,
                phaseId: mark.phase_id,
                atMs: mark.at_ms,
                title: mark.label,
                detail: mark.note,
                metricIds: mark.metric_ids,
                origin: "reviewer",
              });
            }}
          >
            <span className="pin-dot" />
            <span className="pin-text">{mark.label}</span>
          </button>
        ))}
      </div>

      <div
        ref={trackRef}
        className="review-track"
        role="slider"
        tabIndex={0}
        aria-label="Attempt timeline"
        aria-valuemin={0}
        aria-valuemax={spanMs}
        aria-valuenow={timeMs}
        aria-valuetext={formatTime(timeMs)}
        onKeyDown={onKeyDown}
        onPointerDown={(event) => {
          dragging.current = true;
          event.currentTarget.setPointerCapture(event.pointerId);
          seekFromPointer(event.clientX);
        }}
        onPointerMove={(event) => {
          if (dragging.current) seekFromPointer(event.clientX);
        }}
        onPointerUp={(event) => {
          dragging.current = false;
          event.currentTarget.releasePointerCapture(event.pointerId);
        }}
      >
        {phases.map((phase) => (
          <span
            key={phase.phase_id}
            className={`track-phase q-${phase.evidence_quality}${
              activePhaseId === phase.phase_id ? " is-active" : ""
            }`}
            style={{
              left: pct(phase.start_ms),
              width: `${((phase.end_ms - phase.start_ms) / spanMs) * 100}%`,
            }}
            title={`${phase.phase_id} · ${phase.label} · ${phase.evidence_quality} evidence`}
          />
        ))}

        {/* Anything past analysis end was recorded but deliberately not analysed. */}
        {spanMs < durationMs && (
          <span
            className="track-unanalyzed"
            style={{ left: pct(spanMs), width: `${((durationMs - spanMs) / spanMs) * 100}%` }}
            title="Not analysed (after top-out)"
          />
        )}

        <span className="playhead" style={{ transform: `translateX(${(timeMs / spanMs) * 100}%)` }} />
      </div>

      {/* Pipeline measurements sit below the track. */}
      <div className="track-lane lane-pipeline">
        {flags.map((flag) => {
          const id = `${flag.phase_id}:${flag.kind}`;
          const rank = momentRank.get(id);
          return (
            <button
              key={id}
              className={`flag-pin kind-${flag.kind}${selectedId === id ? " is-selected" : ""}${
                rank ? " is-key" : ""
              }`}
              style={{ left: pct(flag.window.start_ms) }}
              title={`${flag.kind.replace(/_/g, " ")} — ${flag.formula}`}
              onClick={() => {
                onSeek(flag.window.start_ms);
                onSelect({
                  id,
                  phaseId: flag.phase_id,
                  atMs: flag.window.start_ms,
                  title: flag.kind.replace(/_/g, " "),
                  detail: `${flag.limbs.map((l) => l.replace("_", " ")).join(", ")}${
                    flag.hold_ids.length ? ` on ${flag.hold_ids.join(", ")}` : ""
                  }`,
                  formula: flag.formula,
                  metricIds: flag.metric_ids,
                  evidenceQuality: flag.evidence_quality,
                  qualityReasons: flag.quality_reasons,
                  origin: "pipeline",
                });
              }}
            >
              {rank ? <span className="pin-rank">{rank}</span> : null}
              <span className="pin-glyph">{FLAG_GLYPH[flag.kind]}</span>
            </button>
          );
        })}
      </div>
      <span className="lane-label lane-label-below">Measured by the pipeline</span>

      <div className="track-legend">
        <span className="legend-group">
          <b>Reviewer</b>
          <i className="swatch cat-observed" /> observed
          <i className="swatch cat-calculated" /> calculated
          <i className="swatch cat-inferred" /> inferred
        </span>
        <span className="legend-group">
          <b>Pipeline</b>
          {(Object.keys(FLAG_GLYPH) as PhaseFlag["kind"][]).map((kind) => (
            <span key={kind} className="legend-flag">
              {FLAG_GLYPH[kind]} {kind.replace(/_/g, " ")}
            </span>
          ))}
        </span>
      </div>
    </div>
  );
}
