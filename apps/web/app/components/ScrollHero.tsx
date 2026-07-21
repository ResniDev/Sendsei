/* eslint-disable @next/next/no-img-element -- responsive pictures and independently transformed transparent hold layers require native images */
"use client";

import Link from "next/link";
import { type CSSProperties, useLayoutEffect, useRef } from "react";
import PulsingBorder from "@/components/ui/pulsing-border";
import { HERO_HOLDS, type HeroHold } from "./hero-holds";
import { clamp01, holdMotionFrame, smoothstep } from "./hero-motion";
import styles from "./ScrollHero.module.css";

type HeroStyle = CSSProperties & {
  "--wall-gray-opacity": number;
  "--wall-gray-head": string;
  "--wall-gray-mid": string;
  "--wall-gray-tail": string;
  "--wall-scale": number;
  "--copy-detail-opacity": number;
  "--route-label-opacity": number;
  "--logo-lock-opacity": number;
  "--hold-layer-opacity": number;
  "--route-gray": number;
  "--route-highlight": number;
  "--analysis-glow-opacity": number;
  "--analysis-scan-opacity": number;
  "--analysis-scan-y": string;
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

// Bump this whenever an approved layout is promoted into the built-in route.
// Otherwise an older browser draft silently overrides the newly locked defaults.
const ROUTE_PLACEMENT_KEY = "sendsei-hero-route-placement-v4";
const LOGO_PLACEMENT_ID = "logo";
const DEFAULT_LOGO_PLACEMENTS: Record<"desktop" | "mobile", RoutePlacement> = {
  desktop: {
    x: 40.47916666666667,
    y: 30.77859391395593,
    scale: 1.3500000000000003,
    rotation: 0,
  },
  mobile: {
    x: 12.604857181789871,
    y: 37.96363550573425,
    scale: 1.5500000000000005,
    rotation: 0,
  },
};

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
      rotation: mobile ? hold.route.rotation : placement.rotation,
      mobileRotation: mobile ? placement.rotation : hold.route.mobileRotation,
    },
  };
}

