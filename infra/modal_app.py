"""Production Modal + R2 backend for Sendsei's authoritative CV analysis.

The public application remains Next/Vercel.  Its server routes proxy the
``/v1/analysis`` API in this module using ``ANALYSIS_PIPELINE_TOKEN``; browsers
only ever receive short-lived R2 PUT URLs.  Modal receives R2 object keys,
never video bytes.

Deployment (from the repository root)::

    modal deploy infra/modal_app.py

Required Modal secret values are documented in ``infra/README.md``.  In
particular, this is a private BFF: do not give ``ANALYSIS_PIPELINE_TOKEN`` to a
browser or publish the R2 bucket.
"""

from __future__ import annotations

import hmac
import hashlib
import json
import os
import re
import subprocess
import tempfile
import urllib.error
import urllib.request
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import modal
from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.responses import JSONResponse, StreamingResponse

PIPELINE_VERSION = "cv-0.2.0"
FFMPEG_APT_PACKAGE = "ffmpeg"
CONTRACT_VERSION = "0.2.0"
MAX_UPLOAD_BYTES = 524_288_000
MAX_SOURCE_DURATION_MS = 300_000
MAX_ANALYSIS_WINDOW_MS = 90_000
MIN_ANALYSIS_WINDOW_MS = 2_000
MULTIPART_THRESHOLD_BYTES = 104_857_600
MULTIPART_CHUNK_BYTES = 8 * 1024 * 1024
UPLOAD_TTL_SECONDS = 15 * 60
ALLOWED_VIDEO_TYPES = {
    "video/mp4": "mp4",
    "video/quicktime": "mov",
    "video/webm": "webm",
    "video/x-m4v": "m4v",
}
JOB_ID_RE = re.compile(r"^job_[0-9a-f]{32}$")

image = (
    modal.Image.debian_slim(python_version="3.12")
    .apt_install(FFMPEG_APT_PACKAGE)
    .pip_install_from_requirements("services/cv/requirements.txt")
    .pip_install("boto3")
    .add_local_file("services/cv/adapter.py", remote_path="/root/cv/adapter.py")
    .add_local_dir("services/cv/pipeline", remote_path="/root/cv/pipeline")
    .add_local_dir("services/cv/spike", remote_path="/root/cv/spike")
    .add_local_dir("services/cv/worker", remote_path="/root/cv/worker")
    .add_local_dir("services/cv/data", remote_path="/root/cv/data")
    .add_local_file("services/cv/contracts.py", remote_path="/root/cv/contracts.py")
)

app = modal.App("sendsei-cv-worker", image=image)
api = FastAPI(title="Sendsei authoritative CV BFF", version=CONTRACT_VERSION, docs_url=None, redoc_url=None)


@api.middleware("http")
async def _live_upload_cors(request: Request, call_next):
    """Allow only the configured web app to send browser multipart chunks."""
    if re.fullmatch(r"/v1/analysis/jobs/job_[0-9a-f]{32}/uploads/(failed|reference)", request.url.path):
        origin = request.headers.get("origin")
        try:
            allowed_origin = _web_origin()
        except RuntimeError:
            allowed_origin = ""
        if origin and origin != allowed_origin:
            return Response(status_code=403)
        headers = {
            "Access-Control-Allow-Origin": allowed_origin,
            "Access-Control-Allow-Methods": "PUT, POST, OPTIONS",
            "Access-Control-Allow-Headers": "content-type, x-sendsei-upload-token",
            "Access-Control-Expose-Headers": "etag",
            "Access-Control-Max-Age": "900",
            "Vary": "Origin",
        }
        if request.method == "OPTIONS":
            return Response(status_code=204, headers=headers)
        response = await call_next(request)
        for name, value in headers.items():
            response.headers[name] = value
        return response
    return await call_next(request)


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def _r2_client():
    import boto3

    return boto3.client(
        "s3",
        endpoint_url=f"https://{os.environ['R2_ACCOUNT_ID']}.r2.cloudflarestorage.com",
        aws_access_key_id=os.environ["R2_ACCESS_KEY_ID"],
        aws_secret_access_key=os.environ["R2_SECRET_ACCESS_KEY"],
        region_name="auto",
    )


def _bucket() -> str:
    return os.environ["R2_BUCKET"]


def _require_bearer(request: Request) -> None:
    expected = os.environ.get("ANALYSIS_PIPELINE_TOKEN", "")
    supplied = request.headers.get("authorization", "").removeprefix("Bearer ").strip()
    if not expected or not hmac.compare_digest(supplied, expected):
        raise HTTPException(status_code=401, detail="invalid pipeline credentials")


