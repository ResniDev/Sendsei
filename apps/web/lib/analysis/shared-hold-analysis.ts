import type { ConfirmedRouteMap } from "../../../../packages/contracts/src/analysis.ts";
import type { AttemptKind, Hold, Limb } from "../../../../packages/contracts/src/index.ts";
import {
  distance2d,
  type ContactZoneCandidate,
  type Point2D,
} from "./pose-biomechanics.ts";
import { classifyVisibleHoldShape } from "./hold-appearance.ts";

export const LIMB_FOR_ENDPOINT: Record<ContactZoneCandidate["endpoint"], Limb> = {
  left_wrist: "left_hand",
  right_wrist: "right_hand",
  left_heel: "left_foot",
  right_heel: "right_foot",
  left_foot_index: "left_foot",
  right_foot_index: "right_foot",
};

type HoldFamily = "hand" | "foot";

type ZoneObservation = {
  attempt: AttemptKind;
  zone: ContactZoneCandidate;
  limb: Limb;
  family: HoldFamily;
};

type HoldCluster = {
  observations: ZoneObservation[];
  center: Point2D;
  family: HoldFamily;
};

export type CandidateContactEvent = {
  attempt: AttemptKind;
  limb: Limb;
  holdId: string;
  startMs: number;
  endMs: number;
  confidence: number;
  status: ContactZoneCandidate["label"];
};

export type CandidateContactDivergence = {
  sequenceIndex: number;
  sharedPrefixLength: number;
  failed: CandidateContactEvent | null;
  reference: CandidateContactEvent | null;
  reason: string;
};

export type SharedHoldAnalysis = {
  holds: Hold[];
  assignments: Record<AttemptKind, Map<string, string>>;
  sequences: Record<AttemptKind, CandidateContactEvent[]>;
  sharedHoldCount: number;
};

type SharedHoldOptions = {
  maximumCenterDistance?: number;
};

const round = (value: number) => Math.round(value * 1_000_000) / 1_000_000;
const clamp = (value: number, minimum: number, maximum: number) =>
  Math.min(maximum, Math.max(minimum, value));

function familyForLimb(limb: Limb): HoldFamily {
  return limb.endsWith("hand") ? "hand" : "foot";
}

function clusterCenter(observations: ZoneObservation[]): Point2D {
  const weight = observations.reduce((total, item) => total + item.zone.sampleCount, 0);
  return {
    x: observations.reduce(
      (total, item) => total + item.zone.center.x * item.zone.sampleCount,
      0,
    ) / weight,
    y: observations.reduce(
      (total, item) => total + item.zone.center.y * item.zone.sampleCount,
      0,
    ) / weight,
  };
}

function observationsFor(zones: Record<AttemptKind, ContactZoneCandidate[]>): ZoneObservation[] {
  return (Object.entries(zones) as [AttemptKind, ContactZoneCandidate[]][])
    .flatMap(([attempt, attemptZones]) => attemptZones.map((zone) => {
      const limb = LIMB_FOR_ENDPOINT[zone.endpoint];
      return { attempt, zone, limb, family: familyForLimb(limb) };
    }))
    .sort((left, right) => (
      left.family.localeCompare(right.family)
      || right.zone.center.y - left.zone.center.y
      || left.zone.center.x - right.zone.center.x
      || left.attempt.localeCompare(right.attempt)
      || left.zone.startMs - right.zone.startMs
    ));
}

function candidateSequence(
  attempt: AttemptKind,
  zones: ContactZoneCandidate[],
  assignments: Map<string, string>,
): CandidateContactEvent[] {
  const events = zones.filter((zone) => assignments.has(zone.zoneId)).map((zone) => ({
    attempt,
    limb: LIMB_FOR_ENDPOINT[zone.endpoint],
    holdId: assignments.get(zone.zoneId)!,
    startMs: zone.startMs,
    endMs: zone.endMs,
    confidence: round(clamp(
      zone.meanVisibility * (zone.label === "candidate" ? 0.9 : 0.68),
      0.35,
      0.89,
    )),
    status: zone.label,
  })).sort((left, right) => (
    left.startMs - right.startMs
    || left.limb.localeCompare(right.limb)
    || left.holdId.localeCompare(right.holdId)
  ));

  return events.reduce<CandidateContactEvent[]>((sequence, event) => {
    const previous = sequence.findLast((candidate) => candidate.limb === event.limb);
    if (
      previous
      && previous.limb === event.limb
      && previous.holdId === event.holdId
      && event.startMs <= previous.endMs + 750
    ) {
      previous.endMs = Math.max(previous.endMs, event.endMs);
      previous.confidence = round(Math.max(previous.confidence, event.confidence));
      if (event.status === "candidate") previous.status = "candidate";
      return sequence;
    }
    sequence.push({ ...event });
    return sequence;
  }, []).sort((left, right) => left.startMs - right.startMs || left.limb.localeCompare(right.limb));
}

