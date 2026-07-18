import type { Metadata } from "next";
import { AnalyzeCapture } from "./analyze-capture";

export const metadata: Metadata = {
  title: "Capture attempts",
  description: "Analyze one climbing attempt on your phone, with an optional successful-send comparison.",
};

export default function AnalyzePage() {
  return <AnalyzeCapture />;
}
