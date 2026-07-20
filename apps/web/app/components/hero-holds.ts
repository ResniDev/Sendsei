export type NormalizedPoint = {
  x: number;
  y: number;
};

export type HeroHoldTarget = NormalizedPoint & {
  width: number;
  height: number;
};

export type HeroHoldRoute = NormalizedPoint & {
  mobile: NormalizedPoint;
  scale: number;
  mobileScale: number;
  rotation: number;
  arcX: number;
  arcY: number;
  start: number;
  end: number;
};

export type HeroHold = {
  id: string;
  src: string;
  letter: "S" | "E" | "N" | "D" | "S2" | "E2" | "I";
  target: HeroHoldTarget;
  route: HeroHoldRoute;
};

type HoldGeometry = Omit<HeroHold, "route">;

const targets: HoldGeometry[] = [
  { id: "01", src: "/hero/holds-classic/hold-01.png", letter: "D", target: { x: 73.8865, y: 1.7321, width: 24.7162, height: 19.6305 } },
  { id: "02", src: "/hero/holds-classic/hold-02.png", letter: "N", target: { x: 63.2314, y: 5.1963, width: 11.6157, height: 25.8661 } },
  { id: "03", src: "/hero/holds-classic/hold-03.png", letter: "N", target: { x: 49.0830, y: 10.8545, width: 12.9258, height: 38.6836 } },
  { id: "04", src: "/hero/holds-classic/hold-04.png", letter: "D", target: { x: 74.3231, y: 10.9700, width: 11.7031, height: 32.9099 } },
  { id: "05", src: "/hero/holds-classic/hold-05.png", letter: "E", target: { x: 31.9651, y: 13.0485, width: 17.3799, height: 13.3949 } },
  { id: "06", src: "/hero/holds-classic/hold-06.png", letter: "N", target: { x: 57.2926, y: 15.1270, width: 18.4279, height: 30.7159 } },
  { id: "07", src: "/hero/holds-classic/hold-07.png", letter: "E", target: { x: 27.5983, y: 18.2448, width: 11.3537, height: 35.6813 } },
  { id: "08", src: "/hero/holds-classic/hold-08.png", letter: "S", target: { x: 9.3450, y: 19.6305, width: 17.9913, height: 14.5497 } },
  { id: "09", src: "/hero/holds-classic/hold-09.png", letter: "D", target: { x: 80.4367, y: 21.0162, width: 18.2533, height: 22.9792 } },
  { id: "10", src: "/hero/holds-classic/hold-10.png", letter: "S", target: { x: 2.3581, y: 24.4804, width: 25.8515, height: 26.0970 } },
  { id: "11", src: "/hero/holds-classic/hold-11.png", letter: "E", target: { x: 37.8166, y: 25.8661, width: 11.9651, height: 11.2009 } },
  { id: "12", src: "/hero/holds-classic/hold-12.png", letter: "E", target: { x: 34.1485, y: 38.6836, width: 17.9039, height: 15.1270 } },
  { id: "13", src: "/hero/holds-classic/hold-13.png", letter: "S", target: { x: 13.4498, y: 44.2263, width: 16.4192, height: 18.9376 } },
  { id: "14", src: "/hero/holds-classic/hold-14.png", letter: "I", target: { x: 69.8690, y: 44.6882, width: 12.9258, height: 12.2402 } },
  { id: "15", src: "/hero/holds-classic/hold-15.png", letter: "S", target: { x: 1.3100, y: 45.9584, width: 14.3231, height: 17.6674 } },
  { id: "16", src: "/hero/holds-classic/hold-16.png", letter: "E2", target: { x: 50.2183, y: 48.9607, width: 17.3799, height: 12.7021 } },
  { id: "17", src: "/hero/holds-classic/hold-17.png", letter: "E2", target: { x: 46.1135, y: 53.6952, width: 11.8777, height: 37.1824 } },
  { id: "18", src: "/hero/holds-classic/hold-18.png", letter: "S2", target: { x: 28.4716, y: 54.5035, width: 16.7686, height: 13.9723 } },
  { id: "19", src: "/hero/holds-classic/hold-19.png", letter: "I", target: { x: 72.2271, y: 55.4273, width: 11.0917, height: 21.4781 } },
  { id: "20", src: "/hero/holds-classic/hold-20.png", letter: "S2", target: { x: 22.2707, y: 59.0069, width: 25.3275, height: 27.2517 } },
  { id: "21", src: "/hero/holds-classic/hold-21.png", letter: "E2", target: { x: 56.5939, y: 60.7390, width: 11.9651, height: 11.7783 } },
  { id: "22", src: "/hero/holds-classic/hold-22.png", letter: "E2", target: { x: 52.4017, y: 73.6721, width: 19.8253, height: 17.7829 } },
  { id: "23", src: "/hero/holds-classic/hold-23.png", letter: "I", target: { x: 72.8384, y: 76.2125, width: 13.0131, height: 10.6236 } },
  { id: "24", src: "/hero/holds-classic/hold-24.png", letter: "S2", target: { x: 20.8734, y: 80.4850, width: 16.3319, height: 17.5520 } },
  { id: "25", src: "/hero/holds-classic/hold-25.png", letter: "S2", target: { x: 31.8777, y: 83.1409, width: 16.2445, height: 15.1270 } },
];

