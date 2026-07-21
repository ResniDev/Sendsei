"use client";

import type { ConfirmedRouteHold, ConfirmedRouteMap, OnDevicePoseEvidence, RouteColorSelection } from "@sendsei/contracts";
import { useEffect, useMemo, useState } from "react";
import {
  detectRouteHolds,
  routeMapAlignment,
  scanRouteColors,
  type RouteColorSwatch,
} from "@/lib/analysis/browser-route-color";
import styles from "./analyze.module.css";

type EditableHold = ConfirmedRouteHold & { included: boolean };

function center(hold: ConfirmedRouteHold) {
  return {
    x: hold.polygon.reduce((sum, point) => sum + point[0], 0) / hold.polygon.length,
    y: hold.polygon.reduce((sum, point) => sum + point[1], 0) / hold.polygon.length,
  };
}

function mergedHolds(failed: ConfirmedRouteHold[], reference: ConfirmedRouteHold[]) {
  const merged = [...failed];
  reference.forEach((candidate) => {
    const point = center(candidate);
    if (!merged.some((hold) => {
      const existing = center(hold);
      return Math.hypot(point.x - existing.x, point.y - existing.y) <= 0.055;
    })) merged.push(candidate);
  });
  return merged.sort((left, right) => center(right).y - center(left).y || center(left).x - center(right).x)
    .map((hold, index) => ({ ...hold, id: `H${String(index + 1).padStart(2, "0")}`, included: true }));
}