function pointInPolygon(point: Point2D, polygon: [number, number][]) {
  let inside = false;
  for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index++) {
    const currentPoint = polygon[index];
    const previousPoint = polygon[previous];
    if (((currentPoint[1] > point.y) !== (previousPoint[1] > point.y))
      && point.x < (previousPoint[0] - currentPoint[0]) * (point.y - currentPoint[1])
        / Math.max(0.000001, previousPoint[1] - currentPoint[1]) + currentPoint[0]) inside = !inside;
  }
  return inside;
}

function pointSegmentDistance(point: Point2D, first: [number, number], second: [number, number]) {
  const dx = second[0] - first[0];
  const dy = second[1] - first[1];
  const denominator = dx * dx + dy * dy;
  const amount = denominator ? clamp(((point.x - first[0]) * dx + (point.y - first[1]) * dy) / denominator, 0, 1) : 0;
  return Math.hypot(point.x - (first[0] + amount * dx), point.y - (first[1] + amount * dy));
}

function distanceToPolygon(point: Point2D, polygon: [number, number][]) {
  if (pointInPolygon(point, polygon)) return 0;
  return Math.min(...polygon.map((item, index) => pointSegmentDistance(point, item, polygon[(index + 1) % polygon.length])));
}

/** Matches endpoint zones only to the user-confirmed color-locked wall map. */
export function buildConfirmedRouteAnalysis(
  routeMap: ConfirmedRouteMap,
  zones: Record<AttemptKind, ContactZoneCandidate[]>,
): SharedHoldAnalysis {
  const assignments: SharedHoldAnalysis["assignments"] = { failed: new Map(), reference: new Map() };
  for (const attempt of ["failed", "reference"] as const) {
    for (const zone of zones[attempt]) {
      const matches = routeMap.holds.map((hold) => ({
        hold,
        distance: distanceToPolygon(zone.center, hold.polygon),
      })).filter((candidate) => candidate.distance <= Math.max(0.018, zone.radius + 0.018))
        .sort((left, right) => left.distance - right.distance || left.hold.id.localeCompare(right.hold.id));
      const match = matches[0];
      const runnerUp = matches[1];
      // A zone that is equally plausible for adjacent polygons is evidence of
      // ambiguity, not permission to choose one by array order.
      if (match && (!runnerUp || runnerUp.distance - match.distance >= 0.008)) {
        assignments[attempt].set(zone.zoneId, match.hold.id);
      }
    }
  }
  const sequences = {
    failed: candidateSequence("failed", zones.failed, assignments.failed),
    reference: candidateSequence("reference", zones.reference, assignments.reference),
  };
  const shared = new Set(sequences.failed.map((event) => event.holdId));
  const sharedHoldCount = new Set(sequences.reference.filter((event) => shared.has(event.holdId)).map((event) => event.holdId)).size;
  const holds: Hold[] = routeMap.holds.map((hold) => {
    const centroid: [number, number] = [
      round(hold.polygon.reduce((sum, point) => sum + point[0], 0) / hold.polygon.length),
      round(hold.polygon.reduce((sum, point) => sum + point[1], 0) / hold.polygon.length),
    ];
    return {
      id: hold.id,
      label: hold.membership === "manual_exception" ? "Confirmed neutral-volume exception" : "Confirmed target-color hold",
      polygon: hold.polygon,
      role: hold.role ?? "unknown",
      centroid,
      route_membership: hold.membership,
      confirmation_source: "user_confirmed",
      color: hold.color,
      appearance: classifyVisibleHoldShape(hold.polygon, "user_confirmed"),
    };
  });
  return { holds, assignments, sequences, sharedHoldCount };
}

