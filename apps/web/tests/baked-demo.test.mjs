import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import test from "node:test";

/**
 * The baked demo is what a judge sees at /review with no job id, and it must
 * work with no worker, no storage and no model call. These check the things
 * that would silently break that: media referenced but not shipped, a stale
 * bake left behind after swapping clips, or the cached run being mistaken for
 * the hand-authored fixture.
 *
 * Regenerate with: python services/cv/scripts/bake_demo.py --job <job-id>
 */

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");
const exists = (path) =>
  access(new URL(path, import.meta.url)).then(() => true, () => false);

const DEMO = "../../../packages/fixtures/demo/";
const PUBLIC = "../public";

test("the baked demo is a real pipeline run, not the hand-authored fixture", async () => {
  const [evidence, meta] = await Promise.all([
    read(`${DEMO}cv_evidence.json`).then(JSON.parse),
    read(`${DEMO}meta.json`).then(JSON.parse),
  ]);

  assert.match(
    evidence.evidence_hash ?? "",
    /^sha256:[0-9a-f]{64}$/,
    "baked demo has no evidence hash, so it cannot be traced to a run",
  );
  assert.match(meta.job_id ?? "", /^job-\d{14}-[0-9a-f]{6}$/);
  assert.ok(meta.pipeline_version, "meta.json is missing pipeline_version");

  // Distinguishing it from the fixture is the point: the fixture is invented.
  const sample = await read("../../../packages/fixtures/sample/cv_evidence.json").then(JSON.parse);
  assert.notEqual(evidence.route.id, sample.route.id);
});

test("every media file the baked demo references is actually shipped", async () => {
  const evidence = await read(`${DEMO}cv_evidence.json`).then(JSON.parse);

  for (const kind of ["failed", "reference"]) {
    const url = evidence.attempts[kind].video_url;
    assert.match(url, /^\/demo\/videos\/.+\.mp4$/, `${kind} video_url is not a demo path`);
    assert.ok(await exists(`${PUBLIC}${url}`), `missing video file for ${kind}: ${url}`);
  }

  // An empty image_url renders an honest placeholder; a non-empty one that
  // 404s renders a broken image in front of a judge.
  for (const frame of evidence.evidence_frames) {
    if (!frame.image_url) continue;
    assert.match(frame.image_url, /^\/demo\/frames\/.+$/);
    assert.ok(
      await exists(`${PUBLIC}${frame.image_url}`),
      `evidence frame ${frame.frame_id} references a file that is not shipped`,
    );
  }
});

test("the baked demo renders the whole review, not a stripped-down one", async () => {
  const [evidence, review] = await Promise.all([
    read(`${DEMO}cv_evidence.json`).then(JSON.parse),
    read(`${DEMO}review.json`).then(JSON.parse),
  ]);
  const { validateReviewReferences } = await import("@sendsei/contracts");

  // page.tsx throws on invalid references, so this failing means a blank page.
  const validation = validateReviewReferences(evidence, review);
  assert.equal(validation.valid, true, validation.errors.join(", "));

  const failed = evidence.attempts.failed;
  assert.ok(failed.phases.length > 0, "no phases — the timeline would be empty");
  assert.ok((failed.key_moments ?? []).length > 0, "no key moments — the hero strip is empty");
  assert.ok(
    failed.phases.some((phase) => (phase.flags ?? []).length > 0),
    "no flags anywhere — the pipeline lane would be empty",
  );
  assert.ok(review.timeline_marks.length > 0, "no timeline marks — the reviewer lane is empty");

  const holds = evidence.route.holds;
  assert.ok(holds.length >= 3, "too few holds to overlay");
  assert.equal(holds.filter((h) => h.role === "finish").length, 1, "expected exactly one finish hold");
});

test("the baked demo discloses that it is a cached run", async () => {
  const evidence = await read(`${DEMO}cv_evidence.json`).then(JSON.parse);
  assert.ok(
    evidence.limitations.some((item) => /cached|static|recording/i.test(item)),
    "baked demo does not disclose that it is a cached run",
  );
});
