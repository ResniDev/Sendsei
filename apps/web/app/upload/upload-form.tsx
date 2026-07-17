"use client";

import Link from "next/link";
import { useState } from "react";

function ClipInput({ label, hint, onChange }: { label: string; hint: string; onChange: (name: string) => void }) {
  const [name, setName] = useState("");
  return (
    <label className={`upload-card ${name ? "has-file" : ""}`}>
      <span className="upload-icon">{name ? "✓" : "+"}</span>
      <strong>{label}</strong>
      <small>{name || hint}</small>
      <input type="file" accept="video/*" onChange={(event) => { const next = event.target.files?.[0]?.name ?? ""; setName(next); onChange(next); }} />
    </label>
  );
}

export function UploadForm() {
  const [failed, setFailed] = useState("");
  const [reference, setReference] = useState("");
  const ready = Boolean(failed && reference);
  return (
    <div>
      <div className="upload-grid">
        <ClipInput label="Failed attempt" hint="MP4, MOV · up to 45 seconds" onChange={setFailed} />
        <ClipInput label="Successful reference" hint="Same route and camera angle" onChange={setReference} />
      </div>
      <div className="upload-guidance">
        <strong>Before you upload</strong>
        <ul><li>Keep the full climber and route in frame.</li><li>Use clips you have permission to analyze.</li><li>Avoid camera movement or angle changes.</li></ul>
      </div>
      <div className="flow-actions">
        <Link className="button button-ghost" href="/review">Use sample instead</Link>
        {ready ? <Link className="button button-primary" href="/confirm">Confirm route</Link> : <button className="button button-primary" disabled>Choose both clips</button>}
      </div>
      <p className="prototype-note">Prototype note: file selection is local only; upload processing will connect after the shared job contract is approved.</p>
    </div>
  );
}
