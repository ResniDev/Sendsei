import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/**
 * The landing page and the sample review, checked at their source.
 *
 * These used to render through `../dist/server/index.js` — the Cloudflare
 * Worker bundle from the vinext starter, which `next build` does not produce,
 * so both tests failed at import and asserted nothing. Rendering App Router
 * server components outside Next is not worth the harness, so instead we assert
 * on the two things those tests actually protected: the landing copy, and the
 * sample review fixture being valid and self-consistent.
 */

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("keeps the landing page's core copy and hold-logo scene", async () => {
  const [page, hero] = await Promise.all([
    read("../app/page.tsx"),
    read("../app/components/ScrollHero.tsx"),
  ]);
  const source = page + hero;

  assert.match(source, /See the move that changed the send/);
  assert.match(source, /Try the sample review/);
  assert.match(source, /Analyze on my phone/);
  assert.doesNotMatch(source, /codex-preview|SkeletonPreview|react-loading-skeleton/);
});

test("the sample review fixture is valid and every reference resolves", async () => {
  const [evidence, review] = await Promise.all([
    read("../../../packages/fixtures/sample/cv_evidence.json").then(JSON.parse),
    read("../../../packages/fixtures/sample/review.json").then(JSON.parse),
  ]);
  const { validateReviewReferences } = await import("@sendsei/contracts");

  // /review with no job_id renders exactly this pair, and page.tsx throws if
  // the references do not resolve — so a broken fixture is a broken page.
  const validation = validateReviewReferences(evidence, review);
  assert.equal(validation.valid, true, validation.errors.join(", "));

  assert.match(review.first_divergence.observation + review.one_cue, /\S/);
  assert.ok(review.timeline_marks.length > 0, "sample review has no timeline marks");

  // The review screen reads these; a shape change here breaks it silently.
  for (const mark of review.timeline_marks) {
    assert.equal(typeof mark.at_ms, "number", `mark ${mark.id} is missing at_ms`);
    assert.ok(
      ["observed", "calculated", "inferred"].includes(mark.category),
      `mark ${mark.id} has an unknown category: ${mark.category}`,
    );
  }
});

test("the sample fixture declares that it is a fixture", async () => {
  const evidence = await read("../../../packages/fixtures/sample/cv_evidence.json").then(JSON.parse);
  // The /review sample path shows a "sample data" banner; the evidence itself
  // must carry the same admission so the two can never disagree.
  assert.ok(
    evidence.limitations.some((item) => /sample|fixture|hand-authored|synthetic/i.test(item)),
    "sample evidence does not disclose that it is not pipeline output",
  );
});