export function ScrollHero() {
  const heroRef = useRef<HTMLElement>(null);
  const stickyRef = useRef<HTMLDivElement>(null);
  const logoRef = useRef<HTMLDivElement>(null);
  const holdRefs = useRef<Array<HTMLImageElement | null>>([]);

  useLayoutEffect(() => {
    const hero = heroRef.current;
    const sticky = stickyRef.current;
    const logo = logoRef.current;
    if (!hero || !sticky || !logo) return;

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

    const modeName = (): "mobile" | "desktop" => mobile.matches ? "mobile" : "desktop";
    const defaultLogoPlacement = (): RoutePlacement => DEFAULT_LOGO_PLACEMENTS[modeName()];
    const currentLogoPlacement = () => placements[LOGO_PLACEMENT_ID]?.[modeName()] ?? defaultLogoPlacement();
    const defaultLogoWidth = () => {
      if (window.innerWidth <= 700) return window.innerWidth * .49;
      if (window.innerWidth <= 900) return window.innerWidth * .38;
      if (window.innerWidth <= 1050) return Math.min(window.innerWidth * .20, 250);
      return Math.min(window.innerWidth * .18, 340);
    };
    const applyLogoPlacement = () => {
      const placement = currentLogoPlacement();
      logo.style.left = `${placement.x}vw`;
      logo.style.top = `${placement.y}svh`;
      logo.style.width = `${defaultLogoWidth() * placement.scale}px`;
    };

    const measure = () => {
      logoRect = logo.getBoundingClientRect();
    };

    const render = (progress: number) => {
      const viewportWidth = window.innerWidth;
      const viewportHeight = window.innerHeight;
      const isMobile = mobile.matches;
      const analysisGlow = smoothstep(.06, .22, progress);
      const grayProgress = smoothstep(.22, .50, progress);
      const routeReveal = smoothstep(.49, .62, progress);
      const routeGray = grayProgress * (1 - routeReveal);
      const assemblyProgress = .28 + smoothstep(.66, .96, progress) * .54;
      const focusOut = smoothstep(.46, .66, progress);
      const focusIn = smoothstep(.92, .99, progress);
      const logoLock = smoothstep(.96, .99, progress);
      const scanOpacity = smoothstep(.21, .28, progress) * (1 - smoothstep(.47, .53, progress));
      const graySweep = grayProgress * 120;
      const detailOpacity = 1 - focusOut * .58 + focusIn * .58;
      const style = hero.style;

      style.setProperty("--wall-gray-opacity", grayProgress.toFixed(4));
      style.setProperty("--wall-gray-head", `${(graySweep - 20).toFixed(2)}%`);
      style.setProperty("--wall-gray-mid", `${graySweep.toFixed(2)}%`);
      style.setProperty("--wall-gray-tail", `${(graySweep + 20).toFixed(2)}%`);
      style.setProperty("--wall-scale", (1 + smoothstep(.20, .91, progress) * .022).toFixed(4));
      style.setProperty("--copy-detail-opacity", detailOpacity.toFixed(4));
      style.setProperty("--route-label-opacity", (routeReveal * (1 - smoothstep(.72, .84, progress))).toFixed(4));
      style.setProperty("--logo-lock-opacity", logoLock.toFixed(4));
      style.setProperty("--hold-layer-opacity", (1 - logoLock).toFixed(4));
      style.setProperty("--route-gray", routeGray.toFixed(4));
      style.setProperty("--route-highlight", routeReveal.toFixed(4));
      style.setProperty("--analysis-glow-opacity", analysisGlow.toFixed(4));
      style.setProperty("--analysis-scan-opacity", scanOpacity.toFixed(4));
      style.setProperty("--analysis-scan-y", `${(grayProgress * 118 - 9).toFixed(2)}svh`);
      style.setProperty("--progress", progress.toFixed(4));

      HERO_HOLDS.forEach((hold, index) => {
        const node = holdRefs.current[index];
        if (!node) return;

        const finalCenterX = logoRect.left + (hold.target.x + hold.target.width / 2) / 100 * logoRect.width;
        const finalCenterY = logoRect.top + (hold.target.y + hold.target.height / 2) / 100 * logoRect.height;
        const placement = isMobile ? placements[hold.id]?.mobile : placements[hold.id]?.desktop;
        const motion = holdMotionFrame(withPlacement(hold, placement, isMobile), assemblyProgress, {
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
      const travel = Math.max(1, hero.offsetHeight - sticky.offsetHeight);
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

      // The sticky boundary follows the real scroll position. Render its end
      // states immediately so eased motion can never trail into the next section.
      if (targetProgress === 0 || targetProgress === 1) {
        if (frameId) cancelAnimationFrame(frameId);
        frameId = 0;
        displayedProgress = targetProgress;
        render(displayedProgress);
        return;
      }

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
      const editorHandle = editor?.querySelector<HTMLButtonElement>("[data-placement-editor-handle]");
      const editTargetButton = editor?.querySelector<HTMLButtonElement>("[data-action='edit-target']");
      const rotateButtons = editor?.querySelectorAll<HTMLButtonElement>("[data-rotation-action]");
      let selectedIndex = 0;
      let editingLogo = false;
      let drag: { pointerId: number; x: number; y: number; placement: RoutePlacement } | null = null;
      let logoDrag: { pointerId: number; x: number; y: number; placement: RoutePlacement } | null = null;
      let editorDrag: { pointerId: number; x: number; y: number; offsetX: number; offsetY: number } | null = null;
      let editorOffset = { x: 0, y: 0 };

      const isMobileMode = () => mobile.matches;
      const defaultPlacement = (index: number): RoutePlacement => {
        const route = HERO_HOLDS[index].route;
        return {
          x: isMobileMode() ? route.mobile.x : route.x,
          y: isMobileMode() ? route.mobile.y : route.y,
          scale: isMobileMode() ? route.mobileScale : route.scale,
          rotation: isMobileMode() ? route.mobileRotation : route.rotation,
        };
      };
      const currentPlacement = (index: number) => placements[HERO_HOLDS[index].id]?.[modeName()] ?? defaultPlacement(index);
      const showSelection = () => {
        holdRefs.current.forEach((node, index) => {
          if (node) node.toggleAttribute("data-selected", !editingLogo && index === selectedIndex);
        });
        const placement = editingLogo ? currentLogoPlacement() : currentPlacement(selectedIndex);
        if (selectedLabel) selectedLabel.textContent = editingLogo ? "Final logo" : HERO_HOLDS[selectedIndex].id;
        if (modeLabel) modeLabel.textContent = isMobileMode()
          ? `Mobile ${editingLogo ? "logo" : "route"} · desktop unchanged`
          : `Desktop ${editingLogo ? "logo" : "route"} · mobile unchanged`;
        if (editTargetButton) editTargetButton.textContent = editingLogo ? "Edit holds" : "Edit final logo";
        rotateButtons?.forEach((button) => { button.disabled = editingLogo; });
        if (status) status.textContent = editingLogo
          ? `x ${placement.x.toFixed(1)} · y ${placement.y.toFixed(1)} · size ${placement.scale.toFixed(2)}`
          : `x ${placement.x.toFixed(1)} · y ${placement.y.toFixed(1)} · size ${placement.scale.toFixed(2)} · ${placement.rotation.toFixed(0)}°`;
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
      const setLogoPlacement = (next: RoutePlacement, persist = false) => {
        placements[LOGO_PLACEMENT_ID] = {
          ...placements[LOGO_PLACEMENT_ID],
          [modeName()]: {
            x: Math.max(0, Math.min(96, next.x)),
            y: Math.max(0, Math.min(92, next.y)),
            scale: Math.max(.35, Math.min(2, next.scale)),
            rotation: 0,
          },
        };
        applyLogoPlacement();
        measure();
        render(1);
        showSelection();
        if (persist) window.localStorage.setItem(ROUTE_PLACEMENT_KEY, JSON.stringify(placements));
      };
      const pointerDown = (event: PointerEvent) => {
        if (editingLogo) {
          logoDrag = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, placement: { ...currentLogoPlacement() } };
          logo.setPointerCapture(event.pointerId);
          event.preventDefault();
          return;
        }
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
        if (logoDrag && event.pointerId === logoDrag.pointerId) {
          setLogoPlacement({
            ...logoDrag.placement,
            x: logoDrag.placement.x + (event.clientX - logoDrag.x) / window.innerWidth * 100,
            y: logoDrag.placement.y + (event.clientY - logoDrag.y) / window.innerHeight * 100,
          });
          return;
        }
        if (!drag || event.pointerId !== drag.pointerId) return;
        setPlacement(selectedIndex, {
          ...drag.placement,
          x: drag.placement.x + (event.clientX - drag.x) / window.innerWidth * 100,
          y: drag.placement.y + (event.clientY - drag.y) / window.innerHeight * 100,
        });
      };
      const pointerUp = (event: PointerEvent) => {
        if (logoDrag && event.pointerId === logoDrag.pointerId) {
          logoDrag = null;
          window.localStorage.setItem(ROUTE_PLACEMENT_KEY, JSON.stringify(placements));
          return;
        }
        if (!drag || event.pointerId !== drag.pointerId) return;
        drag = null;
        window.localStorage.setItem(ROUTE_PLACEMENT_KEY, JSON.stringify(placements));
      };
      const setEditorOffset = (requestedX: number, requestedY: number) => {
        if (!editor) return;
        const bounds = editor.getBoundingClientRect();
        const edge = 8;
        const deltaX = Math.max(edge - bounds.left, Math.min(window.innerWidth - edge - bounds.right, requestedX - editorOffset.x));
        const deltaY = Math.max(edge - bounds.top, Math.min(window.innerHeight - edge - bounds.bottom, requestedY - editorOffset.y));
        editorOffset = { x: editorOffset.x + deltaX, y: editorOffset.y + deltaY };
        editor.style.setProperty("--placement-editor-x", `${editorOffset.x}px`);
        editor.style.setProperty("--placement-editor-y", `${editorOffset.y}px`);
      };
      const editorPointerDown = (event: PointerEvent) => {
        if (!editorHandle) return;
        editorDrag = {
          pointerId: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          offsetX: editorOffset.x,
          offsetY: editorOffset.y,
        };
        editorHandle.setPointerCapture(event.pointerId);
        editor?.toggleAttribute("data-panel-dragging", true);
        event.preventDefault();
      };
      const editorPointerMove = (event: PointerEvent) => {
        if (!editorDrag || event.pointerId !== editorDrag.pointerId) return;
        setEditorOffset(
          editorDrag.offsetX + event.clientX - editorDrag.x,
          editorDrag.offsetY + event.clientY - editorDrag.y,
        );
      };
      const editorPointerUp = (event: PointerEvent) => {
        if (!editorDrag || event.pointerId !== editorDrag.pointerId) return;
        editorDrag = null;
        editor?.removeAttribute("data-panel-dragging");
      };
      const editorClick = async (event: MouseEvent) => {
        const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-action]");
        if (!button) return;
        const current = editingLogo ? currentLogoPlacement() : currentPlacement(selectedIndex);
        switch (button.dataset.action) {
          case "edit-target":
            editingLogo = !editingLogo;
            hero.toggleAttribute("data-editing-logo", editingLogo);
            applyLogoPlacement();
            measure();
            render(editingLogo ? 1 : 0);
            showSelection();
            break;
          case "smaller":
            if (editingLogo) setLogoPlacement({ ...current, scale: current.scale - .05 }, true);
            else setPlacement(selectedIndex, { ...current, scale: current.scale - .04 }, true);
            break;
          case "larger":
            if (editingLogo) setLogoPlacement({ ...current, scale: current.scale + .05 }, true);
            else setPlacement(selectedIndex, { ...current, scale: current.scale + .04 }, true);
            break;
          case "left": setPlacement(selectedIndex, { ...current, rotation: current.rotation - 5 }, true); break;
          case "right": setPlacement(selectedIndex, { ...current, rotation: current.rotation + 5 }, true); break;
          case "reset":
            placements = {};
            window.localStorage.removeItem(ROUTE_PLACEMENT_KEY);
            applyLogoPlacement();
            measure();
            render(editingLogo ? 1 : 0);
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
        const current = editingLogo ? currentLogoPlacement() : currentPlacement(selectedIndex);
        const step = event.shiftKey ? .25 : 1;
        const x = current.x + (event.key === "ArrowRight" ? step : event.key === "ArrowLeft" ? -step : 0);
        const y = current.y + (event.key === "ArrowDown" ? step : event.key === "ArrowUp" ? -step : 0);
        if (editingLogo) setLogoPlacement({ ...current, x, y }, true);
        else setPlacement(selectedIndex, { ...current, x, y }, true);
        event.preventDefault();
      };
      const editorResize = () => {
        applyLogoPlacement();
        measure();
        render(editingLogo ? 1 : 0);
        showSelection();
        setEditorOffset(editorOffset.x, editorOffset.y);
      };

      hero.dataset.motion = "enabled";
      hero.dataset.placement = "enabled";
      applyLogoPlacement();
      measure();
      render(0);
      showSelection();
      logo.addEventListener("pointerdown", pointerDown);
      window.addEventListener("pointermove", pointerMove);
      window.addEventListener("pointerup", pointerUp);
      window.addEventListener("pointermove", editorPointerMove);
      window.addEventListener("pointerup", editorPointerUp);
      window.addEventListener("pointercancel", editorPointerUp);
      window.addEventListener("keydown", keyDown);
      window.addEventListener("resize", editorResize, { passive: true });
      editor?.addEventListener("click", editorClick);
      editorHandle?.addEventListener("pointerdown", editorPointerDown);

      return () => {
        logo.removeEventListener("pointerdown", pointerDown);
        window.removeEventListener("pointermove", pointerMove);
        window.removeEventListener("pointerup", pointerUp);
        window.removeEventListener("pointermove", editorPointerMove);
        window.removeEventListener("pointerup", editorPointerUp);
        window.removeEventListener("pointercancel", editorPointerUp);
        window.removeEventListener("keydown", keyDown);
        window.removeEventListener("resize", editorResize);
        editor?.removeEventListener("click", editorClick);
        editorHandle?.removeEventListener("pointerdown", editorPointerDown);
      };
    }

    applyLogoPlacement();
    measure();

    if (reducedMotion.matches) {
      hero.dataset.motion = "reduced";
      render(1);
      return;
    }

    hero.dataset.motion = "enabled";
    readProgress();
    displayedProgress = targetProgress;
    render(displayedProgress);

    const resize = () => {
      applyLogoPlacement();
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
        "--wall-gray-head": "100%",
        "--wall-gray-mid": "120%",
        "--wall-gray-tail": "140%",
        "--wall-scale": 1.022,
        "--copy-detail-opacity": 1,
        "--route-label-opacity": 0,
        "--logo-lock-opacity": 1,
        "--hold-layer-opacity": 0,
        "--route-gray": 0,
        "--route-highlight": 1,
        "--analysis-glow-opacity": 1,
        "--analysis-scan-opacity": 0,
        "--analysis-scan-y": "109svh",
        "--progress": 1,
      } as HeroStyle}
    >
      <div className={styles.sticky} ref={stickyRef}>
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
        <div className={styles.analysisGlow} aria-hidden="true">
          <PulsingBorder
            className={styles.analysisShader}
            colors={["#3157ff", "#6857f5", "#2868ff"]}
            colorBack="#00000000"
            roundness={0}
            thickness={.075}
            softness={.78}
            aspectRatio="auto"
            intensity={.22}
            bloom={.38}
            spots={4}
            spotSize={.72}
            pulse={.68}
            smoke={.12}
            smokeSize={.5}
            speed={.48}
            scale={1}
            margin={0}
            maxPixelCount={1_000_000}
            webGlContextAttributes={{ alpha: true, premultipliedAlpha: true }}
          />
        </div>
        <div className={styles.analysisScan} aria-hidden="true" />

        <div className={styles.logoPlane} ref={logoRef} data-logo-plane aria-hidden="true">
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
          <div className={styles.placementHeader}>
            <div>
              <strong>Place the blue route</strong>
              <span><b data-placement-mode>Desktop route</b> · hold <b data-selected-hold>01</b></span>
            </div>
            <button className={styles.placementHandle} type="button" data-placement-editor-handle aria-label="Move route controls">
              <span aria-hidden="true">⠿</span> Move panel
            </button>
          </div>
          <p>Drag, resize, and rotate freely. Resize the browser below 900px to edit mobile; both layouts save independently.</p>
          <div className={styles.placementActions}>
            <button type="button" data-action="edit-target">Edit final logo</button>
            <button type="button" data-action="smaller" aria-label="Make selected hold smaller">Size −</button>
            <button type="button" data-action="larger" aria-label="Make selected hold larger">Size +</button>
            <button type="button" data-action="left" data-rotation-action aria-label="Rotate selected hold left">Rotate −</button>
            <button type="button" data-action="right" data-rotation-action aria-label="Rotate selected hold right">Rotate +</button>
            <button type="button" data-action="reset">Reset</button>
            <button type="button" data-action="copy">Copy layout</button>
            <Link href="/">Done</Link>
          </div>
          <small data-placement-status aria-live="polite" />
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
