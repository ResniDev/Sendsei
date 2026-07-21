import type { AnalysisAssetRow, AttemptKind } from "./analysis-persistence";

export interface DirectUploadSigningInput {
  objectKey: string;
  contentType: string;
  sizeBytes: number;
  expiresAt: string;
}

export interface SignedPutTarget {
  url: string;
  headers: Record<string, string>;
}

/**
 * Implemented by the pipeline deployment with its scoped R2 S3 credentials.
 * D1/R2 bindings intentionally do not contain those credentials and therefore
 * cannot safely manufacture a browser presigned URL by themselves.
 */
export interface DirectUploadSigner {
  signPut(input: DirectUploadSigningInput): Promise<SignedPutTarget>;
}

export interface DirectUploadTarget {
  asset_id: string;
  upload_url: string;
  protocol: "multipart";
  method: "PUT";
  headers: Record<string, string>;
  chunk_size_bytes: number;
  expires_at: string;
}

const MAX_SINGLE_PUT_BYTES = 104_857_600;

export async function createDirectUploadTargets(
  assets: { failed: AnalysisAssetRow; reference?: AnalysisAssetRow },
  signer: DirectUploadSigner,
  expiresAt: string,
): Promise<{ failed: DirectUploadTarget; reference?: DirectUploadTarget }> {
  const attempts: AttemptKind[] = assets.reference ? ["failed", "reference"] : ["failed"];
  const targets = await Promise.all(attempts.map(async (attempt) => {
    const asset = assets[attempt]!;
    if (asset.upload_state !== "pending") throw new Error(`analysis_${attempt}_upload_already_finalized`);
    if (asset.expected_size_bytes > MAX_SINGLE_PUT_BYTES) throw new Error(`analysis_${attempt}_upload_too_large`);

    const signed = await signer.signPut({
      objectKey: asset.object_key,
      contentType: asset.expected_content_type,
      sizeBytes: asset.expected_size_bytes,
      expiresAt,
    });
    return [attempt, {
      asset_id: asset.asset_id,
      upload_url: signed.url,
      protocol: "multipart" as const,
      method: "PUT" as const,
      headers: signed.headers,
      chunk_size_bytes: asset.expected_size_bytes,
      expires_at: expiresAt,
    }] as const;
  }));
  return Object.fromEntries(targets) as { failed: DirectUploadTarget; reference?: DirectUploadTarget };
}
