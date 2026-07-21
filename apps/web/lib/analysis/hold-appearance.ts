import type { Hold } from "../../../../packages/contracts/src/index.ts";

export type HoldAppearance = NonNullable<Hold["appearance"]>;

const round = (value: number) => Math.round(value * 1_000_000) / 1_000_000;

function polygonArea(polygon: [number, number][]) {
  return Math.abs(polygon.reduce((total, point, index) => {
    const next = polygon[(index + 1) % polygon.length];
    return total + point[0] * next[1] - next[0] * point[1];
  }, 0)) / 2;
}

/**
 * Classifies only visible 2D silhouette scale/aspect. Grip type remains unknown
 * because jug/crimp/sloper/pinch/pocket depends on depth, lip, texture, and use.
 */
export function classifyVisibleHoldShape(
  polygon: [number, number][],
  source: HoldAppearance["source"],
): HoldAppearance {
  if (source === "endpoint_zone_only" || polygon.length < 3) return {
    visible_shape: "unclassified",
    grip_type: "unknown",
    source,
    confidence: 0,
    note: "A stationary limb zone is not a segmented wall hold, so appearance and grip type are withheld.",
  };
  const xs = polygon.map((point) => point[0]);
  const ys = polygon.map((point) => point[1]);
  const width = Math.max(...xs) - Math.min(...xs);
  const height = Math.max(...ys) - Math.min(...ys);
  const area = polygonArea(polygon);
  const aspect = Math.max(width, height) / Math.max(0.000001, Math.min(width, height));
  const visibleShape = aspect >= 2.2
    ? "elongated"
    : area >= 0.012
      ? "large_volume"
      : area <= 0.0015
        ? "small_feature"
        : "compact";
  const confidence = visibleShape === "elongated"
    ? Math.min(0.9, 0.55 + (aspect - 2.2) * 0.12)
    : visibleShape === "large_volume"
      ? Math.min(0.9, 0.6 + (area - 0.012) * 8)
      : 0.62;
  return {
    visible_shape: visibleShape,
    grip_type: "unknown",
    source,
    confidence: round(confidence),
    note: "Visible silhouette classification only. Grip type requires a clear hold crop or user confirmation.",
  };
}