export function RouteColorLock({
  failedFile,
  referenceFile,
  failedPose,
  referencePose,
  disabled,
  onChange,
}: {
  failedFile: File;
  referenceFile?: File;
  failedPose?: OnDevicePoseEvidence | null;
  referencePose?: OnDevicePoseEvidence | null;
  disabled: boolean;
  onChange: (map: ConfirmedRouteMap | null) => void;
}) {
  const [swatches, setSwatches] = useState<RouteColorSwatch[]>([]);
  const [selected, setSelected] = useState<RouteColorSelection | null>(null);
  const [tolerance, setTolerance] = useState(0.11);
  const [holds, setHolds] = useState<EditableHold[]>([]);
  const [preview, setPreview] = useState("");
  const [status, setStatus] = useState("Finding stable wall colors…");
  const [alignment, setAlignment] = useState<number | null>(null);
  const [selectedHold, setSelectedHold] = useState<string | null>(null);
  const [addMode, setAddMode] = useState<"target_color" | "manual_exception" | null>(null);
  const [confirmed, setConfirmed] = useState(false);

  useEffect(() => {
    let active = true;
    onChange(null);
    void scanRouteColors(failedFile).then((scan) => {
      if (!active) return;
      setPreview(scan.previewDataUrl);
      setSwatches(scan.swatches);
      setStatus(scan.swatches.length ? "Tap the color used by this route." : "No stable route colors were found. Try a brighter clip.");
    }).catch(() => active && setStatus("This phone could not read route colors from the clip."));
    return () => { active = false; };
  }, [failedFile, referenceFile, onChange]);

  useEffect(() => {
    if (!selected) return;
    let active = true;
    onChange(null);
    const color = { ...selected, tolerance };
    const timer = globalThis.setTimeout(() => {
      void Promise.all([
        detectRouteHolds(failedFile, color, failedPose ?? undefined),
        ...(referenceFile ? [detectRouteHolds(referenceFile, color, referencePose ?? undefined)] : []),
      ]).then(([failed, reference]) => {
        if (!active) return;
        const referenceHolds = reference?.holds ?? [];
        const nextAlignment = referenceFile ? routeMapAlignment(failed.holds, referenceHolds) : null;
        setAlignment(nextAlignment);
        setPreview(failed.previewDataUrl);
        const next = mergedHolds(failed.holds, referenceHolds);
        setHolds(next);
        setSelectedHold(next[0]?.id ?? null);
        setStatus(next.length >= 2 ? "Review every highlighted hold, then confirm the route." : "Fewer than two holds were found. Add the missing holds on the image.");
      }).catch(() => active && setStatus("Hold detection stopped. Choose the color again or add holds manually."));
    }, 160);
    return () => {
      active = false;
      globalThis.clearTimeout(timer);
    };
  }, [failedFile, referenceFile, failedPose, referencePose, selected, tolerance, onChange]);

  const included = useMemo(() => holds.filter((hold) => hold.included), [holds]);
  const framingValid = !referenceFile || (alignment !== null && alignment >= 0.45);
  const canConfirm = included.length >= 2 && framingValid && selected;

  const chooseSwatch = (swatch: RouteColorSwatch) => {
    setConfirmed(false);
    setStatus("Separating the selected route from the wall…");
    setSelected({ space: "oklab", value: swatch.oklab, display_hex: swatch.displayHex, tolerance });
  };

  const updateHold = (id: string, update: Partial<EditableHold>) => {
    onChange(null);
    setConfirmed(false);
    setHolds((current) => current.map((hold) => hold.id === id ? { ...hold, ...update } : hold));
  };

  const addAt = (x: number, y: number) => {
    if (!addMode || !selected) return;
    const halfWidth = 0.035;
    const halfHeight = 0.025;
    const id = `H${String(holds.length + 1).padStart(2, "0")}`;
    const hold: EditableHold = {
      id,
      polygon: [
        [Math.max(0, x - halfWidth), Math.max(0, y - halfHeight)],
        [Math.min(1, x + halfWidth), Math.max(0, y - halfHeight)],
        [Math.min(1, x + halfWidth), Math.min(1, y + halfHeight)],
        [Math.max(0, x - halfWidth), Math.min(1, y + halfHeight)],
      ],
      membership: addMode,
      confidence: 1,
      role: "unknown",
      color: { display_hex: selected.display_hex, oklab: selected.value, distance: addMode === "manual_exception" ? selected.tolerance + 0.001 : 0 },
      included: true,
    };
    setHolds((current) => [...current, hold]);
    setSelectedHold(id);
    setAddMode(null);
    setConfirmed(false);
    onChange(null);
  };

  const confirm = () => {
    if (!canConfirm || !selected) return;
    const routeMap: ConfirmedRouteMap = {
      analyzer_version: "browser-route-color-v1",
      coordinate_space: "normalized_display_upright",
      target_color: { ...selected, tolerance },
      strict_off_color: true,
      framing: referenceFile ? "fixed_camera_verified" : "standalone",
      ...(alignment !== null ? { alignment_score: alignment } : {}),
      holds: included.map((hold) => ({
        id: hold.id,
        polygon: hold.polygon,
        membership: hold.membership,
        confidence: hold.confidence,
        role: hold.role,
        color: hold.color,
      })),
      confirmed_at: new Date().toISOString(),
    };
    onChange(routeMap);
    setConfirmed(true);
    setStatus("Route locked. Only these holds will drive contact and beta analysis.");
  };

  return (
    <section className={styles.routeLock} aria-labelledby="route-lock-title">
      <div className={styles.routeLockHeading}>
        <div><p>Route lock</p><h2 id="route-lock-title">Filter the wall by hold color.</h2></div>
        <span data-confirmed={confirmed}>{confirmed ? "Confirmed" : "Required"}</span>
      </div>
      <p className={styles.routeLockStatus} role="status">{status}</p>
      <div className={styles.swatches} aria-label="Detected route colors">
        {swatches.map((swatch) => (
          <button
            key={swatch.displayHex}
            type="button"
            aria-label={`Select detected color ${swatch.displayHex}`}
            aria-pressed={selected?.display_hex === swatch.displayHex}
            style={{ backgroundColor: swatch.displayHex }}
            onClick={() => chooseSwatch(swatch)}
            disabled={disabled}
          />
        ))}
      </div>
      {selected && <label className={styles.sensitivity}>Color sensitivity <input type="range" min="0.05" max="0.2" step="0.01" value={tolerance} onChange={(event) => { setConfirmed(false); setStatus("Updating the color boundary…"); setTolerance(Number(event.target.value)); }} disabled={disabled} /><span>{tolerance.toFixed(2)}</span></label>}
      {preview && (
        <div
          className={styles.routePreview}
          onClick={(event) => {
            const bounds = event.currentTarget.getBoundingClientRect();
            addAt((event.clientX - bounds.left) / bounds.width, (event.clientY - bounds.top) / bounds.height);
          }}
          data-adding={Boolean(addMode)}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={preview} alt="Sampled wall frame for confirming route holds" />
          {holds.map((hold) => {
            const xs = hold.polygon.map((point) => point[0]);
            const ys = hold.polygon.map((point) => point[1]);
            return <button
              key={hold.id}
              type="button"
              className={styles.routePolygon}
              data-included={hold.included}
              data-exception={hold.membership === "manual_exception"}
              data-selected={selectedHold === hold.id}
              style={{ left: `${Math.min(...xs) * 100}%`, top: `${Math.min(...ys) * 100}%`, width: `${(Math.max(...xs) - Math.min(...xs)) * 100}%`, height: `${(Math.max(...ys) - Math.min(...ys)) * 100}%` }}
              onClick={(event) => { event.stopPropagation(); setSelectedHold(hold.id); }}
              aria-label={`${hold.id}, ${hold.included ? "included" : "excluded"} route hold`}
            ><span>{hold.id}</span></button>;
          })}
        </div>
      )}
      {selected && <div className={styles.routeTools}>
        <button type="button" data-active={addMode === "target_color"} onClick={() => setAddMode(addMode === "target_color" ? null : "target_color")}>Add missed hold</button>
        <button type="button" data-active={addMode === "manual_exception"} onClick={() => setAddMode(addMode === "manual_exception" ? null : "manual_exception")}>Add neutral exception</button>
      </div>}
      {selectedHold && holds.some((hold) => hold.id === selectedHold) && (() => {
        const hold = holds.find((item) => item.id === selectedHold)!;
        return <div className={styles.routeSelection}>
          <strong>{hold.id}</strong>
          <button type="button" onClick={() => updateHold(hold.id, { included: !hold.included })}>{hold.included ? "Exclude" : "Include"}</button>
          {(["unknown", "start", "finish"] as const).map((role) => <button key={role} type="button" data-active={hold.role === role} onClick={() => updateHold(hold.id, { role })}>{role === "unknown" ? "Regular" : role}</button>)}
        </div>;
      })()}
      {referenceFile && alignment !== null && <p className={framingValid ? styles.alignmentGood : styles.alignmentBad}>{framingValid ? `Fixed framing verified (${Math.round(alignment * 100)}% route overlap).` : "The route does not align across clips. Re-record from the same fixed phone position."}</p>}
      <div className={styles.routeConfirm}>
        <span>{included.length} included hold{included.length === 1 ? "" : "s"}</span>
        <button type="button" onClick={confirm} disabled={!canConfirm || disabled}>{confirmed ? "Route confirmed" : "Confirm route"}</button>
      </div>
    </section>
  );
}
