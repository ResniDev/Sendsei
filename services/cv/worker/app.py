"""Legacy local fixture worker for the older comparison-only contract.

Production analysis is implemented by ``infra/modal_app.py``. This worker is
kept for deterministic local pipeline and review-reel development only.

Run from services/cv:
    .venv\\Scripts\\python.exe -m uvicorn worker.app:app --port 8787

Environment:
    ANALYSIS_PIPELINE_TOKEN  optional Bearer token required on job endpoints
    WORKER_PUBLIC_URL        base URL used inside evidence documents
                             (default http://127.0.0.1:8787)
    REVIEW_URL               web endpoint that turns evidence into a grounded
                             review (apps/web /api/reviews). Unset means no
                             review at all, which fails the job by default.
    REVIEW_SERVICE_TOKEN     bearer token required by the internal review URL;
                             unset is treated the same as an unset REVIEW_URL.
    REVIEW_REQUIRED          "0" lets a job succeed with a stubbed review; the
                             result is then marked [UNREVIEWED]. Default "1".
    HOLDS_PATH               manual hold map. Omit to derive holds from limb
                             dwell clusters (pipeline/holds_auto.py).
    HOLDS_FALLBACK_PATH      map used when derivation finds too few clusters
                             (default data/holds.demo.json)
"""

from __future__ import annotations

import json
import os
import re
import threading
import traceback
import urllib.error
import urllib.request
from datetime import datetime, timezone, timedelta
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse

from . import processing  # noqa: F401 - also puts CV_ROOT on sys.path for `contracts`

import contracts  # noqa: E402 - must follow the sys.path insert in processing

CV_ROOT = Path(__file__).parents[1]
JOBS_ROOT = CV_ROOT / "out" / "jobs"
CONTRACT = "0.1.0"
ATTEMPTS = ("failed", "reference")
UPLOAD_MAX_BYTES = 104_857_600

STAGES = ["waiting_for_uploads", "validating_capture", "extracting_frames",
          "detecting_pose", "tracking_holds", "segmenting_moves",
          "comparing_attempts", "grounding_review", "complete"]
STAGE_PERCENT = {s: round(i * 100 / (len(STAGES) - 1)) for i, s in enumerate(STAGES)}

app = FastAPI(title="Sendsei CV worker", version=CONTRACT)
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"],
                   allow_headers=["*"])

_jobs: dict[str, dict] = {}
_lock = threading.Lock()


class ReviewUnavailable(RuntimeError):
    """The grounded reviewer did not answer and a stub is not acceptable."""


def _review_required() -> bool:
    """Whether a stubbed review should fail the job (default: yes).

    Set REVIEW_REQUIRED=0 to let a job succeed without the grounded reviewer.
    The result is then explicitly marked so nobody mistakes placeholder
    coaching text for a real review.
    """
    return os.environ.get("REVIEW_REQUIRED", "1") != "0"


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def _public_url() -> str:
    return os.environ.get("WORKER_PUBLIC_URL", "http://127.0.0.1:8787").rstrip("/")


JOB_ID_RE = re.compile(r"^job-\d{14}-[0-9a-f]{6}$")


def _job_dir(job_id: str) -> Path:
    if not JOB_ID_RE.fullmatch(job_id):
        raise HTTPException(404, "unknown analysis job")
    return JOBS_ROOT / job_id


def _persist(job: dict) -> None:
    d = _job_dir(job["job_id"])
    d.mkdir(parents=True, exist_ok=True)
    (d / "job.json").write_text(json.dumps(job, indent=2), encoding="utf-8")


def _check_auth(request: Request) -> None:
    token = os.environ.get("ANALYSIS_PIPELINE_TOKEN")
    if token and request.headers.get("authorization") != f"Bearer {token}":
        raise HTTPException(401, "invalid bearer token")


def _get_job(job_id: str) -> dict:
    with _lock:
        job = _jobs.get(job_id)
    if job is None:
        path = _job_dir(job_id) / "job.json"
        if path.exists():
            job = json.loads(path.read_text(encoding="utf-8"))
            with _lock:
                _jobs[job_id] = job
    if job is None:
        raise HTTPException(404, "unknown analysis job")
    return job


def _set_progress(job: dict, stage: str, state: str | None = None,
                  message: str | None = None) -> None:
    with _lock:
        if state:
            job["state"] = state
        job["progress"] = {"stage": stage, "percent": STAGE_PERCENT[stage],
                           "updated_at": _now()}
        if message:
            job["progress"]["message"] = message
        job["updated_at"] = _now()
        _persist(job)


