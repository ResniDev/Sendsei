"use client";

import Link from "next/link";
import { useState } from "react";

type Hold = { id: string; label: string; polygon: number[][]; role: string };
const roles = ["start", "hand", "foot", "mixed", "finish"];

export function HoldEditor({ holds }: { holds: Hold[] }) {
  const [selected, setSelected] = useState(holds[0].id);
  const [holdRoles, setHoldRoles] = useState<Record<string, string>>(Object.fromEntries(holds.map((hold) => [hold.id, hold.role])));
  const selectedHold = holds.find((hold) => hold.id === selected) ?? holds[0];
  return (
    <div className="confirm-layout">
      <div className="route-editor-stage">
        <div className="stage-grid" />
        {holds.map((hold) => {
          const x = hold.polygon.reduce((sum, point) => sum + point[0], 0) / hold.polygon.length;
          const y = hold.polygon.reduce((sum, point) => sum + point[1], 0) / hold.polygon.length;
          return <button key={hold.id} className={`editable-hold ${selected === hold.id ? "selected" : ""}`} style={{ left: `${x * 100}%`, top: `${y * 100}%` }} onClick={() => setSelected(hold.id)} aria-label={`Edit ${hold.label}`}>{hold.id}</button>;
        })}
        <span className="fixture-badge">Sample route fixture</span>
      </div>
      <aside className="hold-panel">
        <p className="eyebrow">Selected hold</p><h2>{selectedHold.label}</h2><p className="hold-id">{selectedHold.id}</p>
        <fieldset><legend>Role</legend>{roles.map((role) => <label key={role}><input type="radio" name="role" value={role} checked={holdRoles[selectedHold.id] === role} onChange={() => setHoldRoles({ ...holdRoles, [selectedHold.id]: role })} /><span>{role}</span></label>)}</fieldset>
        <div className="hold-panel-summary"><span>{holds.length} holds mapped</span><span>Start + finish set</span></div>
        <div className="flow-actions stacked"><Link className="button button-ghost" href="/upload">Back</Link><Link className="button button-primary" href="/review">Confirm route</Link></div>
      </aside>
    </div>
  );
}
