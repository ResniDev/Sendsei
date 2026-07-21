import type { AttemptKind, Hold, RouteGraph, RouteGraphEdge } from "@sendsei/contracts";
import type { PoseEvidenceFrame } from "./pose-evidence.ts";
import { bodyCenters, distance2d } from "./pose-biomechanics.ts";
import { poseLandmarkMap } from "./pose-evidence.ts";
import type { CandidateContactEvent } from "./shared-hold-analysis.ts";

const round = (value: number) => Math.round(value * 1_000_000) / 1_000_000;
const clamp = (value: number, minimum = 0, maximum = 1) => Math.min(maximum, Math.max(minimum, value));

function holdCenter(hold: Hold) {
  if (hold.centroid) return { x: hold.centroid[0], y: hold.centroid[1] };
  return {
    x: hold.polygon.reduce((sum, point) => sum + point[0], 0) / hold.polygon.length,
    y: hold.polygon.reduce((sum, point) => sum + point[1], 0) / hold.polygon.length,
  };
}

export function medianTorsoScale(frames: PoseEvidenceFrame[]): number | null {
  const lengths = frames.flatMap((frame) => {
    const centers = bodyCenters(poseLandmarkMap(frame));
    return centers.shoulderCenter && centers.hipCenter
      ? [distance2d(centers.shoulderCenter, centers.hipCenter)]
      : [];
  }).filter((value) => value > 0.03).sort((left, right) => left - right);
  if (lengths.length < 3) return null;
  return lengths[Math.floor(lengths.length / 2)];
}

export type ReachEnvelope = {
  torsoScale: number;
  handReach: number;
  footReach: number;
  measuredSampleCount: number;
};

function median(values: number[]) {
  const ordered = values.filter((value) => Number.isFinite(value) && value > 0.02)
    .sort((left, right) => left - right);
  return ordered.length ? ordered[Math.floor(ordered.length / 2)] : null;
}

/** Robust image-plane reach calibration from visible limb segment lengths. */
export function estimateReachEnvelope(frames: PoseEvidenceFrame[]): ReachEnvelope | null {
  const torsoScale = medianTorsoScale(frames);
  if (!torsoScale) return null;
  const arms: number[] = [];
  const legs: number[] = [];
  frames.forEach((frame) => {
    const points = poseLandmarkMap(frame);
    for (const side of ["left", "right"] as const) {
      const shoulder = points[`${side}_shoulder`];
      const elbow = points[`${side}_elbow`];
      const wrist = points[`${side}_wrist`];
      if (shoulder && elbow && wrist) arms.push(distance2d(shoulder, elbow) + distance2d(elbow, wrist));
      const hip = points[`${side}_hip`];
      const knee = points[`${side}_knee`];
      const ankle = points[`${side}_ankle`];
      if (hip && knee && ankle) legs.push(distance2d(hip, knee) + distance2d(knee, ankle));
    }
  });
  return {
    torsoScale,
    handReach: median(arms) ?? torsoScale * 2.8,
    footReach: median(legs) ?? torsoScale * 3.2,
    measuredSampleCount: arms.length + legs.length,
  };
}

function observedEdges(
  sequences: Record<AttemptKind, CandidateContactEvent[]>,
  holds: Map<string, Hold>,
  reach: ReachEnvelope | null,
): RouteGraphEdge[] {
  const edges: RouteGraphEdge[] = [];
  for (const attempt of ["reference", "failed"] as const) {
    const lastByLimb = new Map<CandidateContactEvent["limb"], CandidateContactEvent>();
    for (const event of [...sequences[attempt]].sort((left, right) => left.startMs - right.startMs || left.limb.localeCompare(right.limb))) {
      const from = lastByLimb.get(event.limb);
      lastByLimb.set(event.limb, event);
      if (!from || from.holdId === event.holdId) continue;
      const first = holds.get(from.holdId);
      const second = holds.get(event.holdId);
      if (!first || !second || first.id === second.id) continue;
      const id = `${attempt}-${event.limb}-${first.id}-${second.id}`;
      if (edges.some((edge) => edge.id === id)) continue;
      edges.push({
        id,
        from_hold_id: first.id,
        to_hold_id: second.id,
        source: attempt === "reference" ? "observed_reference" : "observed_failed",
        score: attempt === "reference" ? 1 : 0.52,
        reach_ratio: round(distance2d(holdCenter(first), holdCenter(second)) / Math.max(
          reach ? (event.limb.endsWith("hand") ? reach.handReach : reach.footReach) : 0.5,
          0.001,
        )),
        rationale: attempt === "reference"
          ? `Observed for the same ${event.limb.replace("_", " ")} in the successful reference.`
          : `Observed for the same ${event.limb.replace("_", " ")} in the analyzed attempt; failed-attempt edges are not preferred beta.`,
      });
    }
  }
  return edges;
}

