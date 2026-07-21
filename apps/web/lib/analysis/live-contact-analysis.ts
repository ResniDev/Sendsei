import type { ConfirmedRouteMap } from "@sendsei/contracts";
import type { PoseLandmarkSample } from "./pose-evidence";

export type CandidateContact = { holdId: string; endpoint: "left_hand" | "right_hand" | "left_foot" | "right_foot" };
type Track = { point: [number, number]; sinceMs: number; lastMs: number; holdId: string };

function pointInPolygon(point: [number, number], polygon: [number, number][]) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];
    if ((yi > point[1]) !== (yj > point[1]) && point[0] < ((xj - xi) * (point[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function createCandidateContactTracker(persistenceMs = 220, maximumVelocityPerSecond = 0.65) {
  const tracks = new Map<CandidateContact["endpoint"], Track>();
  return (points: Array<PoseLandmarkSample | null>, route: ConfirmedRouteMap, nowMs: number): CandidateContact[] => {
    const endpoints: Array<[CandidateContact["endpoint"], PoseLandmarkSample | null | undefined]> = [
      ["left_hand", points[5]], ["right_hand", points[6]], ["left_foot", points[15] ?? points[13]], ["right_foot", points[16] ?? points[14]],
    ];
    const candidates: CandidateContact[] = [];
    for (const [endpoint, sample] of endpoints) {
      if (!sample || sample[2] < 0.5) { tracks.delete(endpoint); continue; }
      const point: [number, number] = [sample[0], sample[1]];
      const hold = route.holds.find((item) => pointInPolygon(point, item.polygon));
      if (!hold) { tracks.delete(endpoint); continue; }
      const previous = tracks.get(endpoint);
      const elapsed = previous ? Math.max(1, nowMs - previous.lastMs) : 0;
      const velocity = previous && previous.holdId === hold.id
        ? Math.hypot(point[0] - previous.point[0], point[1] - previous.point[1]) / (elapsed / 1_000)
        : Number.POSITIVE_INFINITY;
      const sinceMs = previous?.holdId === hold.id ? previous.sinceMs : nowMs;
      tracks.set(endpoint, { point, sinceMs, lastMs: nowMs, holdId: hold.id });
      if (nowMs - sinceMs >= persistenceMs && velocity <= maximumVelocityPerSecond) candidates.push({ holdId: hold.id, endpoint });
    }
    return candidates;
  };
}
