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
  assert.equal(HERO_HOLDS.find((hold) => hold.id === "15")?.src, "/hero/holds-classic/hold-15-repaired.png");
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

test("locks the approved mobile route while preserving the desktop snapshot", () => {
  const first = HERO_HOLDS.find((hold) => hold.id === "01")?.route;
  const middle = HERO_HOLDS.find((hold) => hold.id === "13")?.route;
  const last = HERO_HOLDS.find((hold) => hold.id === "25")?.route;

  assert.deepEqual(
    { point: first?.mobile, scale: first?.mobileScale, rotation: first?.mobileRotation },
    { point: { x: 33.70440125696868, y: 4.28008357814101 }, scale: 1.1, rotation: -57 },
  );
  assert.deepEqual(
    { point: middle?.mobile, scale: middle?.mobileScale, rotation: middle?.mobileRotation },
    { point: { x: 81.26171912035896, y: 70.74107285796619 }, scale: .33, rotation: -6 },
  );
  assert.deepEqual(
    { point: last?.mobile, scale: last?.mobileScale, rotation: last?.mobileRotation },
    { point: { x: 72.72712351974931, y: 32.001744338072065 }, scale: 1.1, rotation: -6 },
  );

  assert.equal(first?.rotation, -7);
  assert.deepEqual(
    HERO_HOLDS.find((hold) => hold.id === "22")?.route,
    {
      x: 65.38541666666667,
      y: 92,
      mobile: { x: 95.02355884632841, y: 72.02436367299791 },
      scale: .84,
      mobileScale: .74,
      rotation: 20,
      mobileRotation: 6,
      arcX: -3,
      arcY: -2,
      start: .521,
      end: .721,
    },
  );
});

test("invalidates browser drafts from before the independent mobile layout", () => {
  const component = readFileSync(new URL("../app/components/ScrollHero.tsx", import.meta.url), "utf8");
  assert.match(component, /sendsei-hero-route-placement-v4/);
  assert.doesNotMatch(component, /sendsei-hero-route-placement-v1/);
  assert.doesNotMatch(component, /sendsei-hero-route-placement-v2/);
  assert.doesNotMatch(component, /sendsei-hero-route-placement-v3/);
});

test("locks independent final-logo defaults for desktop and mobile", () => {
  const component = readFileSync(new URL("../app/components/ScrollHero.tsx", import.meta.url), "utf8");
  assert.match(component, /desktop:\s*\{\s*x:\s*40\.47916666666667,\s*y:\s*30\.77859391395593,\s*scale:\s*1\.3500000000000003/);
  assert.match(component, /mobile:\s*\{\s*x:\s*12\.604857181789871,\s*y:\s*37\.96363550573425,\s*scale:\s*1\.5500000000000005/);
});

test("server-renders the hero at its first frame without flashing the completed logo", () => {
  const component = readFileSync(new URL("../app/components/ScrollHero.tsx", import.meta.url), "utf8");
  const initialStyle = component.match(/aria-labelledby="home-hero-title"\s*style=\{\{([\s\S]*?)\}\s*as HeroStyle\}/)?.[1] ?? "";

  assert.match(initialStyle, /"--wall-gray-opacity":\s*0/);
  assert.match(initialStyle, /"--wall-scale":\s*1/);
  assert.match(initialStyle, /"--logo-lock-opacity":\s*0/);
  assert.match(initialStyle, /"--route-highlight":\s*0/);
  assert.match(initialStyle, /"--analysis-glow-opacity":\s*0/);
  assert.match(initialStyle, /"--progress":\s*0/);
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
  assert.match(css, /analysisGlow/);
  assert.match(css, /\.analysisGlow::before,\s*\.analysisShader\s*\{\s*animation:\s*none/);
  assert.match(css, /\.analysisShader\s*\{\s*display:\s*none/);
});

test("the sticky hero follows the dynamic mobile viewport without exposing its fallback", () => {
  const css = readFileSync(new URL("../app/components/ScrollHero.module.css", import.meta.url), "utf8");
  const stickyBlock = css.match(/\.sticky\s*\{([^}]*)\}/)?.[1] ?? "";

  assert.match(stickyBlock, /height:\s*100dvh/);
  assert.doesNotMatch(stickyBlock, /height:\s*100svh/);
});

test("reserves the complete scroll scene before hydration and measures travel against the sticky panel", () => {
  const component = readFileSync(new URL("../app/components/ScrollHero.tsx", import.meta.url), "utf8");
  const css = readFileSync(new URL("../app/components/ScrollHero.module.css", import.meta.url), "utf8");
  const heroBlock = css.match(/\.hero\s*\{([^}]*)\}/)?.[1] ?? "";
  const mobileBlock = css.match(/@media \(max-width: 700px\)\s*\{([\s\S]*?)\n\}/)?.[1] ?? "";

  assert.match(heroBlock, /height:\s*calc\(max\(100dvh,\s*720px\)\s*\+\s*145svh\)/);
  assert.match(mobileBlock, /height:\s*calc\(max\(100dvh,\s*680px\)\s*\+\s*95svh\)/);
  assert.match(component, /hero\.offsetHeight\s*-\s*sticky\.offsetHeight/);
  assert.match(component, /targetProgress\s*===\s*0\s*\|\|\s*targetProgress\s*===\s*1/);
});

test("analysis aura precedes the grayscale sweep and blue-route reveal", () => {
  const component = readFileSync(new URL("../app/components/ScrollHero.tsx", import.meta.url), "utf8");
  const css = readFileSync(new URL("../app/components/ScrollHero.module.css", import.meta.url), "utf8");

  assert.match(component, /analysisGlow\s*=\s*smoothstep\(\.06,\s*\.22,\s*progress\)/);
  assert.match(component, /grayProgress\s*=\s*smoothstep\(\.22,\s*\.50,\s*progress\)/);
  assert.match(component, /routeReveal\s*=\s*smoothstep\(\.49,\s*\.62,\s*progress\)/);
  assert.match(component, /routeGray\s*=\s*grayProgress\s*\*\s*\(1\s*-\s*routeReveal\)/);
  assert.match(component, /assemblyProgress\s*=\s*\.28\s*\+\s*smoothstep\(\.66,\s*\.96,\s*progress\)\s*\*\s*\.54/);
  assert.match(css, /max\(100dvh,\s*720px\)\s*\+\s*145svh/);
  assert.match(css, /max\(100dvh,\s*680px\)\s*\+\s*95svh/);
  assert.match(component, /<PulsingBorder/);
  assert.match(component, /roundness=\{0\}/);
  assert.match(css, /@keyframes\s+analysisShaderBreath/);
  assert.doesNotMatch(css, /\.analysisGlow::after/);
  const shaderBlock = css.match(/\.analysisShader\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.doesNotMatch(shaderBlock, /border-radius/);
  assert.doesNotMatch(css, /analysisGlowBreath|mix-blend-mode:\s*screen/);
  assert.match(css, /mask-image:\s*linear-gradient/);
  assert.match(css, /\.analysisScan/);
  assert.match(css, /\.animatedHolds\s*\{[\s\S]*?opacity:\s*var\(--hold-layer-opacity\)/);
  assert.match(css, /grayscale\(var\(--route-gray\)\)/);
});
