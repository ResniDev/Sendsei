import type { Metadata } from "next";
import { requirePageUser } from "@/lib/auth/session";
import { AnalysisStatus } from "./status-client";

export const metadata: Metadata = {
  title: "Analyzing clips",
  description: "Track a Sendsei comparison while it processes.",
};
export const dynamic = "force-dynamic";

export default async function AnalysisStatusPage({
  searchParams,
}: {
  searchParams: Promise<{ job_id?: string }>;
}) {
  const { job_id: jobId = "" } = await searchParams;
  await requirePageUser(`/analyze/status${jobId ? `?job_id=${encodeURIComponent(jobId)}` : ""}`);
  return <AnalysisStatus jobId={jobId} />;
}
