import type { HeroHold } from "./hero-holds";

export type HoldMotionMetrics = {
  viewportWidth: number;
  viewportHeight: number;
  finalCenterX: number;
  finalCenterY: number;
  mobile: boolean;
};

export type HoldMotionFrame = {
  x: number;
  y: number;
  scale: number;
  rotation: number;
};

export function clamp01(value: number) {
  return Math.min(1, Math.max(0, value));
}

export function smoothstep(from: number, to: number, value: number) {
  const progress = clamp01((value - from) / (to - from));
  return progress * progress * (3 - 2 * progress);
}

export function holdMotionFrame(
  hold: HeroHold,
  progress: number,
  metrics: HoldMotionMetrics,
): HoldMotionFrame {
  const localProgress = smoothstep(hold.route.start, hold.route.end, clamp01(progress));
  const routeX = metrics.mobile ? hold.route.mobile.x : hold.route.x;
  const routeY = metrics.mobile ? hold.route.mobile.y : hold.route.y;
  const startX = metrics.viewportWidth * routeX / 100;
  const startY = metrics.viewportHeight * routeY / 100;
  const initialX = startX - metrics.finalCenterX;
  const initialY = startY - metrics.finalCenterY;
  const arc = 4 * localProgress * (1 - localProgress);
  const arcScale = metrics.mobile ? .28 : .46;

  return {
    x: initialX * (1 - localProgress) + metrics.viewportWidth * hold.route.arcX / 100 * arc * arcScale,
    y: initialY * (1 - localProgress) + metrics.viewportHeight * hold.route.arcY / 100 * arc * arcScale,
    scale: (metrics.mobile ? hold.route.mobileScale : hold.route.scale) * (1 - localProgress) + localProgress,
    rotation: (metrics.mobile ? hold.route.mobileRotation : hold.route.rotation) * (1 - localProgress),
  };
}