const routePoints: Array<NormalizedPoint & { mobile: NormalizedPoint }> = [
  { x: 65, y: 16, mobile: { x: 43, y: 13 } },
  { x: 72.208333, y: 8.969570, mobile: { x: 35, y: 16 } },
  { x: 71.385417, y: 25.672613, mobile: { x: 43, y: 21 } },
  { x: 76.031250, y: 26.685205, mobile: { x: 30, y: 25 } },
  { x: 64, y: 28, mobile: { x: 18, y: 29 } },
  { x: 48.072917, y: 49.320042, mobile: { x: 38, y: 28 } },
  { x: 37.239583, y: 49.998951, mobile: { x: 50, y: 29 } },
  { x: 14.906250, y: 82.077650, mobile: { x: 16, y: 35 } },
  { x: 71.833333, y: 69.892970, mobile: { x: 70, y: 29 } },
  { x: 3.229167, y: 72.770199, mobile: { x: 26, y: 38 } },
  { x: 76.802083, y: 83.824764, mobile: { x: 57, y: 33 } },
  { x: 54.364583, y: 81.800630, mobile: { x: 66, y: 39 } },
  { x: 92.781250, y: 74.054565, mobile: { x: 18, y: 44 } },
  { x: 91.135417, y: 48.753410, mobile: { x: 84, y: 34 } },
  { x: 2, y: 92, mobile: { x: 28, y: 48 } },
  { x: 56.364583, y: 70.912907, mobile: { x: 57, y: 44 } },
  { x: 33.312500, y: 68.259182, mobile: { x: 47, y: 48 } },
  { x: 95.125000, y: 57.599161, mobile: { x: 36, y: 43 } },
  { x: 76.104167, y: 44.371459, mobile: { x: 78, y: 42 } },
  { x: 44.166667, y: 61.401889, mobile: { x: 10, y: 48 } },
  { x: 26, y: 40.298006, mobile: { x: 67, y: 48 } },
  { x: 63.770833, y: 92, mobile: { x: 62, y: 49 } },
  { x: 83.375000, y: 54.915005, mobile: { x: 84, y: 48 } },
  { x: 23.010417, y: 71.118573, mobile: { x: 34, y: 51 } },
  { x: 23.781250, y: 55.210913, mobile: { x: 42, y: 47 } },
];

const scales = [.55, .45, .70, .42, .48, .78, .40, .48, .42, .48, .58, .48, .47, .72, .52, .50, .52, .50, .48, .48, .90, .80, .58, .48, .50];
const rotations = [-7, 96, -36, 7, -5, -24, -6, 5, -7, 6, -5, 7, -6, 5, -7, 6, 25, 7, -131, 5, -7, -149, -5, 7, -6];
const arcs: NormalizedPoint[] = [
  { x: -6, y: 2 }, { x: 11, y: 3 }, { x: -5, y: 2 }, { x: 6, y: 2 }, { x: -2, y: 2 },
  { x: 14, y: 5 }, { x: -3, y: 2 }, { x: -2, y: -2 }, { x: -12, y: -4 }, { x: -2, y: 2 },
  { x: 3, y: -2 }, { x: -3, y: 2 }, { x: 2, y: -2 }, { x: 10, y: 3 }, { x: -2, y: 2 },
  { x: 3, y: -2 }, { x: -2, y: 2 }, { x: 2, y: -2 }, { x: 4, y: 2 }, { x: -2, y: -2 },
  { x: 2, y: 2 }, { x: -3, y: -2 }, { x: -6, y: -5 }, { x: 2, y: -2 }, { x: -2, y: 2 },
];

const letterWindows: Record<HeroHold["letter"], [number, number]> = {
  S: [.28, .46], E: [.38, .56], N: [.48, .66], D: [.58, .76],
  S2: [.34, .54], E2: [.50, .70], I: [.60, .805],
};

export const HERO_HOLDS: HeroHold[] = targets.map((hold, index) => {
  const siblingsBefore = targets.slice(0, index).filter((candidate) => candidate.letter === hold.letter).length;
  const [groupStart, groupEnd] = letterWindows[hold.letter];
  const route = routePoints[index];
  const scale = scales[index];
  return {
    ...hold,
    route: {
      ...route,
      scale,
      mobileScale: Math.min(.66, scale + .10),
      rotation: rotations[index],
      arcX: arcs[index].x,
      arcY: arcs[index].y,
      start: groupStart + siblingsBefore * .007,
      end: groupEnd + siblingsBefore * .007,
    },
  };
});

export const HERO_LOGO_ASPECT = 1145 / 866;
