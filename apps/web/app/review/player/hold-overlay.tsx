"use client";

import type { Contact, Hold } from "@sendsei/contracts";

/**
 * Hold polygons drawn over the video.
 *
 * viewBox is the unit square, so the pipeline's normalized coordinates are used
 * exactly as emitted — no scaling constants to drift out of sync with the
 * video's real dimensions.
 */
export function HoldOverlay({
  holds,
  contacts,
  flaggedHoldIds,
}: {
  holds: Hold[];
  contacts: Contact[];
  flaggedHoldIds: Set<string>;
}) {
  const byHold = new Map<string, Contact>();
  for (const contact of contacts) {
    // A confirmed contact outranks a candidate one on the same hold.
    const existing = byHold.get(contact.hold_id);
    if (!existing || (existing.status !== "confirmed" && contact.status === "confirmed")) {
      byHold.set(contact.hold_id, contact);
    }
  }

  return (
    <svg
      className="hold-overlay"
      viewBox="0 0 1 1"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      {holds.map((hold) => {
        const contact = byHold.get(hold.id);
        const classes = ["route-hold", `role-${hold.role}`];
        if (contact) classes.push("is-active", `status-${contact.status}`);
        if (flaggedHoldIds.has(hold.id)) classes.push("is-flagged");
        return (
          <polygon
            key={hold.id}
            className={classes.join(" ")}
            points={hold.polygon.map(([x, y]) => `${x},${y}`).join(" ")}
          >
            {/* One interpolated string, not several text nodes: multiple
                children here hydrate inconsistently between server and client. */}
            <title>
              {`${hold.id} · ${hold.label} · ${hold.role}${
                contact ? ` — ${contact.limb.replace("_", " ")} (${contact.status})` : ""
              }`}
            </title>
          </polygon>
        );
      })}
    </svg>
  );
}
