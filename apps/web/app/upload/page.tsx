import type { Metadata } from "next";
import { AppHeader } from "../components/AppHeader";
import { UploadForm } from "./upload-form";

export const metadata: Metadata = { title: "Upload attempts" };

export default function UploadPage() {
  return (
    <main className="flow-page">
      <AppHeader compact />
      <div className="flow-shell shell">
        <div className="flow-progress" aria-label="Step 1 of 3"><span className="active">1 Upload</span><span>2 Confirm</span><span>3 Review</span></div>
        <div className="flow-heading">
          <p className="eyebrow">New comparison</p>
          <h1>Start with two attempts.</h1>
          <p>Use short, fixed-camera clips of the same route. One failed attempt, one successful reference.</p>
        </div>
        <UploadForm />
      </div>
    </main>
  );
}