def _post_json(url: str, token: str, payload: dict[str, Any]) -> dict[str, Any]:
    request = urllib.request.Request(
        url,
        data=json.dumps(payload, separators=(",", ":")).encode("utf-8"),
        method="POST",
        headers={"content-type": "application/json", "authorization": f"Bearer {token}"},
    )
    try:
        with urllib.request.urlopen(request, timeout=130) as response:
            if response.status < 200 or response.status >= 300:
                raise RuntimeError(f"upstream HTTP {response.status}")
            value = json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as error:
        raise RuntimeError(f"upstream HTTP {error.code}") from error
    except urllib.error.URLError as error:
        raise RuntimeError("upstream request failed") from error
    if not isinstance(value, dict):
        raise RuntimeError("upstream returned invalid JSON")
    return value


def _job_key(job_id: str) -> str:
    if not JOB_ID_RE.fullmatch(job_id):
        raise ValueError("invalid job ID")
    return f"analysis/{job_id}/job.json"


def _derived_prefix(job_id: str) -> str:
    if not JOB_ID_RE.fullmatch(job_id):
        raise ValueError("invalid job ID")
    return f"derived/{job_id}"


def _read_json(s3: Any, key: str) -> dict[str, Any]:
    response = s3.get_object(Bucket=_bucket(), Key=key)
    value = json.loads(response["Body"].read().decode("utf-8"))
    if not isinstance(value, dict):
        raise ValueError("stored JSON document is not an object")
    return value


def _write_json(s3: Any, key: str, value: dict[str, Any]) -> None:
    s3.put_object(
        Bucket=_bucket(),
        Key=key,
        Body=json.dumps(value, sort_keys=True, separators=(",", ":")).encode("utf-8"),
        ContentType="application/json",
    )


def _web_origin() -> str:
    value = os.environ.get("WEB_APP_ORIGIN", "").rstrip("/")
    parsed = urlparse(value)
    if parsed.scheme != "https" or not parsed.netloc or parsed.path or parsed.params or parsed.query or parsed.fragment:
        raise RuntimeError("WEB_APP_ORIGIN must be an exact https application origin")
    return value


def _review_url() -> str:
    value = os.environ.get("REVIEW_SERVICE_URL", "").strip()
    parsed = urlparse(value)
    if parsed.scheme != "https" or not parsed.netloc or parsed.query or parsed.fragment:
        raise RuntimeError("REVIEW_SERVICE_URL must be an https URL")
    return value


def _error(code: str, message: str, status: int, retryable: bool = False) -> JSONResponse:
    return JSONResponse({"error": {"code": code, "message": message, "retryable": retryable}}, status_code=status)


def _asset_key(job_id: str, attempt: str, content_type: str) -> str:
    if attempt not in {"failed", "reference"} or content_type not in ALLOWED_VIDEO_TYPES:
        raise ValueError("unsupported analysis asset")
    return f"analysis/{job_id}/{attempt}.{ALLOWED_VIDEO_TYPES[content_type]}"


def _asset_from_request(request: dict[str, Any], attempt: str, job_id: str) -> dict[str, Any]:
    attempts = request.get("attempts")
    if not isinstance(attempts, dict) or not isinstance(attempts.get(attempt), dict):
        raise ValueError(f"missing {attempt} attempt")
    input_attempt = attempts[attempt]
    capture = input_attempt.get("capture")
    video = capture.get("video") if isinstance(capture, dict) else None
    content_type = video.get("mime_type") if isinstance(video, dict) else None
    size = video.get("size_bytes") if isinstance(video, dict) else None
    duration_ms = video.get("duration_ms") if isinstance(video, dict) else None
    analysis_window = capture.get("analysis_window") if isinstance(capture, dict) else None
    asset_id = input_attempt.get("asset_id")
    if input_attempt.get("attempt") != attempt or not isinstance(asset_id, str) or not asset_id:
        raise ValueError(f"invalid {attempt} asset")
    if content_type not in ALLOWED_VIDEO_TYPES or isinstance(size, bool) or not isinstance(size, int) or not 0 < size <= MAX_UPLOAD_BYTES:
        raise ValueError(f"unsupported {attempt} video")
    if isinstance(duration_ms, bool) or not isinstance(duration_ms, int) or not 0 < duration_ms <= MAX_SOURCE_DURATION_MS:
        raise ValueError(f"unsupported {attempt} video duration")
    if analysis_window is None:
        if duration_ms > MAX_ANALYSIS_WINDOW_MS:
            raise ValueError(f"{attempt} requires an analysis window")
    else:
        if not isinstance(analysis_window, dict):
            raise ValueError(f"invalid {attempt} analysis window")
        start_ms, end_ms = analysis_window.get("start_ms"), analysis_window.get("end_ms")
        if (isinstance(start_ms, bool) or isinstance(end_ms, bool)
                or not isinstance(start_ms, int) or not isinstance(end_ms, int) or start_ms < 0
                or end_ms > duration_ms or not MIN_ANALYSIS_WINDOW_MS <= end_ms - start_ms <= MAX_ANALYSIS_WINDOW_MS):
            raise ValueError(f"invalid {attempt} analysis window")
    return {
        "asset_id": asset_id,
        "object_key": _asset_key(job_id, attempt, content_type),
        "content_type": content_type,
        "size_bytes": size,
        "capture": capture,
    }


