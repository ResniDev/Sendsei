/* eslint-disable @next/next/no-img-element -- responsive pictures and independently transformed transparent hold layers require native images */
"use client";

import Link from "next/link";
import { type CSSProperties, useLayoutEffect, useRef } from "react";
import { HERO_HOLDS, type HeroHold } from "./hero-holds";
import { clamp01, holdMotionFrame, smoothstep } from "./hero-motion";
import styles from "./ScrollHero.module.css";

type HeroStyle = CSSProperties & {
  "--wall-gray-opacity": number;
  "--wall-scale": number;
  "--copy-detail-opacity": number;
  "--route-label-opacity": number;
  "--logo-lock-opacity": number;
  "--hold-layer-opacity": number;
  "--progress": number;
};

type RoutePlacement = {
  x: number;
  y: number;
  scale: number;
  rotation: number;
};

type SavedRoutePlacements = Record<string, {
  desktop?: RoutePlacement;
  mobile?: RoutePlacement;
}>;

const ROUTE_PLACEMENT_KEY = "sendsei-hero-route-placement-v1";

function finitePlacement(value: unknown): value is RoutePlacement {
  if (!value || typeof value !== "object") return false;
  const placement = value as RoutePlacement;
  return [placement.x, placement.y, placement.scale, placement.rotation].every(Number.isFinite);
}

function withPlacement(hold: HeroHold, placement: RoutePlacement | undefined, mobile: boolean): HeroHold {
  if (!placement) return hold;
  return {
    ...hold,
    route: {
      ...hold.route,
      x: mobile ? hold.route.x : placement.x,
      y: mobile ? hold.route.y : placement.y,
      mobile: mobile ? { x: placement.x, y: placement.y } : hold.route.mobile,
      scale: mobile ? hold.route.scale : placement.scale,
      mobileScale: mobile ? placement.scale : hold.route.mobileScale,
      rotation: placement.rotation,
    },
  };
}

