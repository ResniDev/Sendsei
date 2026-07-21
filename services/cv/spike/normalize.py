"""Normalize a clip for analysis: H.264, 720p, constant 30 FPS, yuv420p, faststart, no audio.

FFmpeg is a system dependency (winget install Gyan.FFmpeg) and is called via
subprocess on purpose — OpenCV is not used for decoding/normalization.

Portrait clips (phone recordings) keep their orientation: the short side is
scaled to 720 px, so landscape -> 1280x720 and portrait -> 720x1280.

Usage:
    python normalize.py input.mp4 [output.mp4]
"""

import argparse
import json
import shutil
import subprocess
import sys
from pathlib import Path

# Short side -> 720, long side keeps aspect (rounded to even for yuv420p).
SCALE = "scale='if(gt(iw,ih),-2,720)':'if(gt(iw,ih),720,-2)'"


def normalize(src: Path, dst: Path, *, start_ms: int = 0, end_ms: int | None = None) -> Path:
    if shutil.which("ffmpeg") is None:
        sys.exit("ffmpeg not found on PATH. Install it: winget install Gyan.FFmpeg (then reopen the terminal)")
    if start_ms < 0 or (end_ms is not None and end_ms <= start_ms):
        raise ValueError("analysis window must have a non-negative start before its end")
    cmd = ["ffmpeg", "-y"]
    if start_ms:
        cmd.extend(["-ss", f"{start_ms / 1000:.3f}"])
    cmd.extend(["-i", str(src)])
    if end_ms is not None:
        cmd.extend(["-t", f"{(end_ms - start_ms) / 1000:.3f}"])
    cmd.extend([
        "-vf", f"{SCALE},fps=30",
        "-c:v", "libx264",
        "-preset", "medium",
        "-crf", "20",
        "-pix_fmt", "yuv420p",
        "-movflags", "+faststart",
        "-an",
        str(dst),
    ])
    subprocess.run(cmd, check=True)
    return dst


def probe(path: Path) -> dict:
    out = subprocess.run(
        [
            "ffprobe", "-v", "error",
            "-select_streams", "v:0",
            "-show_entries", "stream=width,height,avg_frame_rate,pix_fmt,codec_name,duration",
            "-of", "json", str(path),
        ],
        check=True, capture_output=True, text=True,
    )
    return json.loads(out.stdout)["streams"][0]


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("input", type=Path)
    ap.add_argument("output", type=Path, nargs="?")
    ap.add_argument("--start-ms", type=int, default=0)
    ap.add_argument("--end-ms", type=int)
    args = ap.parse_args()

    if not args.input.exists():
        sys.exit(f"Input not found: {args.input}")
    dst = args.output or args.input.with_name(f"{args.input.stem}_norm.mp4")
    normalize(args.input, dst, start_ms=args.start_ms, end_ms=args.end_ms)
    info = probe(dst)
    print(f"Normalized -> {dst}")
    print(f"  {info['codec_name']} {info['width']}x{info['height']} {info['avg_frame_rate']} fps {info['pix_fmt']}")


if __name__ == "__main__":
    main()
