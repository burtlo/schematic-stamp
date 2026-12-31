#!/usr/bin/env python3
"""
Write each stamp's grid pictures next to its generated previews: a small thumb.webp and a larger cover_<n>.webp.

The library grids show thousands of tiles; full 512px previews (~150 KB each)
saturate the browser's connections and delay the schematic the user just
clicked. A 128px WebP is a few KB.

Both are the first preview, the one of the front (picture_angle.py), cut close around the build so that it fills its tile. <n> is
the side that is the front, in quarter turns from the south: the 3D view opens looking at it.

  node scripts/python.mjs tools/make_thumbs.py            # every stamp, only missing/stale
  node scripts/python.mjs tools/make_thumbs.py --force    # rebuild all
"""
from __future__ import annotations

import argparse
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

from PIL import Image, ImageChops

from picture_angle import VIEWS, front_side
from schem_io import generated, generated_dir, load_schem

THUMB_SIZE = 128
THUMB_NAME = "thumb.webp"
COVER_SIZE = 384
DEFAULT_LIBRARY = Path(__file__).resolve().parent.parent / "library"

# Empty room kept around the build, as a share of the picture.
MARGIN = 0.05
# The least of a preview a picture shows, so that a tiny build is not blown up into a blur.
CLOSEST = 0.55


def close_up(im: Image.Image) -> Image.Image:
    """The part of a preview the build is in, as a square with a little room around it."""
    sky = Image.new("RGB", im.size, im.getpixel((0, 0)))
    box = ImageChops.difference(im, sky).convert("L").point(lambda v: 255 if v > 6 else 0).getbbox()
    if not box:
        return im
    size = im.width
    side = round(min(size, max(size * CLOSEST, max(box[2] - box[0], box[3] - box[1]) / (1 - 2 * MARGIN))))
    left, top = (round(min(size - side, max(0, (low + high - side) / 2))) for low, high in ((box[0], box[2]), (box[1], box[3])))
    return im.crop((left, top, left + side, top + side))


def cover_of(stamp_dir: Path) -> int | None:
    """Which side a stamp's cover shows, in quarter turns from the south, or None when it has no cover."""
    for side in range(VIEWS):
        if generated(stamp_dir, f"cover_{side}.webp").is_file():
            return side
    return None


def write_thumb(stamp_dir: Path, force: bool = False, side: int | None = None) -> bool:
    """Create/refresh the stamp's thumb.webp and cover from its first preview. Returns True if written.

    `side` is the front in degrees, for a caller that has it at hand."""
    first = generated(stamp_dir, "preview_0.png")
    dst = generated(stamp_dir, THUMB_NAME)
    if not first.is_file():
        return False
    old = cover_of(stamp_dir)
    if not force and old is not None and dst.is_file() and dst.stat().st_mtime >= first.stat().st_mtime:
        return False
    with Image.open(first) as im:
        near = close_up(im.convert("RGB"))
    if side is None:
        width, _, length, cells, palette = load_schem(stamp_dir / "schematic.schem")
        side = front_side(width, length, cells, palette)
    front = side // 90
    for other in range(VIEWS):
        if other != front:
            generated(stamp_dir, f"cover_{other}.webp").unlink(missing_ok=True)
    near.resize((COVER_SIZE, COVER_SIZE), Image.LANCZOS).save(generated(stamp_dir, f"cover_{front}.webp"), "WEBP", quality=84, method=4)
    near.resize((THUMB_SIZE, THUMB_SIZE), Image.LANCZOS).save(dst, "WEBP", quality=80, method=4)
    return True


def _one(args: tuple[str, bool]) -> bool:
    return write_thumb(Path(args[0]), args[1])


def main() -> None:
    parser = argparse.ArgumentParser(description="Grid pictures from the previews.")
    parser.add_argument("--library", type=Path, default=DEFAULT_LIBRARY)
    parser.add_argument("--category", help="Only this category folder")
    parser.add_argument("--force", action="store_true")
    args = parser.parse_args()
    pattern = f"{args.category}/*" if args.category else "*/*"
    made = generated_dir(args.library)
    dirs = [str(args.library / p.parent.relative_to(made)) for p in made.glob(f"{pattern}/preview_0.png")]
    with ProcessPoolExecutor() as pool:
        written = sum(pool.map(_one, [(d, args.force) for d in dirs], chunksize=64))
    print(f"thumbs: {written} written, {len(dirs) - written} up to date")


if __name__ == "__main__":
    main()