export function ScrollHero() {
  const heroRef = useRef<HTMLElement>(null);
  const logoRef = useRef<HTMLDivElement>(null);
  const holdRefs = useRef<Array<HTMLImageElement | null>>([]);

  useLayoutEffect(() => {
    const hero = heroRef.current;
    const logo = logoRef.current;
    if (!hero || !logo) return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const mobile = window.matchMedia("(max-width: 900px)");
    let frameId = 0;
    let displayedProgress = 0;
    let targetProgress = 0;
    let lastFrameTime = performance.now();
    let logoRect = logo.getBoundingClientRect();
    let placements: SavedRoutePlacements = {};

    try {
      const stored = JSON.parse(window.localStorage.getItem(ROUTE_PLACEMENT_KEY) ?? "{}") as SavedRoutePlacements;
      placements = Object.fromEntries(Object.entries(stored).map(([id, modes]) => [id, {
        desktop: finitePlacement(modes.desktop) ? modes.desktop : undefined,
        mobile: finitePlacement(modes.mobile) ? modes.mobile : undefined,
      }]));
    } catch {
      placements = {};
    }

    const measure = () => {
      logoRect = logo.getBoundingClientRect();
    };

    const render = (progress: number) => {
      const viewportWidth = window.innerWidth;
      const viewportHeight = window.innerHeight;
      const isMobile = mobile.matches;
      const grayProgress = smoothstep(.12, .36, progress);
      const focusOut = smoothstep(.27, .54, progress);
      const focusIn = smoothstep(.80, .97, progress);
      const logoLock = smoothstep(.82, .91, progress);
      const detailOpacity = 1 - focusOut * .58 + focusIn * .58;
      const style = hero.style as unknown as HeroStyle;

      style.setProperty("--wall-gray-opacity", grayProgress.toFixed(4));
      style.setProperty("--wall-scale", (1 + smoothstep(.12, .82, progress) * .022).toFixed(4));
      style.setProperty("--copy-detail-opacity", detailOpacity.toFixed(4));
      style.setProperty("--route-label-opacity", (1 - smoothstep(.07, .25, progress)).toFixed(4));
      style.setProperty("--logo-lock-opacity", logoLock.toFixed(4));
      style.setProperty("--hold-layer-opacity", (1 - logoLock).toFixed(4));
      style.setProperty("--progress", progress.toFixed(4));

      HERO_HOLDS.forEach((hold, index) => {
        const node = holdRefs.current[index];
        if (!node) return;

        const finalCenterX = logoRect.left + (hold.target.x + hold.target.width / 2) / 100 * logoRect.width;
        const finalCenterY = logoRect.top + (hold.target.y + hold.target.height / 2) / 100 * logoRect.height;
        const placement = isMobile ? placements[hold.id]?.mobile : placements[hold.id]?.desktop;
        const motion = holdMotionFrame(withPlacement(hold, placement, isMobile), progress, {
          viewportWidth,
          viewportHeight,
          finalCenterX,
          finalCenterY,
          mobile: isMobile,
        });

        node.style.transform = `translate3d(${motion.x.toFixed(2)}px, ${motion.y.toFixed(2)}px, 0) rotate(${motion.rotation.toFixed(2)}deg) scale(${motion.scale.toFixed(4)})`;
      });
    };

    const readProgress = () => {
      const bounds = hero.getBoundingClientRect();
      const travel = Math.max(1, hero.offsetHeight - window.innerHeight);
      targetProgress = clamp01(-bounds.top / travel);
    };

    const tick = (time: number) => {
      const elapsed = Math.min(64, time - lastFrameTime);
      lastFrameTime = time;
      const smoothing = 1 - Math.exp(-elapsed / 72);
      displayedProgress += (targetProgress - displayedProgress) * smoothing;

      if (Math.abs(targetProgress - displayedProgress) < .0002) {
        displayedProgress = targetProgress;
      }

      render(displayedProgress);
      if (displayedProgress !== targetProgress) {
        frameId = requestAnimationFrame(tick);
      } else {
        frameId = 0;
      }
    };

    const requestRender = () => {
      readProgress();
      if (!frameId) {
        lastFrameTime = performance.now();
        frameId = requestAnimationFrame(tick);
      }
    };

    const placementEnabled = new URLSearchParams(window.location.search).has("place-holds");
    if (placementEnabled) {
      const editor = hero.querySelector<HTMLElement>("[data-placement-editor]");
      const selectedLabel = editor?.querySelector<HTMLElement>("[data-selected-hold]");
      const modeLabel = editor?.querySelector<HTMLElement>("[data-placement-mode]");
      const status = editor?.querySelector<HTMLElement>("[data-placement-status]");
      let selectedIndex = 0;
      let drag: { pointerId: number; x: number; y: number; placement: RoutePlacement } | null = null;

      const isMobileMode = () => mobile.matches;
      const modeName = (): "mobile" | "desktop" => isMobileMode() ? "mobile" : "desktop";
      const defaultPlacement = (index: number): RoutePlacement => {
        const route = HERO_HOLDS[index].route;
        return {
          x: isMobileMode() ? route.mobile.x : route.x,
          y: isMobileMode() ? route.mobile.y : route.y,
          scale: isMobileMode() ? route.mobileScale : route.scale,
          rotation: route.rotation,
        };
      };
      const currentPlacement = (index: number) => placements[HERO_HOLDS[index].id]?.[modeName()] ?? defaultPlacement(index);
      const showSelection = () => {
        holdRefs.current.forEach((node, index) => {
          if (node) node.toggleAttribute("data-selected", index === selectedIndex);
        });
        const placement = currentPlacement(selectedIndex);
        if (selectedLabel) selectedLabel.textContent = HERO_HOLDS[selectedIndex].id;
        if (modeLabel) modeLabel.textContent = isMobileMode() ? "Mobile route" : "Desktop route";
        if (status) status.textContent = `x ${placement.x.toFixed(1)} · y ${placement.y.toFixed(1)} · size ${placement.scale.toFixed(2)} · ${placement.rotation.toFixed(0)}°`;
      };
      const setPlacement = (index: number, next: RoutePlacement, persist = false) => {
        const id = HERO_HOLDS[index].id;
        placements[id] = {
          ...placements[id],
          [modeName()]: {
            x: Math.max(2, Math.min(98, next.x)),
            y: Math.max(3, Math.min(92, next.y)),
            scale: Math.max(.18, Math.min(1.1, next.scale)),
            rotation: Math.max(-180, Math.min(180, next.rotation)),
          },
        };
        render(0);
        showSelection();
        if (persist) window.localStorage.setItem(ROUTE_PLACEMENT_KEY, JSON.stringify(placements));
      };
      const selectHold = (index: number) => {
        selectedIndex = index;
        showSelection();
      };
      const pointerDown = (event: PointerEvent) => {
        const node = (event.target as HTMLElement).closest<HTMLImageElement>("[data-hold-id]");
        if (!node) return;
        const index = HERO_HOLDS.findIndex((hold) => hold.id === node.dataset.holdId);
        if (index < 0) return;
        selectHold(index);
        drag = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, placement: { ...currentPlacement(index) } };
        node.setPointerCapture(event.pointerId);
        event.preventDefault();
      };
      const pointerMove = (event: PointerEvent) => {
        if (!drag || event.pointerId !== drag.pointerId) return;
        setPlacement(selectedIndex, {
          ...drag.placement,
          x: drag.placement.x + (event.clientX - drag.x) / window.innerWidth * 100,
          y: drag.placement.y + (event.clientY - drag.y) / window.innerHeight * 100,
        });
      };
      const pointerUp = (event: PointerEvent) => {
        if (!drag || event.pointerId !== drag.pointerId) return;
        drag = null;
        window.localStorage.setItem(ROUTE_PLACEMENT_KEY, JSON.stringify(placements));
      };
      const editorClick = async (event: MouseEvent) => {
        const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-action]");
        if (!button) return;
        const current = currentPlacement(selectedIndex);
        switch (button.dataset.action) {
          case "smaller": setPlacement(selectedIndex, { ...current, scale: current.scale - .04 }, true); break;
          case "larger": setPlacement(selectedIndex, { ...current, scale: current.scale + .04 }, true); break;
          case "left": setPlacement(selectedIndex, { ...current, rotation: current.rotation - 5 }, true); break;
          case "right": setPlacement(selectedIndex, { ...current, rotation: current.rotation + 5 }, true); break;
          case "reset":
            placements = {};
            window.localStorage.removeItem(ROUTE_PLACEMENT_KEY);
            render(0);
            showSelection();
            break;
          case "copy":
            try {
              await navigator.clipboard.writeText(JSON.stringify(placements, null, 2));
              if (status) status.textContent = "Layout copied — paste it into Codex when you want it locked in.";
            } catch {
              if (status) status.textContent = "Copy was blocked. Your placement is still saved in this browser.";
            }
            break;
        }
      };
      const keyDown = (event: KeyboardEvent) => {
        if (!event.key.startsWith("Arrow")) return;
        const current = currentPlacement(selectedIndex);
        const step = event.shiftKey ? .25 : 1;
        const x = current.x + (event.key === "ArrowRight" ? step : event.key === "ArrowLeft" ? -step : 0);
        const y = current.y + (event.key === "ArrowDown" ? step : event.key === "ArrowUp" ? -step : 0);
        setPlacement(selectedIndex, { ...current, x, y }, true);
        event.preventDefault();
      };
      const editorResize = () => {
        measure();
        render(0);
        showSelection();
      };

      hero.dataset.motion = "enabled";
      hero.dataset.placement = "enabled";
      measure();
      render(0);
      showSelection();
      logo.addEventListener("pointerdown", pointerDown);
      window.addEventListener("pointermove", pointerMove);
      window.addEventListener("pointerup", pointerUp);
      window.addEventListener("keydown", keyDown);
      window.addEventListener("resize", editorResize, { passive: true });
      editor?.addEventListener("click", editorClick);

      return () => {
        logo.removeEventListener("pointerdown", pointerDown);
        window.removeEventListener("pointermove", pointerMove);
        window.removeEventListener("pointerup", pointerUp);
        window.removeEventListener("keydown", keyDown);
        window.removeEventListener("resize", editorResize);
        editor?.removeEventListener("click", editorClick);
      };
    }

    if (reducedMotion.matches) {
      hero.dataset.motion = "reduced";
      render(1);
      return;
    }

    hero.dataset.motion = "enabled";
    measure();
    readProgress();
    displayedProgress = targetProgress;
    render(displayedProgress);

    const resize = () => {
      measure();
      requestRender();
    };

    window.addEventListener("scroll", requestRender, { passive: true });
    window.addEventListener("resize", resize, { passive: true });

    return () => {
      window.removeEventListener("scroll", requestRender);
      window.removeEventListener("resize", resize);
      if (frameId) cancelAnimationFrame(frameId);
    };
  }, []);

  return (
    <section
      className={styles.hero}
      ref={heroRef}
      aria-labelledby="home-hero-title"
      style={{
        "--wall-gray-opacity": 1,
        "--wall-scale": 1.022,
        "--copy-detail-opacity": 1,
        "--route-label-opacity": 0,
        "--logo-lock-opacity": 1,
        "--hold-layer-opacity": 0,
        "--progress": 1,
      } as HeroStyle}
    >
      <div className={styles.sticky}>
        <div className={styles.wallMedia} aria-hidden="true">
          <picture className={styles.wallPicture}>
            <source media="(max-width: 900px)" srcSet="/hero/wall-mobile-color.webp" />
            <img src="/hero/wall-desktop-color.webp" alt="" fetchPriority="high" />
          </picture>
          <picture className={`${styles.wallPicture} ${styles.wallGray}`}>
            <source media="(max-width: 900px)" srcSet="/hero/wall-mobile-gray.webp" />
            <img src="/hero/wall-desktop-gray.webp" alt="" />
          </picture>
        </div>

        <div className={styles.wallVignette} aria-hidden="true" />

        <div className={styles.logoPlane} ref={logoRef} aria-hidden="true">
          <img className={styles.staticLogo} src="/hero/sendsei-holds-logo-classic-clean.png" alt="" />
          <div className={styles.animatedHolds}>
            {HERO_HOLDS.map((hold, index) => (
              <img
                className={styles.hold}
                key={hold.id}
                ref={(node) => { holdRefs.current[index] = node; }}
                src={hold.src}
                alt=""
                draggable={false}
                data-hold-id={hold.id}
                data-letter={hold.letter}
                style={{
                  left: `${hold.target.x}%`,
                  top: `${hold.target.y}%`,
                  width: `${hold.target.width}%`,
                  height: `${hold.target.height}%`,
                  zIndex: index + 1,
                }}
              />
            ))}
          </div>
        </div>

        <div className={styles.placementEditor} data-placement-editor aria-label="Route placement controls">
          <div>
            <strong>Place the blue route</strong>
            <span><b data-placement-mode>Desktop route</b> · hold <b data-selected-hold>01</b></span>
          </div>
          <p>Drag a hold. Arrow keys nudge it; Shift + arrow is precise.</p>
          <div className={styles.placementActions}>
            <button type="button" data-action="smaller" aria-label="Make selected hold smaller">Size −</button>
            <button type="button" data-action="larger" aria-label="Make selected hold larger">Size +</button>
            <button type="button" data-action="left" aria-label="Rotate selected hold left">Rotate −</button>
            <button type="button" data-action="right" aria-label="Rotate selected hold right">Rotate +</button>
            <button type="button" data-action="reset">Reset</button>
            <button type="button" data-action="copy">Copy layout</button>
            <Link href="/">Done</Link>
          </div>
          <small data-placement-status />
        </div>

        <div className={styles.copy}>
          <p className={styles.eyebrow}>Game review for climbers</p>
          <h1 id="home-hero-title">See the move that changed the send.</h1>
          <div className={styles.copyDetails}>
            <p className={styles.lede}>
              Sendsei reviews one climbing attempt like game film—highlighting a priority moment and one cue. Add a successful reference when you want direct comparison.
            </p>
            <div className={styles.actions}>
              <Link className={`${styles.button} ${styles.primary}`} href="/review">Try the sample review</Link>
              <Link className={`${styles.button} ${styles.secondary}`} href="/analyze">Analyze on my phone</Link>
            </div>
            <p className={styles.trust}><span /> Evidence first · no fake send scores · no account required</p>
          </div>
        </div>

        <div className={styles.routeLabel} aria-hidden="true">
          <span>Blue problem</span>
          <strong>Set the route</strong>
        </div>

        <div className={styles.scrollCue} aria-hidden="true">
          <span>Scroll to reveal</span>
          <i><b /></i>
        </div>
      </div>
    </section>
  );
}
