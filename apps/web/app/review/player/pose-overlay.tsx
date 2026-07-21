"use client";

import type { LandmarkFrame } from "@sendsei/contracts";

const BONES: [string, string][] = [
  ["head", "left_shoulder"],
  ["head", "right_shoulder"],
  ["left_shoulder", "right_shoulder"],
  ["left_shoulder", "left_hand"],
  ["right_shoulder", "right_hand"],
  ["left_shoulder", "hip"],
  ["right_shoulder", "hip"],
  ["hip", "left_foot"],
  ["hip", "right_foot"],
];

/** Below this the pipeline itself treats the point as unreliable. */
const CONFIDENT_VIS = 0.5;

/**
 * The tracked skeleton for one phase.
 *
 * Renders nothing when the phase has no landmark sample. There is deliberately
 * no fallback pose: drawing invented body coordinates over real footage would
 * make fabricated data indistinguishable from measurement, which is the one
 * thing this product cannot do.
 */
export function PoseOverlay({ frame }: { frame: LandmarkFrame | null }) {
  if (!frame || Object.keys(frame.points).length === 0) return null;
  const points = frame.points;

  return (
    <svg
      className="pose-overlay"
      viewBox="0 0 1 1"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      {BONES.map(([from, to]) => {
        const a = points[from];
        const b = points[to];
        if (!a || !b) return null; // only draw bones with both ends measured
        return (
          <line
            key={`${from}-${to}`}
            className="skeleton-line"
            x1={a.x} y1={a.y} x2={b.x} y2={b.y}
          />
        );
      })}
      {Object.entries(points).map(([id, point]) => (
        <circle
          key={id}
          className={
            (point.visibility ?? 1) < CONFIDENT_VIS
              ? "skeleton-point is-uncertain"
              : "skeleton-point"
          }
          cx={point.x}
          cy={point.y}
          r={0.008}
        />
      ))}
    </svg>
  );
}