def _validate_create_request(value: Any) -> tuple[dict[str, Any], str, dict[str, dict[str, Any]]]:
    if not isinstance(value, dict) or value.get("contract_version") != CONTRACT_VERSION:
        raise ValueError("unsupported contract version")
    client_request_id = value.get("client_request_id")
    if not isinstance(client_request_id, str) or not client_request_id:
        raise ValueError("client_request_id is required")
    consent = value.get("consent")
    if not isinstance(consent, dict) or consent.get("analyze_video") is not True or not isinstance(consent.get("retain_video"), bool):
        raise ValueError("analysis consent is required")
    route_map = value.get("route_map")
    if not isinstance(route_map, dict):
        raise ValueError("a confirmed route map is required")
    # The CV adapter is the final authority for the route data the pipeline accepts.
    import sys
    sys.path.insert(0, "/root/cv")
    import adapter  # noqa: PLC0415
    adapter.route_map_to_holds(route_map, "route-validation")
    analysis_mode = value.get("analysis_mode", "comparison")
    attempts = value.get("attempts")
    has_reference = isinstance(attempts, dict) and isinstance(attempts.get("reference"), dict)
    if analysis_mode not in {"standalone", "comparison"}:
        raise ValueError("analysis_mode must be standalone or comparison")
    if analysis_mode == "comparison" and not has_reference:
        raise ValueError("comparison analysis requires a reference attempt")
    if analysis_mode == "standalone" and has_reference:
        raise ValueError("standalone analysis cannot include a reference attempt")
    job_id = f"job_{uuid.uuid4().hex}"
    assets = {"failed": _asset_from_request(value, "failed", job_id)}
    if has_reference:
        assets["reference"] = _asset_from_request(value, "reference", job_id)
    return value, job_id, assets


def _signed_upload(s3: Any, asset: dict[str, Any], expires_at: str, *, job_id: str, attempt: str, api_origin: str) -> dict[str, Any]:
    if asset["size_bytes"] > MULTIPART_THRESHOLD_BYTES:
        created = s3.create_multipart_upload(
            Bucket=_bucket(), Key=asset["object_key"], ContentType=asset["content_type"],
            Metadata={"job_id": job_id, "asset_id": asset["asset_id"], "attempt": attempt},
        )
        raw_token = uuid.uuid4().hex + uuid.uuid4().hex
        asset["multipart_upload_id"] = created["UploadId"]
        asset["upload_token_hash"] = hashlib.sha256(raw_token.encode("utf-8")).hexdigest()
        asset["upload_expires_at"] = expires_at
        return {
            "asset_id": asset["asset_id"],
            "upload_url": f"{api_origin}/v1/analysis/jobs/{job_id}/uploads/{attempt}?upload_id={created['UploadId']}",
            "protocol": "multipart", "method": "PUT",
            "headers": {"content-type": asset["content_type"], "x-sendsei-upload-token": raw_token},
            "chunk_size_bytes": MULTIPART_CHUNK_BYTES, "expires_at": expires_at,
        }
    expires_in = max(1, int((datetime.fromisoformat(expires_at.replace("Z", "+00:00")) - datetime.now(timezone.utc)).total_seconds()))
    url = s3.generate_presigned_url(
        "put_object",
        Params={"Bucket": _bucket(), "Key": asset["object_key"], "ContentType": asset["content_type"]},
        ExpiresIn=min(expires_in, UPLOAD_TTL_SECONDS),
    )
    return {
        "asset_id": asset["asset_id"], "upload_url": url, "protocol": "multipart", "method": "PUT",
        "headers": {"content-type": asset["content_type"]}, "chunk_size_bytes": asset["size_bytes"], "expires_at": expires_at,
    }


def _job_view(job: dict[str, Any]) -> dict[str, Any]:
    view = {key: job[key] for key in ("contract_version", "job_id", "state", "created_at", "updated_at", "progress")}
    if job["state"] == "succeeded":
        view["result_url"] = f"{_web_origin()}/api/analysis/jobs/{job['job_id']}/result"
    if job.get("error"):
        view["error"] = job["error"]
    return view