def _job_view(job: dict) -> dict:
    view = {key: job[key] for key in
            ("contract_version", "job_id", "state", "created_at", "updated_at", "progress")}
    if job["state"] == "succeeded":
        view["result_url"] = f"{_public_url()}/v1/analysis/jobs/{job['job_id']}/result"
    if job.get("error"):
        view["error"] = job["error"]
    return view


@app.post("/v1/analysis/jobs")
async def create_job(request: Request) -> JSONResponse:
    _check_auth(request)
    body = await request.json()
    if body.get("contract_version") != CONTRACT:
        raise HTTPException(400, "unsupported contract_version")
    attempts = body.get("attempts") or {}
    if not all(kind in attempts for kind in ATTEMPTS):
        raise HTTPException(400, "attempts.failed and attempts.reference are required")

    job_id = f"job-{datetime.now(timezone.utc).strftime('%Y%m%d%H%M%S')}-{os.urandom(3).hex()}"
    expires = (datetime.now(timezone.utc) + timedelta(minutes=15)).isoformat(
        timespec="seconds").replace("+00:00", "Z")
    upload_targets = {}
    for kind in ATTEMPTS:
        asset_id = f"{job_id}-{kind}"
        upload_targets[kind] = {
            "asset_id": asset_id,
            "upload_url": f"{_public_url()}/v1/analysis/uploads/{asset_id}",
            "protocol": "multipart",
            "method": "PUT",
            "chunk_size_bytes": UPLOAD_MAX_BYTES,
            "expires_at": expires,
            "headers": {},
        }
    job = {
        "contract_version": CONTRACT,
        "job_id": job_id,
        "state": "uploading",
        "created_at": _now(),
        "updated_at": _now(),
        "progress": {"stage": "waiting_for_uploads", "percent": 0, "updated_at": _now()},
        "request": body,
        "upload_targets": upload_targets,
    }
    with _lock:
        _jobs[job_id] = job
    (_job_dir(job_id) / "uploads").mkdir(parents=True, exist_ok=True)
    _persist(job)
    return JSONResponse({
        "contract_version": CONTRACT,
        "job_id": job_id,
        "state": "uploading",
        "created_at": job["created_at"],
        "upload_targets": upload_targets,
        "status_url": f"{_public_url()}/v1/analysis/jobs/{job_id}",
    })


@app.put("/v1/analysis/uploads/{asset_id}")
async def upload_asset(asset_id: str, request: Request) -> Response:
    # Dev stand-in for an R2 presigned PUT; production replaces this endpoint.
    job_id, _, kind = asset_id.rpartition("-")
    if kind not in ATTEMPTS:
        raise HTTPException(404, "unknown asset")
    _get_job(job_id)
    body = await request.body()
    if not body:
        raise HTTPException(400, "empty upload")
    if len(body) > UPLOAD_MAX_BYTES:
        raise HTTPException(413, "upload exceeds 100 MB limit")
    dest = _job_dir(job_id) / "uploads" / f"{kind}.mp4"
    dest.write_bytes(body)
    return Response(status_code=200)


@app.post("/v1/analysis/jobs/{job_id}/uploads-complete")
async def uploads_complete(job_id: str, request: Request) -> dict:
    _check_auth(request)
    job = _get_job(job_id)
    uploads = _job_dir(job_id) / "uploads"
    missing = [kind for kind in ATTEMPTS if not (uploads / f"{kind}.mp4").exists()]
    if missing:
        raise HTTPException(409, f"missing uploads: {', '.join(missing)}")
    if job["state"] not in ("uploading", "queued"):
        return _job_view(job)
    _set_progress(job, "validating_capture", state="processing")
    threading.Thread(target=_process_job, args=(job,), daemon=True).start()
    return _job_view(job)


@app.get("/v1/analysis/jobs/{job_id}")
async def get_job(job_id: str, request: Request) -> dict:
    _check_auth(request)
    return _job_view(_get_job(job_id))


@app.get("/v1/analysis/jobs/{job_id}/result")
async def get_result(job_id: str, request: Request) -> dict:
    _check_auth(request)
    job = _get_job(job_id)
    if job["state"] != "succeeded":
        raise HTTPException(409, f"job is {job['state']}, not succeeded")
    return json.loads((_job_dir(job_id) / "result.json").read_text(encoding="utf-8"))


