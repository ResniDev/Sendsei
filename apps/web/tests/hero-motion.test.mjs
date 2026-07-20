import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

import { HERO_HOLDS } from "../app/components/hero-holds.ts";
import { clamp01, holdMotionFrame, smoothstep } from "../app/components/hero-motion.ts";

test("ships the classic Sendsei mark as unique, bounded physical holds", () => {
  assert.equal(HERO_HOLDS.length, 25);
  assert.equal(new Set(HERO_HOLDS.map((hold) => hold.id)).size, 25);
  assert.equal(new Set(HERO_HOLDS.map((hold) => hold.src)).size, 25);

  for (const hold of HERO_HOLDS) {
    assert(hold.target.x >= 0 && hold.target.y >= 0);
    assert(hold.target.width > 0 && hold.target.height > 0);
    assert(hold.target.x + hold.target.width <= 100);
    assert(hold.target.y + hold.target.height <= 100);
    assert(hold.route.start >= .28 && hold.route.end <= .82);
    assert(hold.route.start < hold.route.end);
    assert(hold.route.mobile.x >= 0 && hold.route.mobile.x <= 100);
    assert(hold.route.mobile.y >= 0 && hold.route.mobile.y <= 100);
    assert(existsSync(new URL(`../public${hold.src}`, import.meta.url)));
  }

  assert(existsSync(new URL("../public/hero/sendsei-holds-logo-classic-clean.png", import.meta.url)));
});

test("opening route anchors remain separated on desktop and mobile", () => {
  for (let index = 0; index < HERO_HOLDS.length; index += 1) {
    for (let candidate = index + 1; candidate < HERO_HOLDS.length; candidate += 1) {
      const first = HERO_HOLDS[index].route;
      const second = HERO_HOLDS[candidate].route;
      const desktopDistance = Math.hypot(first.x - second.x, first.y - second.y);
      const mobileDistance = Math.hypot(first.mobile.x - second.mobile.x, first.mobile.y - second.mobile.y);
      assert(desktopDistance >= 3, `${index} and ${candidate} collide on desktop`);
      assert(mobileDistance >= 5, `${index} and ${candidate} collide on mobile`);
    }
  }
});

test("clamps hero progress and lands every hold exactly on the logo", () => {
  assert.equal(clamp01(-1), 0);
  assert.equal(clamp01(2), 1);
  assert.equal(smoothstep(.2, .8, .1), 0);
  assert.equal(smoothstep(.2, .8, .9), 1);

  for (const hold of HERO_HOLDS) {
    const final = holdMotionFrame(hold, 1, {
      viewportWidth: 1440,
      viewportHeight: 900,
      finalCenterX: 900,
      finalCenterY: 400,
      mobile: false,
    });
    assert(Math.abs(final.x) === 0);
    assert(Math.abs(final.y) === 0);
    assert.equal(final.scale, 1);
    assert(Math.abs(final.rotation) === 0);
  }
});

test("reduced-motion CSS removes the oversized scroll scene", () => {
  const css = readFileSync(new URL("../app/components/ScrollHero.module.css", import.meta.url), "utf8");
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
  assert.match(css, /height:\s*100svh/);
});