def _update_job(s3: Any, job_id: str, state: str, stage: str, percent: int, *, message: str | None = None, error: dict[str, Any] | None = None, result: dict[str, Any] | None = None) -> None:
    job = _read_json(s3, _job_key(job_id))
    if job.get("state") in {"succeeded", "failed"}:
        return
    job["state"] = state
    job["progress"] = {"stage": stage, "percent": max(0, min(100, int(percent))), "updated_at": _now()}
    if message:
        job["progress"]["message"] = message
    if error:
        job["error"] = error
    if result:
        job["result"] = result
    job["updated_at"] = _now()
    _write_json(s3, _job_key(job_id), job)


def _emit(s3: Any, task: dict[str, Any], state: str, stage: str, percent: int, **extra: Any) -> None:
    if task.get("persist_job"):
        _update_job(s3, task["job_id"], state, stage, percent, **extra)
    callback_url = task.get("callback_url")
    if callback_url:
        token = os.environ.get("ANALYSIS_WORKER_CALLBACK_TOKEN", "")
        if not token:
            raise RuntimeError("ANALYSIS_WORKER_CALLBACK_TOKEN is not configured")
        event = {"version": 1, "job_id": task["job_id"], "state": state, "stage": stage, "percent": percent, **extra}
        _post_json(callback_url, token, event)


def _task_origin(task: dict[str, Any]) -> str:
    if task.get("web_origin"):
        return str(task["web_origin"]).rstrip("/")
    callback_url = str(task.get("callback_url", ""))
    marker = "/api/internal/"
    if marker not in callback_url:
        raise ValueError("task does not contain a trusted web origin")
    return callback_url.split(marker, 1)[0]


@app.function(secrets=[modal.Secret.from_name("sendsei-cv-production")], timeout=600, memory=4096)
def run_analysis(task: dict[str, Any]) -> dict[str, Any]:
    """Run Gabo's deterministic pipeline, then request the DeepSeek-backed review BFF."""
    import sys

    sys.path.insert(0, "/root/cv")
    import adapter  # noqa: PLC0415
    from worker import processing  # noqa: PLC0415

    job_id = str(task.get("job_id", ""))
    if not JOB_ID_RE.fullmatch(job_id):
        raise ValueError("invalid task job ID")
    assets = task.get("assets")
    route_map = task.get("route_map")
    if not isinstance(assets, dict) or not isinstance(route_map, dict) or "failed" not in assets:
        raise ValueError("invalid analysis task")
    if task.get("analysis_mode") == "comparison" and "reference" not in assets:
        raise ValueError("comparison task is missing a reference attempt")
    if task.get("analysis_mode") == "standalone" and "reference" in assets:
        raise ValueError("standalone task includes a reference attempt")

    s3 = _r2_client()
    bucket = _bucket()
    try:
        _emit(s3, task, "processing", "validating_capture", 10, message="Validating and normalizing uploaded video.")
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            holds_path = base / "holds.json"
            holds = adapter.write_holds(route_map, job_id, holds_path)
            results: dict[str, Any] = {}
            kinds = ["failed"] + (["reference"] if "reference" in assets else [])
            for index, kind in enumerate(kinds):
                letter = "F" if kind == "failed" else "R"
                source = base / f"{kind}.source"
                s3.download_file(bucket, assets[kind]["object_key"], str(source))
                normalized = base / f"{kind}_norm.mp4"
                capture = assets[kind].get("capture", {})
                analysis_window = capture.get("analysis_window", {}) if isinstance(capture, dict) else {}
                processing.normalize(
                    source,
                    normalized,
                    start_ms=int(analysis_window.get("start_ms", 0)),
                    end_ms=int(analysis_window["end_ms"]) if analysis_window.get("end_ms") is not None else None,
                )
                _emit(s3, task, "processing", "detecting_pose", 25 + index * 25, message=f"Extracting dense pose for the {kind} attempt.")
                landmarks = base / f"{kind}.landmarks.json"
                processing.extract_landmarks(normalized, landmarks)
                results[kind] = processing.analyze_attempt(normalized, landmarks, holds_path, kind, letter, base / "evidence", video_url="")

            comparison = "reference" in results
            _emit(s3, task, "processing", "comparing_attempts" if comparison else "analyzing_attempt", 78, message="Aligning stable contact states and selecting evidence frames.")
            failed_attempt, failed_frames, _, failed_notes = results["failed"]
            reference = results.get("reference")
            reference_attempt, reference_frames, reference_notes = (reference[0], reference[1], reference[3]) if reference else (None, [], [])
            limitations = [
                "All measurements are 2D image-plane observations from one fixed camera; depth, force, and definitive causality are not observable.",
                *[f"failed attempt: {note}" for note in failed_notes],
                *[f"reference attempt: {note}" for note in reference_notes],
            ]
            evidence = adapter.assemble_v02(holds, failed_attempt, failed_frames, reference_attempt, reference_frames, route_map, limitations)
            origin = _task_origin(task)
            prefix = _derived_prefix(job_id)
            for kind in kinds:
                evidence["attempts"][kind]["video_url"] = f"{origin}/api/analysis/jobs/{job_id}/videos/{kind}"
            for frame in evidence["evidence_frames"]:
                frame["image_url"] = f"{origin}/api/analysis/jobs/{job_id}/frames/{frame['frame_id']}"
            adapter.stamp_hash(evidence)

            evidence_path = base / "evidence" / "cv_evidence.json"
            evidence_path.parent.mkdir(parents=True, exist_ok=True)
            evidence_path.write_text(json.dumps(evidence, sort_keys=True, indent=2), encoding="utf-8")
            s3.upload_file(str(evidence_path), bucket, f"{prefix}/cv_evidence.json", ExtraArgs={"ContentType": "application/json"})
            normalized_keys: dict[str, str] = {}
            for kind in kinds:
                key = f"{prefix}/{kind}_norm.mp4"
                s3.upload_file(str(base / f"{kind}_norm.mp4"), bucket, key, ExtraArgs={"ContentType": "video/mp4"})
                normalized_keys[kind] = key
            for png in sorted((base / "evidence" / "frames").glob("*.png")):
                s3.upload_file(str(png), bucket, f"{prefix}/frames/{png.name}", ExtraArgs={"ContentType": "image/png"})

            _emit(s3, task, "reviewing", "grounding_review", 90, message="Grounding one coaching cue in CV evidence.")
            review_evidence = json.loads(json.dumps(evidence))
            selected_frames = adapter.select_review_frames(review_evidence, limit=12)
            selected_ids = {frame["frame_id"] for frame in selected_frames}
            review_evidence["evidence_frames"] = selected_frames + [
                frame for frame in review_evidence["evidence_frames"]
                if frame["frame_id"] not in selected_ids
            ]
            # This transport copy is reordered and receives expiring image URLs,
            # so the persisted evidence hash would no longer describe its bytes.
            review_evidence.pop("evidence_hash", None)
            for frame in review_evidence["evidence_frames"][:12]:
                frame["image_url"] = s3.generate_presigned_url("get_object", Params={"Bucket": bucket, "Key": f"{prefix}/frames/{frame['frame_id']}.png"}, ExpiresIn=900)
            review_response = _post_json(_review_url(), os.environ["REVIEW_SERVICE_TOKEN"], {"job_id": job_id, "evidence": review_evidence})
            review = review_response.get("review")
            if not isinstance(review, dict):
                raise RuntimeError("review service returned no grounded review")
            attribution = {
                key: review_response[key]
                for key in ("provider", "model", "response_id", "usage")
                if review_response.get(key) is not None
            }
            result = {
                "contract_version": CONTRACT_VERSION,
                "job_id": job_id,
                "generated_at": _now(),
                "evidence": evidence,
                "review": review,
                **attribution,
            }
            result_key = f"{prefix}/result.json"
            _write_json(s3, result_key, result)
            worker_result = {"evidence_key": result_key, "normalized_video_keys": normalized_keys, "frame_prefix": f"{prefix}/frames", "evidence_hash": evidence["evidence_hash"], "pipeline_version": adapter.PIPELINE_VERSION}
            _emit(s3, task, "succeeded", "complete", 100, result=worker_result)
            return worker_result
    except Exception as error:
        failure = {"code": "authoritative_cv_failed", "message": str(error)[:500], "retryable": True}
        try:
            _emit(s3, task, "failed", "failed", 100, error=failure)
        finally:
            raise


