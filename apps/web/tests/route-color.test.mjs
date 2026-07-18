import assert from "node:assert/strict";
import test from "node:test";

import {
  componentsToRouteHolds,
  extractRouteColorSwatches,
  oklabDistance,
  rgbToOklab,
  routeMapAlignment,
} from "../lib/analysis/browser-route-color.ts";

function frame(width, height, pixel) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const [red, green, blue] = pixel(x, y);
    const offset = (y * width + x) * 4;
    data.set([red, green, blue, 255], offset);
  }
  return { width, height, data };
}

test("converts RGB to perceptual OKLab and separates route colors", () => {
  const yellow = rgbToOklab(245, 205, 20);
  const shadedYellow = rgbToOklab(205, 170, 18);
  const blue = rgbToOklab(25, 90, 210);
  assert(oklabDistance(yellow, shadedYellow) < oklabDistance(yellow, blue));
});

test("detects saturated hold swatches while excluding a gray wall", () => {
  const image = frame(40, 30, (x, y) => x > 5 && x < 18 && y > 5 && y < 20 ? [245, 200, 20] : [125, 125, 125]);
  const swatches = extractRouteColorSwatches([image, image]);
  assert(swatches.length >= 1);
  assert(oklabDistance(swatches[0].oklab, rgbToOklab(245, 200, 20)) < 0.08);
});

test("vectorizes stable components and preserves large holds", () => {
  const width = 30;
  const height = 30;
  const mask = new Uint8Array(width * height);
  for (let y = 4; y < 12; y += 1) for (let x = 3; x < 13; x += 1) mask[y * width + x] = 1;
  for (let y = 18; y < 24; y += 1) for (let x = 20; x < 27; x += 1) mask[y * width + x] = 1;
  const color = { space: "oklab", value: rgbToOklab(245, 200, 20), display_hex: "#f5c814", tolerance: 0.11 };
  const holds = componentsToRouteHolds(mask, width, height, color);
  assert.equal(holds.length, 2);
  assert(holds.every((hold) => hold.polygon.length === 4 && hold.membership === "target_color"));
});

test("scores fixed-camera route overlap from confirmed polygons", () => {
  const hold = (id, x, y) => ({ id, polygon: [[x, y], [x + .04, y], [x + .04, y + .04], [x, y + .04]], membership: "target_color", confidence: 1, role: "unknown", color: { display_hex: "#ffff00", oklab: [.9, 0, .2], distance: 0 } });
  assert.equal(routeMapAlignment([hold("a", .2, .7), hold("b", .6, .3)], [hold("c", .21, .71), hold("d", .61, .31)]), 1);
  assert.equal(routeMapAlignment([hold("a", .2, .7)], [hold("c", .8, .1)]), 0);
});
