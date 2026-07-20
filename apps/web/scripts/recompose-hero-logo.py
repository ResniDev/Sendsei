"""Rebuild the transparent hero logo from its independently animated holds."""

from pathlib import Path
import re

from PIL import Image


ROOT = Path(__file__).resolve().parents[1]
MANIFEST = ROOT / "app" / "components" / "hero-holds.ts"
HOLD_DIR = ROOT / "public" / "hero" / "holds-classic"
OUTPUT = ROOT / "public" / "hero" / "sendsei-holds-logo-classic-clean.png"
CANVAS_SIZE = (1145, 866)

TARGET_PATTERN = re.compile(
    r'id: "(?P<id>\d+)", src: "(?P<src>[^"]+)".*?target: \{ '
    r'x: (?P<x>[\d.]+), y: (?P<y>[\d.]+), '
    r'width: (?P<width>[\d.]+), height: (?P<height>[\d.]+) \}'
)


def percent_to_px(value: str, axis_size: int) -> int:
    return round(float(value) * axis_size / 100)


def main() -> None:
    manifest = MANIFEST.read_text(encoding="utf-8")
    targets = list(TARGET_PATTERN.finditer(manifest))
    if len(targets) != 25:
        raise RuntimeError(f"Expected 25 holds, found {len(targets)}")

    canvas = Image.new("RGBA", CANVAS_SIZE)
    for target in targets:
        values = target.groupdict()
        hold = Image.open(ROOT / "public" / values["src"].removeprefix("/")).convert("RGBA")
        width = percent_to_px(values["width"], CANVAS_SIZE[0])
        height = percent_to_px(values["height"], CANVAS_SIZE[1])
        if hold.size != (width, height):
            hold = hold.resize((width, height), Image.Resampling.LANCZOS)

        x = percent_to_px(values["x"], CANVAS_SIZE[0])
        y = percent_to_px(values["y"], CANVAS_SIZE[1])
        canvas.alpha_composite(hold, (x, y))

    canvas.save(OUTPUT, optimize=True)
    print(f"Wrote {OUTPUT}")


if __name__ == "__main__":
    main()