@app.get("/v1/analysis/jobs/{job_id}/frames/{name}")
async def get_frame(job_id: str, name: str) -> FileResponse:
    # No bearer auth: browsers load these from <img> tags without headers.
    # Safety comes from strict job_id/name validation and containment.
    if "/" in name or "\\" in name or ".." in name or not name.endswith(".png"):
        raise HTTPException(404, "unknown frame")
    frames_dir = (_job_dir(job_id) / "evidence" / "frames").resolve()
    path = (frames_dir / name).resolve()
    try:
        path.relative_to(frames_dir)
    except ValueError:
        raise HTTPException(404, "unknown frame") from None
    if not path.is_file():
        raise HTTPException(404, "unknown frame")
    return FileResponse(path, media_type="image/png")


@app.get("/v1/analysis/jobs/{job_id}/videos/{kind}.mp4")
async def get_video(job_id: str, kind: str) -> FileResponse:
    if kind not in ATTEMPTS:
        raise HTTPException(404, "unknown video")
    path = _job_dir(job_id) / "work" / f"{kind}_norm.mp4"
    if not path.is_file():
        raise HTTPException(404, "video not ready")
    return FileResponse(path, media_type="video/mp4")


_reel_lock = threading.Lock()


@app.get("/v1/analysis/jobs/{job_id}/review-reel.mp4")
async def get_review_reel(job_id: str) -> FileResponse:
    # PROPOSED additive endpoint — not yet part of analysis-job.schema.json;
    # needs partner sign-off before the web app depends on it. Rendered
    # lazily from the job's evidence + normalized reference clip and cached.
    job = _get_job(job_id)
    if job["state"] != "succeeded":
        raise HTTPException(409, f"job is {job['state']}, not succeeded")
    base = _job_dir(job_id)
    out = base / "review_reel.mp4"
    if not out.is_file():
        from pipeline.render_review import render as render_reel
        with _reel_lock:
            if not out.is_file():
                render_reel(base / "evidence" / "cv_evidence.json",
                            base / "work" / "reference_norm.mp4", out,
                            attempt_key="reference", intro=True)
    return FileResponse(out, media_type="video/mp4")


def _resolve_holds(work: Path, job_id: str) -> tuple[Path, list[str]]:
    """Pick the hold map for this job: manual override, or derived from dwell.

    Must run after pose extraction — derivation reads both clips' landmarks.
    Returns (path, limitation notes to record in the evidence document).
    """
    override = os.environ.get("HOLDS_PATH")
    if override:
        return Path(override), ["Hold polygons were supplied manually via HOLDS_PATH "
                                "and are unconfirmed against the wall."]

    from pipeline import holds_auto
    from pipeline.io import load_tracks
    from pipeline.smoothing import smooth_all

    clips = {kind: smooth_all(load_tracks(work / f"{kind}.landmarks.json")[0])
             for kind in ATTEMPTS}
    doc = holds_auto.derive_holds(clips, route_id=f"auto-{job_id}",
                                  route_name="Derived wall map")
    if len(doc["holds"]) < 3:
        fallback = Path(os.environ.get("HOLDS_FALLBACK_PATH",
                                       CV_ROOT / "data" / "holds.demo.json"))
        return fallback, [
            f"Hold derivation found only {len(doc['holds'])} dwell clusters, too few to "
            "analyse; the hand-authored demo map was used instead and almost certainly "
            "does not match this wall."]
    # Written once and re-read by both attempts so each sees byte-identical input.
    return holds_auto.write_holds(doc, work / "holds.derived.json"), [doc["limitation"]]


