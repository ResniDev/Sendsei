"""Blend a generated resin-texture repair into hold 15 without changing its bolt."""

from argparse import ArgumentParser
from pathlib import Path

from PIL import Image, ImageChops, ImageFilter


ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "public" / "hero" / "holds-classic" / "hold-15.png"
OUTPUT = ROOT / "public" / "hero" / "holds-classic" / "hold-15-repaired.png"


def smoothstep(start: float, end: float, value: float) -> float:
    amount = max(0.0, min(1.0, (value - start) / (end - start)))
    return amount * amount * (3 - 2 * amount)


def main() -> None:
    parser = ArgumentParser()
    parser.add_argument("generated", type=Path)
    args = parser.parse_args()

    original = Image.open(SOURCE).convert("RGBA")
    generated = Image.open(args.generated).convert("RGB")

    # The image editor returns a flat magenta key. Convert only that key to a mask.
    pixels = generated.load()
    mask = Image.new("L", generated.size)
    mask_pixels = mask.load()
    for y in range(generated.height):
        for x in range(generated.width):
            red, green, blue = pixels[x, y]
            key_distance = abs(red - 255) + green + abs(blue - 255)
            mask_pixels[x, y] = 255 if key_distance > 80 else 0

    mask = mask.filter(ImageFilter.GaussianBlur(.7))
    bounds = mask.getbbox()
    if bounds is None:
        raise RuntimeError("The generated repair did not contain a hold")

    texture = generated.crop(bounds).resize(original.size, Image.Resampling.LANCZOS)
    texture_mask = mask.crop(bounds).resize(original.size, Image.Resampling.LANCZOS)

    # Match the generated blue to the original in a bolt-free seam region.
    original_pixels = original.load()
    texture_pixels = texture.load()
    original_alpha = original.getchannel("A")
    generated_alpha = texture_mask
    samples_original = [0, 0, 0]
    samples_generated = [0, 0, 0]
    sample_count = 0
    for y in range(original.height):
        for x in range(84, 108):
            if original_alpha.getpixel((x, y)) > 220 and generated_alpha.getpixel((x, y)) > 220:
                for channel in range(3):
                    samples_original[channel] += original_pixels[x, y][channel]
                    samples_generated[channel] += texture_pixels[x, y][channel]
                sample_count += 1

    ratios = [
        max(.78, min(1.22, samples_original[channel] / max(1, samples_generated[channel])))
        for channel in range(3)
    ] if sample_count else [1, 1, 1]

    repaired = original.copy()
    repaired_pixels = repaired.load()
    for y in range(original.height):
        for x in range(88, original.width):
            mix = smoothstep(88, 126, x)
            source = original_pixels[x, y]
            generated_a = generated_alpha.getpixel((x, y))
            generated_rgb = tuple(min(255, round(texture_pixels[x, y][channel] * ratios[channel])) for channel in range(3))
            if generated_a < 245:
                generated_rgb = source[:3]
            repaired_pixels[x, y] = (
                *(round(source[channel] * (1 - mix) + generated_rgb[channel] * mix) for channel in range(3)),
                round(source[3] * (1 - mix) + generated_a * mix),
            )

    # Keep the matte crisp and remove isolated low-alpha key remnants.
    repaired.putalpha(ImageChops.multiply(repaired.getchannel("A"), original_alpha.point(lambda value: 255 if value > 8 else 0)))
    repaired.save(OUTPUT, optimize=True)
    print(f"Wrote {OUTPUT}")


if __name__ == "__main__":
    main()
