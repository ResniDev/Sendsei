"""Small R2 helpers shared by deployment checks and emergency operations.

The production browser path is exposed by ``modal_app.py``.  These helpers use
the same object-key and MIME rules so an operator cannot accidentally issue a
presigned URL for an arbitrary key.
"""

from __future__ import annotations

import os
import re

import boto3

UPLOAD_EXPIRES_S = 900
DOWNLOAD_EXPIRES_S = 3600
MAX_BYTES = 104_857_600
VIDEO_EXTENSIONS = {
    "video/mp4": "mp4",
    "video/quicktime": "mov",
    "video/webm": "webm",
    "video/x-m4v": "m4v",
}
JOB_ID_RE = re.compile(r"^job_[0-9a-f]{32}$")


def _client():
    return boto3.client(
        "s3",
        endpoint_url=f"https://{os.environ['R2_ACCOUNT_ID']}.r2.cloudflarestorage.com",
        aws_access_key_id=os.environ["R2_ACCESS_KEY_ID"],
        aws_secret_access_key=os.environ["R2_SECRET_ACCESS_KEY"],
        region_name="auto",
    )


def object_key(job_id: str, attempt: str, content_type: str) -> str:
    """Return the only upload key that can be signed for this asset."""
    if not JOB_ID_RE.fullmatch(job_id):
        raise ValueError("job_id must be a Sendsei analysis job ID")
    if attempt not in {"failed", "reference"}:
        raise ValueError("attempt must be failed or reference")
    extension = VIDEO_EXTENSIONS.get(content_type)
    if not extension:
        raise ValueError("unsupported video content type")
    return f"analysis/{job_id}/{attempt}.{extension}"


def presign_upload(job_id: str, attempt: str, content_type: str, size_bytes: int) -> dict:
    """Presign one exact source clip; completion must still HEAD-verify it."""
    if not isinstance(size_bytes, int) or not 0 < size_bytes <= MAX_BYTES:
        raise ValueError(f"size_bytes must be between 1 and {MAX_BYTES}")
    key = object_key(job_id, attempt, content_type)
    url = _client().generate_presigned_url(
        "put_object",
        Params={"Bucket": os.environ["R2_BUCKET"], "Key": key, "ContentType": content_type},
        ExpiresIn=UPLOAD_EXPIRES_S,
    )
    return {
        "key": key,
        "upload_url": url,
        "method": "PUT",
        "headers": {"content-type": content_type},
        "expires_in_s": UPLOAD_EXPIRES_S,
        "max_bytes": MAX_BYTES,
    }


def validate_upload(job_id: str, attempt: str, content_type: str, expected_size_bytes: int) -> dict:
    """HEAD-verify an uploaded clip before queuing any GPU work."""
    key = object_key(job_id, attempt, content_type)
    head = _client().head_object(Bucket=os.environ["R2_BUCKET"], Key=key)
    actual_size = int(head["ContentLength"])
    actual_type = str(head.get("ContentType", "")).split(";", 1)[0].lower()
    if actual_size != expected_size_bytes or not 0 < actual_size <= MAX_BYTES:
        raise ValueError("upload size does not match the authorized asset")
    if actual_type != content_type:
        raise ValueError("upload content type does not match the authorized asset")
    return {"key": key, "size_bytes": actual_size, "content_type": actual_type, "etag": str(head.get("ETag", "")).strip('"')}


def presign_download(key: str, expires_in_s: int = DOWNLOAD_EXPIRES_S) -> str:
    """Create a short-lived operator-only download URL for a derived object."""
    if not key.startswith("derived/") or ".." in key or "\\" in key:
        raise ValueError("only derived analysis objects may be downloaded")
    if not 1 <= expires_in_s <= DOWNLOAD_EXPIRES_S:
        raise ValueError("invalid download expiry")
    return _client().generate_presigned_url(
        "get_object",
        Params={"Bucket": os.environ["R2_BUCKET"], "Key": key},
        ExpiresIn=expires_in_s,
    )