def _process_job(job: dict) -> None:
    job_id = job["job_id"]
    base = _job_dir(job_id)
    work = base / "work"
    work.mkdir(exist_ok=True)
    try:
        _set_progress(job, "extracting_frames")
        for kind in ATTEMPTS:
            processing.normalize(base / "uploads" / f"{kind}.mp4", work / f"{kind}_norm.mp4")

        _set_progress(job, "detecting_pose")
        for kind in ATTEMPTS:
            processing.extract_landmarks(work / f"{kind}_norm.mp4", work / f"{kind}.landmarks.json")

        _set_progress(job, "tracking_holds")
        holds_path, holds_notes = _resolve_holds(work, job_id)
        results = {}
        for kind, letter in (("failed", "F"), ("reference", "R")):
            video_url = f"{_public_url()}/v1/analysis/jobs/{job_id}/videos/{kind}.mp4"
            results[kind] = processing.analyze_attempt(
                work / f"{kind}_norm.mp4", work / f"{kind}.landmarks.json",
                holds_path, kind, letter, base / "evidence", video_url)
            if kind == "failed":
                _set_progress(job, "segmenting_moves")

        _set_progress(job, "comparing_attempts")
        from pipeline import evidence as evidence_mod
        failed_attempt, failed_frames, holds, failed_notes = results["failed"]
        reference_attempt, reference_frames, _, reference_notes = results["reference"]
        limitations = [
            "All measurements are 2D image-plane observations from a single fixed camera; "
            "depth, force, and definitive causality are not observable.",
            "Divergence between the two attempts is assessed by the grounded reviewer "
            "from both attempts' phases, flags and metrics; the CV pipeline emits no "
            "precomputed divergence candidates and makes no causal claim.",
        ]
        limitations += holds_notes
        for kind, notes in (("failed", failed_notes), ("reference", reference_notes)):
            limitations += [f"{kind} attempt: {note}" for note in notes]
        doc = evidence_mod.assemble(holds, reference_attempt, reference_frames,
                                    failed_attempt, failed_frames, limitations)
        for frame in doc["evidence_frames"]:
            frame["image_url"] = (f"{_public_url()}/v1/analysis/jobs/{job_id}/frames/"
                                  f"{frame['frame_id']}.png")
        evidence_mod.stamp_hash(doc)  # URLs changed since assemble()
        (base / "evidence" / "cv_evidence.json").parent.mkdir(exist_ok=True)
        (base / "evidence" / "cv_evidence.json").write_text(json.dumps(doc, indent=2), encoding="utf-8")

        _set_progress(job, "grounding_review", state="reviewing")
        review, review_status = _grounded_review(doc, job_id)

        result = {
            "contract_version": CONTRACT,
            "job_id": job_id,
            "generated_at": _now(),
            "evidence": doc,
            "review": review,
            "review_status": review_status,
        }
        # Written even on reviewer failure so frames, evidence and the reel stay
        # inspectable while debugging.
        (base / "result.json").write_text(json.dumps(result, indent=2), encoding="utf-8")

        if review_status["source"] != "openai":
            if _review_required():
                raise ReviewUnavailable(
                    review_status["error"] or "the grounded reviewer was unreachable")
            # REVIEW_REQUIRED=0: succeed, but make the degradation impossible to miss.
            review["summary"] = "[UNREVIEWED] " + review.get("summary", "")
            doc["limitations"].append(
                "The grounded reviewer did not run for this analysis; the coaching "
                f"fields are deterministic placeholders. Reason: {review_status['error']}")
            evidence_mod.stamp_hash(doc)
            (base / "evidence" / "cv_evidence.json").write_text(json.dumps(doc, indent=2), encoding="utf-8")
            result["evidence"] = doc
            (base / "result.json").write_text(json.dumps(result, indent=2), encoding="utf-8")
        _set_progress(job, "complete", state="succeeded", message="Analysis ready.")
    except Exception as exc:  # noqa: BLE001 - job must end in a reportable state
        # `code` must come from the contract enum in packages/contracts/src/analysis.ts.
        code = "review_failed" if isinstance(exc, ReviewUnavailable) else "analysis_failed"
        with _lock:
            job["state"] = "failed"
            job["error"] = {
                "code": code,
                "message": str(exc),
                "retryable": code == "review_failed",
                "detail": traceback.format_exc(limit=5),
            }
            job["updated_at"] = _now()
            _persist(job)


