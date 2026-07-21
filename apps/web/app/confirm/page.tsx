import type { Metadata } from "next";
import evidence from "@sendsei/fixtures/sample/cv_evidence.json";
import { AppHeader } from "../components/AppHeader";
import { HoldEditor } from "./hold-editor";

export const metadata: Metadata = { title: "Confirm route" };

export default function ConfirmPage() {
  return (
    <main className="flow-page">
      <AppHeader compact />
      <div className="flow-shell shell">
        <div className="flow-progress" aria-label="Step 2 of 3"><span>1 Upload</span><span className="active">2 Confirm</span><span>3 Review</span></div>
        <div className="flow-heading split-heading"><div><p className="eyebrow">Route map</p><h1>Confirm the holds.</h1></div><p>Select any hold to change its role. The review only uses confirmed route geometry.</p></div>
        <HoldEditor holds={evidence.route.holds} />
      </div>
    </main>
  );
}
