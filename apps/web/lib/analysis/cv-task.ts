import type { CaptureMetadata, ConfirmedRouteMap } from "@sendsei/contracts";

export type CvTaskV1 = {
  version: 1;
  job_id: string;
  analysis_mode: "standalone" | "comparison";
  contract_version: "0.2.0";
  assets: {
    failed: { object_key: string; capture: CaptureMetadata };
    reference?: { object_key: string; capture: CaptureMetadata };
  };
  route_map: ConfirmedRouteMap;
  callback_url: string;
};

export type CvTaskResultV1 = {
  evidence_key: string;
  normalized_video_keys: { failed: string; reference?: string };
  frame_prefix: string;
  evidence_hash: string;
  pipeline_version: string;
};

export type CvWorkerEventV1 = {
  version: 1;
  job_id: string;
  state: "processing" | "reviewing" | "succeeded" | "failed";
  stage: string;
  percent: number;
  message?: string;
  error?: { code: string; message: string; retryable: boolean };
  result?: CvTaskResultV1;
};

export function isCvWorkerEventV1(value: unknown): value is CvWorkerEventV1 {
  if (!value || typeof value !== "object") return false;
  const event = value as Partial<CvWorkerEventV1>;
  if (event.version !== 1 || typeof event.job_id !== "string") return false;
  if (!event.state || !["processing", "reviewing", "succeeded", "failed"].includes(event.state)) return false;
  if (typeof event.stage !== "string" || !Number.isFinite(event.percent) || event.percent! < 0 || event.percent! > 100) return false;
  if (event.state === "succeeded") {
    const result = event.result;
    return Boolean(result?.evidence_key && result.evidence_hash && result.pipeline_version && result.frame_prefix && result.normalized_video_keys?.failed);
  }
  if (event.state === "failed") return Boolean(event.error?.code && event.error.message && typeof event.error.retryable === "boolean");
  return true;
}

export async function dispatchCvTask(endpoint: string, token: string, task: CvTaskV1): Promise<void> {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify(task),
  });
  if (!response.ok) throw new Error(`cv_dispatch_failed_${response.status}`);
}
