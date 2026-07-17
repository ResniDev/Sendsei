import type { Metadata } from "next";
import { AnalysisStatus } from "./status-client";

export const metadata: Metadata = {
  title: "Analyzing clips",
  description: "Track a Sendsei comparison while it processes.",
};

export default async function AnalysisStatusPage({
  searchParams,
}: {
  searchParams: Promise<{ job_id?: string }>;
}) {
  const { job_id: jobId = "" } = await searchParams;
  return <AnalysisStatus jobId={jobId} />;
}
