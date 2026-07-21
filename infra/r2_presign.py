"""R2 presigned upload/download helpers + post-upload validation. NOT DEPLOYED.

The web API route (partner's side) calls this logic server-side; the browser
uploads directly to R2 so no video transits Vercel (4.5 MB function limit).

Env: R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET.
"""

from __future__ import annotations

import os
import uuid

import boto3

UPLOAD_EXPIRES_S = 300           # ~5 min, per plan
DOWNLOAD_EXPIRES_S = 3600
MAX_BYTES = 104_857_600          # 100 MB
CONTENT_TYPE = "video/mp4"       # exact content type, enforced by the signature


def _client():
    return boto3.client(
        "s3",
        endpoint_url=f"https://{os.environ['R2_ACCOUNT_ID']}.r2.cloudflarestorage.com",
        aws_access_key_id=os.environ["R2_ACCESS_KEY_ID"],
        aws_secret_access_key=os.environ["R2_SECRET_ACCESS_KEY"],
        region_name="auto",
    )


def presign_upload(kind: str) -> dict:
    """New UUID key + presigned PUT. kind: 'failed' | 'reference'."""
    key = f"uploads/{uuid.uuid4()}-{kind}.mp4"
    url = _client().generate_presigned_url(
        "put_object",
        Params={"Bucket": os.environ["R2_BUCKET"], "Key": key,
                "ContentType": CONTENT_TYPE},
        ExpiresIn=UPLOAD_EXPIRES_S,
    )
    return {"key": key, "upload_url": url, "method": "PUT",
            "headers": {"Content-Type": CONTENT_TYPE},
            "expires_in_s": UPLOAD_EXPIRES_S, "max_bytes": MAX_BYTES}


def validate_upload(key: str) -> dict:
    """HEAD the object after upload; raise if it violates the limits.

    Called by the web API route before creating the job row — presigned PUTs
    cannot enforce a size cap, so this is the gate.
    """
    head = _client().head_object(Bucket=os.environ["R2_BUCKET"], Key=key)
    size = head["ContentLength"]
    ctype = head.get("ContentType", "")
    if size > MAX_BYTES:
        raise ValueError(f"upload {key} is {size} bytes (limit {MAX_BYTES})")
    if ctype != CONTENT_TYPE:
        raise ValueError(f"upload {key} has content type {ctype!r}")
    return {"key": key, "size_bytes": size, "content_type": ctype}


def presign_download(key: str) -> str:
    """Short-lived GET for derived artifacts (evidence, frames, reel)."""
    return _client().generate_presigned_url(
        "get_object",
        Params={"Bucket": os.environ["R2_BUCKET"], "Key": key},
        ExpiresIn=DOWNLOAD_EXPIRES_S,
    )
