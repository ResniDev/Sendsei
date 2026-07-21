"use client";

import type { AttemptKind, Contact, Hold, LandmarkFrame } from "@sendsei/contracts";
import { formatTime } from "../review-data";
import { HoldOverlay } from "./hold-overlay";
import { PoseOverlay } from "./pose-overlay";

const TITLES: Record<AttemptKind, string> = {
  failed: "Failed attempt",
  reference: "Reference send",
};

export function AttemptPlayerView({
  kind,
  videoRef,
  timeMs,
  aspect,
  videoUrl,
  holds,
  contacts,
  flaggedHoldIds,
  poseFrame,
  phaseLabel,
  focused,
  onFocus,
}: {
  kind: AttemptKind;
  videoRef: React.RefCallback<HTMLVideoElement>;
  timeMs: number;
  aspect: number | null;
  videoUrl: string | null;
  holds: Hold[];
  contacts: Contact[];
  flaggedHoldIds: Set<string>;
  poseFrame: LandmarkFrame | null;
  phaseLabel: string | null;
  focused: boolean;
  onFocus: () => void;
}) {
  // Match the overlay box to the real video shape once known, so polygons in
  // normalized coordinates land where they belong.
  const aspectStyle = aspect ? { aspectRatio: String(aspect) } : undefined;

  return (
    <article
      className={`review-stage ${kind}${focused ? " is-focused" : ""}`}
      onPointerDown={onFocus}
    >
      <div className="stage-label">
        <span>{TITLES[kind]}</span>
        <time>{formatTime(timeMs)}</time>
      </div>

      <div className="video-surface" style={aspectStyle}>
        {videoUrl ? (
          <video
            ref={videoRef}
            src={videoUrl}
            preload="metadata"
            muted
            playsInline
            // No crossOrigin: the proxy is same-origin, and setting it would
            // turn a working request into a CORS-gated one.
          />
        ) : (
          <>
            <div className="stage-grid" />
            <p className="stage-placeholder">No clip in this data</p>
          </>
        )}
        <HoldOverlay holds={holds} contacts={contacts} flaggedHoldIds={flaggedHoldIds} />
        <PoseOverlay frame={poseFrame} />
        {!poseFrame && videoUrl && (
          <span className="stage-chip">Pose not available for this phase</span>
        )}
      </div>

      <div className="stage-footer">
        <span className="stage-phase">{phaseLabel ?? "—"}</span>
        <span className="stage-contacts">
          {contacts.length > 0
            ? contacts
                .map((c) => {
                  const limb = c.limb
                    .split("_")
                    .map((part) => part[0].toUpperCase())
                    .join("");
                  return `${limb}:${c.hold_id}${c.status === "confirmed" ? "" : "?"}`;
                })
                .join("  ")
            : "no confirmed contact"}
        </span>
      </div>
    </article>
  );
}