@api.post("/v1/analysis/jobs")
async def create_analysis_job(request: Request) -> Response:
    _require_bearer(request)
    try:
        body = await request.json()
        value, job_id, assets = _validate_create_request(body)
        origin = _web_origin()
    except (ValueError, RuntimeError, json.JSONDecodeError) as error:
        return _error("invalid_request", str(error), 400)
    now = _now()
    expires_at = (datetime.now(timezone.utc) + timedelta(seconds=UPLOAD_TTL_SECONDS)).isoformat(timespec="seconds").replace("+00:00", "Z")
    s3 = _r2_client()
    api_origin = str(request.base_url).rstrip("/")
    targets = {kind: _signed_upload(s3, asset, expires_at, job_id=job_id, attempt=kind, api_origin=api_origin) for kind, asset in assets.items()}
    task = {"version": 1, "job_id": job_id, "analysis_mode": value.get("analysis_mode", "comparison"), "contract_version": CONTRACT_VERSION, "assets": assets, "route_map": value["route_map"], "web_origin": origin, "persist_job": True}
    job = {"contract_version": CONTRACT_VERSION, "job_id": job_id, "state": "uploading", "created_at": now, "updated_at": now, "progress": {"stage": "waiting_for_uploads", "percent": 0, "updated_at": now}, "client_request_id": value["client_request_id"], "assets": assets, "task": task}
    _write_json(s3, _job_key(job_id), job)
    return JSONResponse({"contract_version": CONTRACT_VERSION, "job_id": job_id, "state": "uploading", "created_at": now, "status_url": f"{origin}/api/analysis/jobs/{job_id}", "upload_targets": targets})


