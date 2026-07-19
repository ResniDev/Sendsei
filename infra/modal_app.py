"""Modal deployment of the Sendsei analysis worker. NOT YET DEPLOYED.

One image bundles FFmpeg + MediaPipe + the deterministic pipeline from
services/cv. The function is invoked with R2 object keys (never video
bytes), downloads the clips, runs the same code path as the local worker,
and uploads evidence JSON + frames + review reel back to R2.

Deploy (Jul 20, after `modal secret create sendsei-r2 ...`):
    modal deploy infra/modal_app.py
"""

from __future__ import annotations

import json
import subprocess
import tempfile
from pathlib import Path

import modal

PIPELINE_VERSION = "cv-0.2.0"
# Pin exactly for the Jul 21 reproducibility freeze: x264 output is only
# byte-stable per build. Record `ffmpeg -version` from the deployed image.
FFMPEG_APT_PACKAGE = "ffmpeg"

image = (
    modal.Image.debian_slim(python_version="3.12")
    .apt_install(FFMPEG_APT_PACKAGE)
    .pip_install_from_requirements("services/cv/requirements.txt")
    .pip_install("boto3")
    .add_local_dir("services/cv/pipeline", remote_path="/root/cv/pipeline")
    .add_local_dir("services/cv/spike", remote_path="/root/cv/spike")
    .add_local_dir("services/cv/worker", remote_path="/root/cv/worker")
    .add_local_dir("services/cv/data", remote_path="/root/cv/data")
    .add_local_file("services/cv/contracts.py", remote_path="/root/cv/contracts.py")
)

app = modal.App("sendsei-cv-worker", image=image)


def _r2_client():
    import os

    import boto3

    return boto3.client(
        "s3",
        endpoint_url=f"https://{os.environ['R2_ACCOUNT_ID']}.r2.cloudflarestorage.com",
        aws_access_key_id=os.environ["R2_ACCESS_KEY_ID"],
        aws_secret_access_key=os.environ["R2_SECRET_ACCESS_KEY"],
        region_name="auto",
    )


@app.function(
    secrets=[modal.Secret.from_name("sendsei-r2")],
    timeout=600,
    memory=4096,
)
def run_analysis(job_id: str, keys: dict[str, str]) -> dict:
    """Run the pipeline for one job.

    keys: {"failed": "uploads/<uuid>.mp4", "reference": "uploads/<uuid>.mp4"}
    Returns {"result_key", "reel_key", "evidence_hash"}; the caller (web API
    route) updates the Supabase job row. Idempotent: re-running a job
    overwrites the same derived keys, duplicating nothing.
    """
    import os
    import sys

    sys.path.insert(0, "/root/cv")
    from pipeline import evidence as evidence_mod  # noqa: PLC0415
    from pipeline.render_review import render as render_reel  # noqa: PLC0415
    from worker import processing  # noqa: PLC0415

    s3 = _r2_client()
    bucket = os.environ["R2_BUCKET"]
    holds_path = Path("/root/cv/data/holds.demo.json")

    with tempfile.TemporaryDirectory() as tmp:
        base = Path(tmp)
        results = {}
        for kind, letter in (("failed", "F"), ("reference", "R")):
            src = base / f"{kind}.mp4"
            s3.download_file(bucket, keys[kind], str(src))
            norm = base / f"{kind}_norm.mp4"
            processing.normalize(src, norm)
            landmarks = base / f"{kind}.landmarks.json"
            processing.extract_landmarks(norm, landmarks)
            results[kind] = processing.analyze_attempt(
                norm, landmarks, holds_path, kind, letter, base / "evidence",
                video_url=f"derived/{job_id}/{kind}_norm.mp4")

        failed_attempt, failed_frames, holds, failed_notes = results["failed"]
        reference_attempt, reference_frames, _, reference_notes = results["reference"]
        limitations = [
            "All measurements are 2D image-plane observations from a single fixed "
            "camera; depth, force, and definitive causality are not observable.",
            "Automated divergence comparison is not enabled yet in this pipeline "
            "version.",
        ]
        for kind, notes in (("failed", failed_notes), ("reference", reference_notes)):
            limitations += [f"{kind} attempt: {note}" for note in notes]
        doc = evidence_mod.assemble(holds, reference_attempt, reference_frames,
                                    failed_attempt, failed_frames, limitations)
        for frame in doc["evidence_frames"]:
            frame["image_url"] = f"derived/{job_id}/frames/{frame['frame_id']}.png"
        evidence_mod.stamp_hash(doc)

        evidence_path = base / "evidence" / "cv_evidence.json"
        evidence_path.write_text(json.dumps(doc, indent=2))
        reel_path = base / "review_reel.mp4"
        render_reel(evidence_path, base / "reference_norm.mp4", reel_path,
                    attempt_key="reference", intro=True)

        prefix = f"derived/{job_id}"
        s3.upload_file(str(evidence_path), bucket, f"{prefix}/cv_evidence.json")
        s3.upload_file(str(reel_path), bucket, f"{prefix}/review_reel.mp4")
        for kind in ("failed", "reference"):
            s3.upload_file(str(base / f"{kind}_norm.mp4"), bucket,
                           f"{prefix}/{kind}_norm.mp4")
        for png in sorted((base / "evidence" / "frames").glob("*.png")):
            s3.upload_file(str(png), bucket, f"{prefix}/frames/{png.name}")

        return {"result_key": f"{prefix}/cv_evidence.json",
                "reel_key": f"{prefix}/review_reel.mp4",
                "evidence_hash": doc["evidence_hash"]}


@app.function(secrets=[modal.Secret.from_name("sendsei-r2")])
def ffmpeg_version() -> str:
    """Record the deployed FFmpeg build for the reproducibility freeze."""
    return subprocess.run(["ffmpeg", "-version"], capture_output=True,
                          text=True, check=True).stdout.splitlines()[0]
