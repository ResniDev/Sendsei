import type { Metadata } from "next";
import { AnalyzeCapture } from "./analyze-capture";

export const metadata: Metadata = {
  title: "Capture attempts",
  description: "Capture two climbing attempts on your phone and prepare them for comparison.",
};

export default function AnalyzePage() {
  return <AnalyzeCapture />;
}