@api.api_route("/v1/analysis/jobs/{job_id}/uploads/{attempt}", methods=["PUT", "POST"])
async def upload_analysis_part(job_id: str, attempt: str, request: Request) -> Response:
    """Upload/finalize bounded multipart chunks without exposing R2 credentials."""
    if not JOB_ID_RE.fullmatch(job_id) or attempt not in {"failed", "reference"}:
        return _error("invalid_request", "Invalid multipart upload.", 400)
    try:
        s3 = _r2_client()
        job = _read_json(s3, _job_key(job_id))
        asset = job["assets"][attempt]
    except Exception:
        return _error("job_not_found", "This analysis upload does not exist.", 404)
    supplied = request.headers.get("x-sendsei-upload-token", "")
    supplied_hash = hashlib.sha256(supplied.encode("utf-8")).hexdigest()
    if not hmac.compare_digest(str(asset.get("upload_token_hash", "")), supplied_hash):
        return _error("invalid_upload_token", "This upload link is not valid.", 403)
    upload_id = request.query_params.get("upload_id")
    if not upload_id or not hmac.compare_digest(str(asset.get("multipart_upload_id", "")), upload_id):
        return _error("invalid_upload", "This multipart upload is not valid.", 403)
    try:
        upload_expires_at = datetime.fromisoformat(str(asset["upload_expires_at"]).replace("Z", "+00:00"))
    except (KeyError, TypeError, ValueError):
        return _error("invalid_upload", "This multipart upload is not valid.", 403)
    if upload_expires_at <= datetime.now(timezone.utc):
        return _error("upload_expired", "This upload link expired. Start the analysis again.", 410)

    if request.method == "PUT":
        try:
            part_number = int(request.query_params.get("part_number", "0"))
            offset = (part_number - 1) * MULTIPART_CHUNK_BYTES
            expected = min(MULTIPART_CHUNK_BYTES, int(asset["size_bytes"]) - offset)
            content_length = request.headers.get("content-length")
            if part_number < 1 or expected <= 0 or content_length is None or int(content_length) != expected:
                raise ValueError("video part size does not match")
        except (TypeError, ValueError):
            return _error("invalid_upload_part", "This video part has the wrong size.", 400)
        body = await request.body()
        if len(body) != expected:
            return _error("invalid_upload_part", "This video part has the wrong size.", 400)
        try:
            result = s3.upload_part(Bucket=_bucket(), Key=asset["object_key"], UploadId=upload_id, PartNumber=part_number, Body=body)
            return JSONResponse({"partNumber": part_number, "etag": str(result["ETag"]).strip('"')})
        except Exception:
            return _error("upload_part_failed", "This video part could not be stored. Retry it.", 503, True)

    try:
        value = await request.json()
        parts = value.get("parts") if isinstance(value, dict) else None
        expected_part_count = (int(asset["size_bytes"]) + MULTIPART_CHUNK_BYTES - 1) // MULTIPART_CHUNK_BYTES
        if not isinstance(parts, list) or len(parts) != expected_part_count:
            raise ValueError("uploaded parts are required")
        completed_parts = []
        for expected_part_number, part in enumerate(parts, start=1):
            if (not isinstance(part, dict) or part.get("partNumber") != expected_part_number
                    or not isinstance(part.get("etag"), str) or not part["etag"].strip('"')):
                raise ValueError("uploaded parts are incomplete")
            completed_parts.append({"PartNumber": expected_part_number, "ETag": part["etag"].strip('"')})
    except (TypeError, ValueError, json.JSONDecodeError):
        return _error("invalid_upload_parts", "Uploaded parts are incomplete or out of order.", 400)
    try:
        result = s3.complete_multipart_upload(
            Bucket=_bucket(), Key=asset["object_key"], UploadId=upload_id,
            MultipartUpload={"Parts": completed_parts},
        )
        head = s3.head_object(Bucket=_bucket(), Key=asset["object_key"])
        if head.get("ContentLength") != asset["size_bytes"]:
            s3.delete_object(Bucket=_bucket(), Key=asset["object_key"])
            return _error("size_mismatch", "The completed video size does not match its metadata.", 400)
        return JSONResponse({"size_bytes": head["ContentLength"], "etag": str(result.get("ETag", "")).strip('"')})
    except Exception:
        return _error("upload_finalize_failed", "The multipart video could not be finalized. Retry the upload.", 503, True)