function computedEdges(holds: Hold[], reach: ReachEnvelope, existing: RouteGraphEdge[]) {
  const edges: RouteGraphEdge[] = [];
  const existingKeys = new Set(existing.map((edge) => `${edge.from_hold_id}:${edge.to_hold_id}`));
  const effectiveReach = Math.max(reach.handReach, reach.footReach * 0.9);
  for (const from of holds) for (const to of holds) {
    if (from.id === to.id || existingKeys.has(`${from.id}:${to.id}`)) continue;
    const first = holdCenter(from);
    const second = holdCenter(to);
    const distance = distance2d(first, second);
    const reachRatio = distance / effectiveReach;
    const downward = second.y - first.y;
    const lateral = Math.abs(second.x - first.x) / Math.max(effectiveReach, 0.001);
    if (reachRatio > 1.55 || downward > reach.torsoScale * 1.2) continue;
    const upwardProgress = clamp((first.y - second.y) / Math.max(reach.torsoScale * 2, 0.001), -1, 1);
    const reachEffort = Math.abs(reachRatio - 0.72);
    const score = clamp(0.9 - reachEffort * 0.46 + upwardProgress * 0.26 - lateral * 0.08 - Math.max(0, downward / reach.torsoScale) * 0.18);
    if (score < 0.18) continue;
    edges.push({
      id: `computed-${from.id}-${to.id}`,
      from_hold_id: from.id,
      to_hold_id: to.id,
      source: "computed_2d",
      score: round(score),
      reach_ratio: round(reachRatio),
      rationale: `Plausible 2D transition at ${reachRatio.toFixed(2)} of the visible limb-reach envelope; wall depth and grip quality are unknown.`,
    });
  }
  return edges;
}

function uniqueObservedPath(sequence: CandidateContactEvent[]) {
  return sequence.reduce<string[]>((path, event) => {
    if (path.at(-1) !== event.holdId) path.push(event.holdId);
    return path;
  }, []);
}

function computedPath(holds: Hold[], edges: RouteGraphEdge[]): string[] {
  if (holds.length < 2) return [];
  const ordered = [...holds].sort((left, right) => holdCenter(right).y - holdCenter(left).y);
  const explicitStarts = holds.filter((hold) => hold.role === "start");
  const explicitFinishes = holds.filter((hold) => hold.role === "finish");
  const starts = explicitStarts.length ? explicitStarts : ordered.slice(0, Math.min(2, ordered.length));
  const finishIds = new Set((explicitFinishes.length ? explicitFinishes : [ordered.at(-1)!]).map((hold) => hold.id));
  const frontier = starts.map((hold) => ({ id: hold.id, cost: 0, path: [hold.id] }));
  const adjacency = new Map<string, RouteGraphEdge[]>();
  edges.filter((edge) => edge.source !== "observed_failed").forEach((edge) => {
    const outgoing = adjacency.get(edge.from_hold_id) ?? [];
    outgoing.push(edge);
    adjacency.set(edge.from_hold_id, outgoing);
  });
  const best = new Map<string, number>();
  while (frontier.length) {
    frontier.sort((left, right) => left.cost - right.cost);
    const current = frontier.shift()!;
    if (finishIds.has(current.id) && current.path.length > 1) return current.path;
    if ((best.get(current.id) ?? Infinity) <= current.cost) continue;
    best.set(current.id, current.cost);
    (adjacency.get(current.id) ?? []).filter((edge) => !current.path.includes(edge.to_hold_id)).forEach((edge) => {
      frontier.push({ id: edge.to_hold_id, cost: current.cost + (1.05 - edge.score), path: [...current.path, edge.to_hold_id] });
    });
  }
  return [];
}

export function buildRouteBetaGraph(
  holds: Hold[],
  sequences: Record<AttemptKind, CandidateContactEvent[]>,
  poseFrames: PoseEvidenceFrame[],
  hasReference: boolean,
): RouteGraph {
  const byId = new Map(holds.map((hold) => [hold.id, hold]));
  const reach = estimateReachEnvelope(poseFrames);
  const observed = observedEdges(sequences, byId, reach);
  const torsoScale = reach?.torsoScale ?? null;
  const computed = reach ? computedEdges(holds, reach, observed) : [];
  const edges = [...observed, ...computed].sort((left, right) => right.score - left.score || left.id.localeCompare(right.id));
  const referencePath = hasReference ? uniqueObservedPath(sequences.reference) : [];
  const suggestedPath = referencePath.length >= 2 ? referencePath : torsoScale ? computedPath(holds, edges) : [];
  const source = referencePath.length >= 2 ? "reference_observed" : suggestedPath.length >= 2 ? "computed_2d" : "unavailable";
  const currentHold = uniqueObservedPath(sequences.failed).at(-1) ?? suggestedPath[0];
  const nextOptions = edges.filter((edge) => !currentHold || edge.from_hold_id === currentHold).slice(0, 3);
  const orderedByHeight = [...holds].sort((left, right) => holdCenter(right).y - holdCenter(left).y);
  const hasStart = holds.some((hold) => hold.role === "start");
  const hasFinish = holds.some((hold) => hold.role === "finish");
  const inferredStarts = new Set(hasStart ? [] : orderedByHeight.slice(0, Math.min(2, orderedByHeight.length)).map((hold) => hold.id));
  const inferredFinish = hasFinish ? undefined : orderedByHeight.at(-1)?.id;
  return {
    nodes: holds.map((hold) => ({
      hold_id: hold.id,
      centroid: [holdCenter(hold).x, holdCenter(hold).y],
      role: inferredStarts.has(hold.id) ? "start" : inferredFinish === hold.id ? "finish" : hold.role,
      role_source: hold.role === "start" || hold.role === "finish" ? "confirmed" : inferredStarts.has(hold.id) || inferredFinish === hold.id ? "inferred" : "unassigned",
    })),
    edges,
    suggested: {
      source,
      hold_ids: suggestedPath,
      confidence: source === "reference_observed" ? "medium" : source === "computed_2d" ? "low" : "insufficient",
      next_options: nextOptions,
      assumptions: [
        "Distances are measured in a single 2D camera view.",
        "Grip quality, wall angle, depth, force, and fatigue are not modeled.",
        ...(torsoScale ? [] : ["Visible pose scale was insufficient, so computed beta is withheld."]),
      ],
    },
  };
}