export function buildSharedHoldAnalysis(
  zones: Record<AttemptKind, ContactZoneCandidate[]>,
  configured: SharedHoldOptions = {},
): SharedHoldAnalysis {
  const maximumCenterDistance = clamp(configured.maximumCenterDistance ?? 0.055, 0.02, 0.12);
  const clusters: HoldCluster[] = [];

  for (const observation of observationsFor(zones)) {
    const compatible = clusters
      .map((cluster, index) => ({ cluster, index, distance: distance2d(cluster.center, observation.zone.center) }))
      .filter(({ cluster, distance }) => cluster.family === observation.family && distance <= maximumCenterDistance)
      .sort((left, right) => left.distance - right.distance)[0];
    if (!compatible) {
      clusters.push({ observations: [observation], center: observation.zone.center, family: observation.family });
      continue;
    }
    compatible.cluster.observations.push(observation);
    compatible.cluster.center = clusterCenter(compatible.cluster.observations);
  }

  const ordered = [...clusters].sort((left, right) => (
    right.center.y - left.center.y
    || left.center.x - right.center.x
    || left.family.localeCompare(right.family)
  ));
  const assignments: SharedHoldAnalysis["assignments"] = {
    failed: new Map(),
    reference: new Map(),
  };
  let sharedHoldCount = 0;
  const holds = ordered.map((cluster, index) => {
    const id = `H${String(index + 1).padStart(2, "0")}`;
    const attempts = new Set(cluster.observations.map((item) => item.attempt));
    if (attempts.size === 2) sharedHoldCount += 1;
    cluster.observations.forEach((item) => assignments[item.attempt].set(item.zone.zoneId, id));
    const radius = clamp(Math.max(
      0.016,
      ...cluster.observations.map((item) => (
        distance2d(cluster.center, item.zone.center) + item.zone.radius
      )),
    ) * 1.35, 0.016, 0.06);
    const center = { x: round(cluster.center.x), y: round(cluster.center.y) };
    const provenance = attempts.size === 2 ? "Shared" : cluster.observations[0].attempt === "failed" ? "Attempt-only" : "Reference-only";
    const polygon: [number, number][] = [
      [clamp(center.x - radius, 0, 1), clamp(center.y - radius, 0, 1)],
      [clamp(center.x + radius, 0, 1), clamp(center.y - radius, 0, 1)],
      [clamp(center.x + radius, 0, 1), clamp(center.y + radius, 0, 1)],
      [clamp(center.x - radius, 0, 1), clamp(center.y + radius, 0, 1)],
    ];
    return {
      id,
      label: `${provenance} ${cluster.family} candidate zone`,
      polygon,
      role: cluster.family,
      appearance: classifyVisibleHoldShape(polygon, "endpoint_zone_only"),
    } satisfies Hold;
  });

  return {
    holds,
    assignments,
    sequences: {
      failed: candidateSequence("failed", zones.failed, assignments.failed),
      reference: candidateSequence("reference", zones.reference, assignments.reference),
    },
    sharedHoldCount,
  };
}

function eventKey(event: CandidateContactEvent | undefined): string | null {
  return event ? `${event.limb}:${event.holdId}` : null;
}

export function firstCandidateContactDivergence(
  analysis: SharedHoldAnalysis,
): CandidateContactDivergence | null {
  if (analysis.sharedHoldCount < 1) return null;
  const failed = analysis.sequences.failed;
  const reference = analysis.sequences.reference;
  const length = Math.max(failed.length, reference.length);
  let sharedPrefixLength = 0;
  for (let index = 0; index < length; index += 1) {
    const failedEvent = failed[index];
    const referenceEvent = reference[index];
    if (eventKey(failedEvent) === eventKey(referenceEvent) && failedEvent && referenceEvent) {
      sharedPrefixLength += 1;
      continue;
    }
    // One shared candidate contact is the minimum evidence that the clips are
    // spatially aligned well enough to compare their following sequence.
    if (sharedPrefixLength === 0) return null;
    const failedText = failedEvent ? `${failedEvent.limb.replace("_", " ")} near ${failedEvent.holdId}` : "no next candidate contact";
    const referenceText = referenceEvent ? `${referenceEvent.limb.replace("_", " ")} near ${referenceEvent.holdId}` : "no next candidate contact";
    return {
      sequenceIndex: index,
      sharedPrefixLength,
      failed: failedEvent ?? null,
      reference: referenceEvent ?? null,
      reason: `After ${sharedPrefixLength} matching candidate contact${sharedPrefixLength === 1 ? "" : "s"}, the attempt shows ${failedText} while the reference shows ${referenceText}.`,
    };
  }
  return null;
}
