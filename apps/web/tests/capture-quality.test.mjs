import assert from "node:assert/strict";
import test from "node:test";

import { summarizeFrameMeasurements } from "../lib/capture/quality-analyzer.ts";

test("rates a clear, evenly lit phone clip as good", () => {
  const report = summarizeFrameMeasurements(Array.from({ length: 6 }, () => ({
    brightness: 0.54,
    darkPixelRatio: 0.04,
    blownPixelRatio: 0.02,
    detail: 0.62,
  })), "2026-07-17T16:00:00.000Z");

  assert.equal(report.rating, "good");
  assert.equal(report.sample_count, 6);
  assert.deepEqual(report.warnings, []);
});

test("flags a dark, soft phone clip before upload", () => {
  const report = summarizeFrameMeasurements(Array.from({ length: 6 }, () => ({
    brightness: 0.11,
    darkPixelRatio: 0.78,
    blownPixelRatio: 0,
    detail: 0.08,
  })), "2026-07-17T16:00:00.000Z");

  assert.equal(report.rating, "poor");
  assert(report.warnings.some((warning) => warning.includes("dark")));
  assert(report.warnings.some((warning) => warning.includes("blurry")));
});
