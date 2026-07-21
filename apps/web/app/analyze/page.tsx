import type { Metadata } from "next";
import { requirePageUser } from "@/lib/auth/session";
import { AnalyzeCapture } from "./analyze-capture";

export const metadata: Metadata = {
  title: "Capture attempts",
  description: "Analyze one climbing attempt on your phone, with an optional successful-send comparison.",
};

export const dynamic = "force-dynamic";

export default async function AnalyzePage() {
  await requirePageUser("/analyze");
  return <AnalyzeCapture liveRecordingOverlayEnabled={process.env.LIVE_RECORDING_OVERLAY_ENABLED !== "false"} />;
}
