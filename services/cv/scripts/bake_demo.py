"""Freeze a completed analysis job into a static demo the web app can serve alone.

Judging requires a URL a judge can open with no account and no special hardware,
and the demo must survive Modal, R2 or OpenAI being unavailable. This takes a
finished job out of `services/cv/out/jobs/<id>/` and rewrites it as plain static
assets, so `/review` renders real pipeline output with no worker running.

    python scripts/bake_demo.py --job job-20260718212918-237750

Re-run it after swapping in different clips; it overwrites the demo in place.

Outputs:
    apps/web/public/demo/videos/{failed,reference}.mp4   re-encoded smaller
    apps/web/public/demo/frames/<frame_id>.webp          evidence frames
    packages/fixtures/demo/{cv_evidence,review}.json     URLs rewritten to /demo/...

This is a cache of a real run, not a hand-authored fixture. The evidence keeps
its `evidence_hash`, so the served demo is traceable to the exact analysis that
produced it.
"""

from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
from pathlib import Path

import cv2

CV_ROOT = Path(__file__).parents[1]
REPO_ROOT = CV_ROOT.parents[1]
PUBLIC_DEMO = REPO_ROOT / "apps" / "web" / "public" / "demo"
FIXTURE_DEMO = REPO_ROOT / "packages" / "fixtures" / "demo"

# Small enough to commit and to load on a phone over conference wifi, while
# staying legible when the hold overlay is drawn on top.
VIDEO_CRF = "30"
VIDEO_HEIGHT = 720
WEBP_QUALITY = 80


def encode_video(src: Path, dst: Path) -> None:
    dst.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(
        [
            "ffmpeg", "-y", "-loglevel", "error", "-i", str(src),
            "-vf", f"scale=-2:{VIDEO_HEIGHT}",
            "-c:v", "libx264", "-crf", VIDEO_CRF, "-preset", "slow",
            "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-an",
            str(dst),
        ],
        check=True,
    )


def encode_frame(src: Path, dst: Path) -> bool:
    img = cv2.imread(str(src))
    if img is None:
        return False
    dst.parent.mkdir(parents=True, exist_ok=True)
    return bool(cv2.imwrite(str(dst), img, [cv2.IMWRITE_WEBP_QUALITY, WEBP_QUALITY]))


def bake(job_id: str) -> None:
    job_dir = CV_ROOT / "out" / "jobs" / job_id
    result_path = job_dir / "result.json"
    if not result_path.is_file():
        sys.exit(f"no result.json in {job_dir} — run the job to completion first")

    result = json.loads(result_path.read_text(encoding="utf-8"))
    evidence, review = result["evidence"], result["review"]

    status = result.get("review_status") or {}
    if status.get("source") != "openai":
        print(f"  ! review_status.source is {status.get('source')!r}, not 'openai'.\n"
              f"    The baked demo will carry placeholder coaching text.\n"
              f"    Reason: {status.get('error')}")

    # Start clean so a re-bake after swapping clips leaves nothing stale behind.
    for directory in (PUBLIC_DEMO, FIXTURE_DEMO):
        if directory.exists():
            shutil.rmtree(directory)

    for kind in ("failed", "reference"):
        src = job_dir / "work" / f"{kind}_norm.mp4"
        if not src.is_file():
            sys.exit(f"missing normalized clip: {src}")
        encode_video(src, PUBLIC_DEMO / "videos" / f"{kind}.mp4")
        evidence["attempts"][kind]["video_url"] = f"/demo/videos/{kind}.mp4"
        print(f"  video {kind}: {src.stat().st_size // 1024} KB -> "
              f"{(PUBLIC_DEMO / 'videos' / f'{kind}.mp4').stat().st_size // 1024} KB")

    kept = 0
    for frame in evidence["evidence_frames"]:
        src = job_dir / "evidence" / "frames" / f"{frame['frame_id']}.png"
        dst = PUBLIC_DEMO / "frames" / f"{frame['frame_id']}.webp"
        if encode_frame(src, dst):
            frame["image_url"] = f"/demo/frames/{frame['frame_id']}.webp"
            kept += 1
        else:
            # Never leave a URL pointing at an image we did not write.
            frame["image_url"] = ""
    print(f"  frames: {kept}/{len(evidence['evidence_frames'])} encoded")

    evidence.setdefault("limitations", []).append(
        "This is a cached recording of a real analysis run, served as static files "
        "so the demo does not depend on the worker, storage or the model being "
        "reachable. The measurements are unmodified pipeline output."
    )

    FIXTURE_DEMO.mkdir(parents=True, exist_ok=True)
    (FIXTURE_DEMO / "cv_evidence.json").write_text(
        json.dumps(evidence, indent=2), encoding="utf-8")
    (FIXTURE_DEMO / "review.json").write_text(
        json.dumps(review, indent=2), encoding="utf-8")
    (FIXTURE_DEMO / "meta.json").write_text(json.dumps({
        "job_id": result.get("job_id"),
        "generated_at": result.get("generated_at"),
        "pipeline_version": evidence.get("pipeline_version"),
        "evidence_hash": evidence.get("evidence_hash"),
        "review_source": status.get("source"),
        "review_model": status.get("model"),
    }, indent=2), encoding="utf-8")

    total = sum(p.stat().st_size for p in PUBLIC_DEMO.rglob("*") if p.is_file())
    print(f"\nbaked {job_id} -> {total / 1_048_576:.1f} MB in apps/web/public/demo")
    print(f"evidence_hash: {evidence.get('evidence_hash')}")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--job", required=True, help="job id under services/cv/out/jobs/")
    bake(ap.parse_args().job)


if __name__ == "__main__":
    main()
