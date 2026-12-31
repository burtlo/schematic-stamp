#!/usr/bin/env python3
"""
Write each stamp's grid pictures next to its generated previews: a small thumb.webp and a larger cover_<n>.webp.

The library grids show thousands of tiles; full 512px previews (~150 KB each)
saturate the browser's connections and delay the schematic the user just
clicked. A 128px WebP is a few KB.

Both show the build from the side its front door is on, cut close around it, so a house fills its tile and
shows its face. <n> is which of the four previews that is.

  node scripts/python.mjs tools/make_thumbs.py            # every stamp, only missing/stale
  node scripts/python.mjs tools/make_thumbs.py --force    # rebuild all
"""
from __future__ import annotations

import argparse
import math
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

from PIL import Image, ImageChops

from schem_io import generated, generated_dir, load_schem, parse_state

THUMB_SIZE = 128
THUMB_NAME = "thumb.webp"
COVER_SIZE = 384
DEFAULT_LIBRARY = Path(__file__).resolve().parent.parent / "library"

# Where each preview looks from, as x and z (render_ingame_preview.camera_preset).
VIEWS = ((1.15, 1.05), (-1.0, 0.55), (0.35, -1.12), (1.05, -0.62))
# Empty room kept around the build, as a share of the picture.
MARGIN = 0.05
# The least of a preview a picture shows, so that a tiny build is not blown up into a blur.
CLOSEST = 0.55


def front_view(schem: Path) -> int:
    """The preview that shows the front door: the door nearest the outside. The first one when there is none."""
    width, _, length, blocks, states = load_schem(schem)
    doors = {}
    for number, state in states.items():
        base, props = parse_state(state)
        if base.endswith("_door") and props.get("half") == "lower":
            doors[number] = props.get("facing", "north")
    best, facing = 0.0, None
    if doors:
        for i, number in enumerate(blocks):
            if number not in doors:
                continue
            x, z = (i % width + 0.5) * 2 / width - 1, (i // width % length + 0.5) * 2 / length - 1
            # A door stands across the way it faces, so it opens outward on that line, on the side it is on.
            out = (x, 0.0) if doors[number] in ("east", "west") else (0.0, z)
            if abs(out[0] + out[1]) > best:
                best, facing = abs(out[0] + out[1]), out
    if facing is None:
        return 0
    return max(range(len(VIEWS)), key=lambda n: (facing[0] * VIEWS[n][0] + facing[1] * VIEWS[n][1]) / math.hypot(*VIEWS[n]))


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
    """Which preview a stamp's cover shows, or None when it has no cover."""
    for view in range(len(VIEWS)):
        if generated(stamp_dir, f"cover_{view}.webp").is_file():
            return view
    return None


def write_thumb(stamp_dir: Path, force: bool = False) -> bool:
    """Create/refresh the stamp's thumb.webp and cover from its previews. Returns True if written."""
    first = generated(stamp_dir, "preview_0.png")
    dst = generated(stamp_dir, THUMB_NAME)
    if not first.is_file():
        return False
    old = cover_of(stamp_dir)
    if not force and old is not None and dst.is_file() and dst.stat().st_mtime >= first.stat().st_mtime:
        return False
    schem = stamp_dir / "schematic.schem"
    view = front_view(schem) if schem.is_file() else 0
    if not generated(stamp_dir, f"preview_{view}.png").is_file():
        view = 0
    with Image.open(generated(stamp_dir, f"preview_{view}.png")) as im:
        near = close_up(im.convert("RGB"))
    for left_over in range(len(VIEWS)):
        if left_over != view:
            generated(stamp_dir, f"cover_{left_over}.webp").unlink(missing_ok=True)
    near.resize((COVER_SIZE, COVER_SIZE), Image.LANCZOS).save(generated(stamp_dir, f"cover_{view}.webp"), "WEBP", quality=84, method=4)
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