def _grounded_review(doc: dict, job_id: str) -> tuple[dict, dict]:
    """Return (review, review_status).

    `review_status.source` is "openai" only when the grounded reviewer actually
    answered. Every failure path records why, because a silently-stubbed review
    that still reports `succeeded` is indistinguishable from a real one.
    """
    status = {"source": "stub", "attempted": False, "error": None,
              "http_status": None, "model": None}
    review_url = os.environ.get("REVIEW_URL")
    review_token = os.environ.get("REVIEW_SERVICE_TOKEN")
    if not review_url or not review_token:
        status["error"] = ("REVIEW_URL and REVIEW_SERVICE_TOKEN must both be set; "
                           "the grounded reviewer was never called.")
        return _stub_review(doc), status

    status["attempted"] = True
    # apps/web /api/reviews requires both the job_id (its ^[A-Za-z0-9_-]{6,128}$
    # guard, which job ids already satisfy) and the internal bearer token.
    body = json.dumps({"job_id": job_id, "evidence": doc}).encode()
    req = urllib.request.Request(
        review_url, data=body,
        headers={"Content-Type": "application/json",
                 "Authorization": f"Bearer {review_token}"}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            payload = json.loads(resp.read())
    except urllib.error.HTTPError as err:
        # The response body carries the web app's error code
        # (openai_not_configured, invalid_model_output, ...) — the single most
        # useful diagnostic, so never discard it.
        detail = ""
        try:
            detail = err.read().decode("utf-8", "replace")[:500]
        except Exception:  # noqa: BLE001 - diagnostics must not mask the error
            pass
        status["http_status"] = err.code
        status["error"] = f"HTTP {err.code} from {review_url}: {detail}"
        return _stub_review(doc), status
    except Exception as exc:  # noqa: BLE001 - network/timeout/decode
        status["error"] = f"{type(exc).__name__}: {exc}"
        return _stub_review(doc), status

    review = payload.get("review", payload)
    if not isinstance(review, dict) or "summary" not in review:
        status["error"] = f"reviewer returned an unusable payload: {str(payload)[:300]}"
        return _stub_review(doc), status
    status["source"] = "openai"
    status["model"] = payload.get("model")
    return review, status


# Which epistemic bucket each CV flag falls into. `observed` = read directly off
# the pose track; `calculated` = derived from a metric threshold; `inferred` =
# a ranking across phases, which is the only one that is not a direct reading.
MARK_CATEGORY = {
    "regrab": "observed",
    "low_visibility": "observed",
    "long_dwell": "calculated",
    "quick_execution": "calculated",
    "high_sway": "calculated",
    "crux_candidate": "inferred",
}


def _stub_review(doc: dict) -> dict:
    """Deterministic, clearly-labeled placeholder built only from real pipeline data.

    Timeline marks and the highlighted moment come straight from the CV
    pipeline's flags/key_moments; the coaching fields stay explicit
    placeholders until the GPT reviewer (REVIEW_URL) is connected.
    """
    ref = doc["attempts"]["reference"]
    ref_phases = ref["phases"]
    phases_by_id = {p["phase_id"]: p for p in ref_phases}

    marks = []
    seen_ids: set[str] = set()
    for phase in ref_phases:
        for flag in phase.get("flags", []):
            limbs = ", ".join(limb.replace("_", " ") for limb in flag["limbs"])
            holds_txt = ", ".join(flag["hold_ids"])
            detail = (f": {limbs}" if limbs else "") + (f" on {holds_txt}" if holds_txt else "")
            mark_id = f"TM-R-{phase['phase_id']}-{flag['kind']}"
            suffix = 2
            while mark_id in seen_ids:
                mark_id = f"TM-R-{phase['phase_id']}-{flag['kind']}-{suffix}"
                suffix += 1
            seen_ids.add(mark_id)
            marks.append({
                "id": mark_id,
                "phase_id": phase["phase_id"],
                "at_ms": flag["window"]["start_ms"],
                "label": flag["kind"].replace("_", " ").title(),
                "category": MARK_CATEGORY[flag["kind"]],
                "note": f"{flag['kind'].replace('_', ' ')}{detail} "
                        f"({flag['evidence_quality']} evidence) — {flag['formula']}",
                "metric_ids": flag["metric_ids"],
            })
    marks.sort(key=lambda m: (m["at_ms"], m["phase_id"], m["id"]))

    key_moments = ref.get("key_moments", [])
    target = (phases_by_id.get(key_moments[0]["phase_id"]) if key_moments
              else next((p for p in ref_phases if p["evidence_quality"] != "high"),
                        ref_phases[0]))
    frames = {f["attempt"]: f for f in doc["evidence_frames"]
              if f["phase_id"] == target["phase_id"]}
    fallback = doc["evidence_frames"][0]
    top_kind = key_moments[0]["kind"].replace("_", " ") if key_moments else "n/a"
    review = {
        "contract_version": CONTRACT,
        "summary": "Development placeholder review: timeline marks below are the CV "
                   "pipeline's deterministic observations; the GPT-grounded reviewer "
                   "was not reachable, so no coaching interpretation is included.",
        "first_divergence": {
            "phase_id": target["phase_id"],
            "failed_frame_id": frames.get("failed", fallback)["frame_id"],
            "reference_frame_id": frames.get("reference", fallback)["frame_id"],
            "observation": f"Top-ranked key moment ({top_kind}) is in phase "
                           f"{target['phase_id']} ({target['label']}), "
                           f"{target['start_ms']}-{target['end_ms']} ms, with "
                           f"{target['evidence_quality']} evidence quality.",
            "inference": "No inference: the grounded reviewer is not connected in this "
                         "development build.",
            "evidence_quality": "insufficient",
            "metric_ids": [m["id"] for m in target["metrics"]],
            "alternative_explanations": [],
        },
        "timeline_marks": marks,
        "one_cue": "No cue available yet: this is a development placeholder without a "
                   "grounded review.",
        "drill": "No drill available yet.",
        "limitations": ["This placeholder contains no model-generated coaching content; "
                        "timeline marks are deterministic CV observations only."],
    }
    # The stub and the OpenAI reviewer must emit the same shape; validating here
    # is what keeps them from drifting apart again.
    contracts.Review.model_validate(review)
    return review
