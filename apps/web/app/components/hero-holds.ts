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
  mobileRotation: number;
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
  { id: "15", src: "/hero/holds-classic/hold-15-repaired.png", letter: "S", target: { x: 1.3100, y: 45.9584, width: 14.3231, height: 17.6674 } },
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
  { x: 65, y: 16, mobile: { x: 33.70440125696868, y: 4.28008357814101 } },
  { x: 72.20833333333333, y: 8.969569779643233, mobile: { x: 33.45073662915276, y: 14.372282434682377 } },
  { x: 71.38541666666667, y: 25.67261280167891, mobile: { x: 13.68660606458349, y: 24.231953130518924 } },
  { x: 76.03125, y: 26.685204616998952, mobile: { x: 93.13818058067687, y: 39.37110652500226 } },
  { x: 64, y: 28, mobile: { x: 18.095221773522926, y: 35.74188600820826 } },
  { x: 48.072916666666664, y: 49.320041972717725, mobile: { x: 47.29559874303132, y: 19.047551723125853 } },
  { x: 37.23958333333333, y: 49.99895068205666, mobile: { x: 95.44515517151473, y: 63.76339705003415 } },
  { x: 14.906250000000002, y: 82.07764952780691, mobile: { x: 70.48254520453295, y: 85.22671725580602 } },
  { x: 71.83333333333333, y: 69.89296956977964, mobile: { x: 38.75645535663494, y: 28.069877582821036 } },
  { x: 3.229166666666668, y: 72.77019937040923, mobile: { x: 74.54369117218314, y: 44.04580905268101 } },
  { x: 76.80208333333334, y: 83.82476390346275, mobile: { x: 95.90923542295492, y: 11.038686681465553 } },
  { x: 54.36458333333333, y: 81.80062959076601, mobile: { x: 66.52414793116591, y: 27.779054618196234 } },
  { x: 92.78125000000001, y: 74.05456453305354, mobile: { x: 81.26171912035896, y: 70.74107285796619 } },
  { x: 91.13541666666666, y: 48.753410283315844, mobile: { x: 56.37140692553473, y: 4.3522866671202625 } },
  { x: 2, y: 92, mobile: { x: 86.35399588619444, y: 79.53598683482294 } },
  { x: 56.364583333333336, y: 70.91290661070305, mobile: { x: 84.88679993268356, y: 61.09103777108948 } },
  { x: 33.3125, y: 68.25918153200419, mobile: { x: 63.26729872620222, y: 60.20787506937329 } },
  { x: 95.12500000000001, y: 57.59916054564533, mobile: { x: 60.78826393201513, y: 77.87966401980874 } },
  { x: 76.10416666666667, y: 44.371458551941245, mobile: { x: 78.77463538901318, y: 52.23136993574966 } },
  { x: 44.166666666666664, y: 61.40188877229801, mobile: { x: 54.41231292428322, y: 41.37286610420936 } },
  { x: 25.999999999999993, y: 40.298006295907655, mobile: { x: 93.85395768545207, y: 48.34879757406933 } },
  { x: 65.38541666666667, y: 92, mobile: { x: 95.02355884632841, y: 72.02436367299791 } },
  { x: 83.375, y: 54.915005246589715, mobile: { x: 50.17434325727445, y: 92 } },
  { x: 23.01041666666667, y: 71.11857292759706, mobile: { x: 90.80643840900902, y: 92 } },
  { x: 23.781249999999996, y: 55.2109129066107, mobile: { x: 72.72712351974931, y: 32.001744338072065 } },
];

const scales = [.55, .45, .70, .42, .48, .78, .40, .48, .42, .48, .58, .48, .47, .72, .52, .50, .52, .50, .48, .48, .90, .84, .58, .48, .50];
const mobileScales = [1.1, .55, .94, .96, .98, 1.1, .50, .58, .60, .58, .66, .70, .33, .66, 1.1, .60, .62, .64, .58, .86, 1.1, .74, 1.1, .66, 1.1];
const rotations = [-7, 96, -36, 7, -5, -24, -6, 5, -7, 6, -5, 7, -6, 5, -7, 6, 25, 7, -131, 5, -7, 20, -5, 7, -6];
const mobileRotations = [-57, -44, -21, 7, 0, -24, -6, 5, 18, 6, -5, -3, -6, 5, -7, 6, -40, 22, -131, 0, -42, 6, 25, 7, -6];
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
      mobileScale: mobileScales[index],
      rotation: rotations[index],
      mobileRotation: mobileRotations[index],
      arcX: arcs[index].x,
      arcY: arcs[index].y,
      start: groupStart + siblingsBefore * .007,
      end: groupEnd + siblingsBefore * .007,
    },
  };
});

export const HERO_LOGO_ASPECT = 1145 / 866;