@api.post("/v1/analysis/jobs/{job_id}/uploads-complete")
async def complete_uploads(job_id: str, request: Request) -> Response:
    _require_bearer(request)
    if not JOB_ID_RE.fullmatch(job_id):
        return _error("invalid_request", "Invalid analysis job ID.", 400)
    try:
        completion = await request.json()
        s3 = _r2_client()
        job = _read_json(s3, _job_key(job_id))
    except Exception:
        return _error("job_not_found", "This analysis job does not exist.", 404)
    if job.get("state") != "uploading":
        return JSONResponse(_job_view(job))
    if not isinstance(completion, dict) or completion.get("contract_version") != CONTRACT_VERSION or completion.get("client_request_id") != job.get("client_request_id"):
        return _error("invalid_request", "Upload completion metadata does not match this job.", 400)
    receipts = completion.get("upload_receipts")
    asset_ids = completion.get("asset_ids")
    if not isinstance(receipts, dict) or not isinstance(asset_ids, dict):
        return _error("invalid_request", "Upload receipts are required.", 400)
    try:
        for kind, asset in job["assets"].items():
            receipt = receipts.get(kind)
            if not isinstance(receipt, dict) or asset_ids.get(kind) != asset["asset_id"] or receipt.get("asset_id") != asset["asset_id"]:
                raise ValueError(f"{kind} receipt does not match this job")
            head = s3.head_object(Bucket=_bucket(), Key=asset["object_key"])
            if head.get("ContentLength") != asset["size_bytes"] or receipt.get("size_bytes") != asset["size_bytes"]:
                raise ValueError(f"{kind} upload size does not match")
            content_type = str(head.get("ContentType", "")).split(";", 1)[0].lower()
            if content_type != asset["content_type"]:
                raise ValueError(f"{kind} upload content type does not match")
            etag = str(head.get("ETag", "")).strip('"')
            if receipt.get("etag") and str(receipt["etag"]).strip('"') != etag:
                raise ValueError(f"{kind} upload ETag does not match")
    except Exception as error:
        return _error("upload_verification_failed", str(error), 409)
    _update_job(s3, job_id, "processing", "validating_capture", 5, message="Uploads verified. Starting CV analysis.")
    run_analysis.spawn(job["task"])
    return JSONResponse(_job_view(_read_json(s3, _job_key(job_id))), status_code=202, headers={"retry-after": "3"})


@api.get("/v1/analysis/jobs/{job_id}")
async def get_analysis_job(job_id: str, request: Request) -> Response:
    _require_bearer(request)
    if not JOB_ID_RE.fullmatch(job_id):
        return _error("invalid_request", "Invalid analysis job ID.", 400)
    try:
        return JSONResponse(_job_view(_read_json(_r2_client(), _job_key(job_id))))
    except Exception:
        return _error("job_not_found", "This analysis job does not exist.", 404)


@api.get("/v1/analysis/jobs/{job_id}/result")
async def get_analysis_result(job_id: str, request: Request) -> Response:
    _require_bearer(request)
    if not JOB_ID_RE.fullmatch(job_id):
        return _error("invalid_request", "Invalid analysis job ID.", 400)
    try:
        job = _read_json(_r2_client(), _job_key(job_id))
        if job.get("state") != "succeeded":
            return _error("result_not_ready", "Analysis result is not ready.", 409, True)
        return JSONResponse(_read_json(_r2_client(), job["result"]["evidence_key"]))
    except HTTPException:
        raise
    except Exception:
        return _error("result_unavailable", "The analysis result is unavailable.", 404)


def _parse_range(value: str | None, size: int) -> tuple[int, int] | None:
    if not value:
        return None
    match = re.fullmatch(r"bytes=(\d*)-(\d*)", value.strip())
    if not match or (not match[1] and not match[2]):
        raise HTTPException(status_code=416, detail="invalid byte range")
    if not match[1]:
        length = min(size, int(match[2]))
        if length <= 0:
            raise HTTPException(status_code=416, detail="invalid byte range")
        return size - length, size - 1
    start = int(match[1])
    end = min(size - 1, int(match[2]) if match[2] else size - 1)
    if start < 0 or start >= size or end < start:
        raise HTTPException(status_code=416, detail="invalid byte range")
    return start, end


def _protected_object(job_id: str, key: str, content_type: str, request: Request) -> Response:
    _require_bearer(request)
    if not JOB_ID_RE.fullmatch(job_id):
        return _error("invalid_request", "Invalid analysis job ID.", 400)
    try:
        s3 = _r2_client()
        job = _read_json(s3, _job_key(job_id))
        if job.get("state") != "succeeded":
            return _error("media_not_ready", "Analysis media is not ready.", 409, True)
        head = s3.head_object(Bucket=_bucket(), Key=key)
        size = int(head["ContentLength"])
        byte_range = _parse_range(request.headers.get("range"), size)
        headers = {
            "accept-ranges": "bytes",
            "cache-control": "private, no-store",
            "x-content-type-options": "nosniff",
        }
        if request.method == "HEAD":
            headers["content-length"] = str(size)
            return Response(status_code=200, media_type=content_type, headers=headers)
        options = {"Bucket": _bucket(), "Key": key}
        status = 200
        if byte_range:
            start, end = byte_range
            options["Range"] = f"bytes={start}-{end}"
            headers["content-range"] = f"bytes {start}-{end}/{size}"
            headers["content-length"] = str(end - start + 1)
            status = 206
        else:
            headers["content-length"] = str(size)
        body = s3.get_object(**options)["Body"]

        def chunks():
            try:
                while chunk := body.read(64 * 1024):
                    yield chunk
            finally:
                body.close()

        return StreamingResponse(chunks(), status_code=status, media_type=content_type, headers=headers)
    except Exception:
        return _error("media_unavailable", "Analysis media is unavailable.", 404)


@api.api_route("/v1/analysis/jobs/{job_id}/videos/{attempt}", methods=["GET", "HEAD"])
async def get_video(job_id: str, attempt: str, request: Request) -> Response:
    if not JOB_ID_RE.fullmatch(job_id) or attempt not in {"failed", "reference"}:
        return _error("invalid_request", "Invalid analysis attempt.", 400)
    return _protected_object(job_id, f"{_derived_prefix(job_id)}/{attempt}_norm.mp4", "video/mp4", request)


@api.api_route("/v1/analysis/jobs/{job_id}/frames/{frame_id}", methods=["GET", "HEAD"])
async def get_frame(job_id: str, frame_id: str, request: Request) -> Response:
    if not JOB_ID_RE.fullmatch(job_id) or not re.fullmatch(r"[FR]-\d{4,8}", frame_id):
        return _error("invalid_request", "Invalid evidence frame ID.", 400)
    return _protected_object(job_id, f"{_derived_prefix(job_id)}/frames/{frame_id}.png", "image/png", request)


@app.function(secrets=[modal.Secret.from_name("sendsei-cv-production")], timeout=60)
@modal.asgi_app()
def analysis_bff() -> FastAPI:
    """Private BFF mounted at ``/v1`` for Vercel server-side proxy routes."""
    return api


@app.function(secrets=[modal.Secret.from_name("sendsei-cv-production")])
@modal.fastapi_endpoint(method="POST")
async def dispatch(request: Request) -> dict[str, Any]:
    """Backward-compatible private task dispatcher for the Cloudflare adapter."""
    _require_bearer(request)
    task = await request.json()
    if not isinstance(task, dict) or task.get("version") != 1 or not JOB_ID_RE.fullmatch(str(task.get("job_id", ""))):
        raise HTTPException(status_code=400, detail="invalid analysis task")
    run_analysis.spawn(task)
    return {"accepted": True}


@app.function(secrets=[modal.Secret.from_name("sendsei-cv-production")], timeout=300, memory=2048)
def render_review_reel(job_id: str, attempt: str = "failed") -> dict[str, Any]:
    """Render an annotated reel on demand and cache it in R2."""
    if not JOB_ID_RE.fullmatch(job_id) or attempt not in {"failed", "reference"}:
        raise ValueError("invalid reel request")
    import sys
    sys.path.insert(0, "/root/cv")
    from botocore.exceptions import ClientError  # noqa: PLC0415
    from pipeline.render_review import render  # noqa: PLC0415

    s3 = _r2_client()
    prefix = _derived_prefix(job_id)
    reel_key = f"{prefix}/review_reel_{attempt}.mp4"
    try:
        cached = s3.head_object(Bucket=_bucket(), Key=reel_key)
        return {"reel_key": reel_key, "cached": True, "size_bytes": cached["ContentLength"]}
    except ClientError:
        pass
    with tempfile.TemporaryDirectory() as tmp:
        base = Path(tmp)
        evidence_path = base / "cv_evidence.json"
        video_path = base / f"{attempt}_norm.mp4"
        reel_path = base / "review_reel.mp4"
        s3.download_file(_bucket(), f"{prefix}/cv_evidence.json", str(evidence_path))
        s3.download_file(_bucket(), f"{prefix}/{attempt}_norm.mp4", str(video_path))
        render(evidence_path, video_path, reel_path, attempt_key=attempt, intro=True)
        s3.upload_file(str(reel_path), _bucket(), reel_key, ExtraArgs={"ContentType": "video/mp4"})
        return {"reel_key": reel_key, "cached": False, "size_bytes": reel_path.stat().st_size}


@app.function(secrets=[modal.Secret.from_name("sendsei-cv-production")])
def ffmpeg_version() -> str:
    """Record the deployed FFmpeg build alongside deployment evidence."""
    return subprocess.run(["ffmpeg", "-version"], capture_output=True, text=True, check=True).stdout.splitlines()[0]
