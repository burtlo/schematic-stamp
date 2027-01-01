#!/usr/bin/env python3
"""
Give the house packs speakable names: "<two-word family nickname> <variant number>".

Showcase packs repeat each building in many colour schemes. Variants of one
building share (almost) the same block occupancy, so stamps are grouped into
structure families by comparing which voxels are filled, ignoring materials:

  1. exact families: identical dimensions and occupancy;
  2. near-identical families (a lamp or plant moved) are merged when their
     occupancy overlap (intersection / union) is at least --threshold.

Each family gets a unique two-word nickname (same word lists the voice mod
uses, never one already in the voice catalog) and variants are numbered in
world order: "Silver Lantern 1", "Silver Lantern 2", ...

Names are stable across runs: a family keeps the nickname already stored in
its first stamp's stamp.json.

  node scripts/python.mjs tools/house_names.py --dry-run
  node scripts/python.mjs tools/house_names.py
  node scripts/python.mjs tools/house_names.py --sheets out/   # contact sheets per family
"""
from __future__ import annotations

import argparse
import csv
import json
import re
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

from schem_io import EMPTY_BLOCKS, generated, load_schem

REPO = Path(__file__).resolve().parent.parent
DEFAULT_LIBRARY = REPO / "library"
VOICE = REPO / "buildprint-voice"
HOUSE_CATEGORIES = ("japanese_houses", "modern_houses", "medieval_houses", "fantasy_houses")

# Same vocabulary as buildprint-voice/catalog_alias_plan.py: already proven to
# survive the Parakeet speech recogniser. Duplicates removed.
ADJECTIVES = list(dict.fromkeys((
    "silver copper yellow green purple golden blue red white black brown winter summer spring "
    "autumn velvet quiet rapid magic giant little flying floating dancing lucky ruby gentle sunny "
    "frozen happy bronze amber wooden marble paper glass ocean forest mountain river "
    "thunder calm bright olive honey lemon vanilla rocky misty royal wild urban tropical clear"
).split()))
NOUNS = list(dict.fromkeys((
    "lantern tiger planet cabin garden pocket rocket meadow hammer pencil falcon pine forest "
    "mountain river apple basket bridge candle castle dolphin eagle feather flower guitar "
    "island lemon marble mirror monkey ocean orange panda parrot pebble pillow rabbit rainbow "
    "robot rose sailor salmon seal shadow shell silver sparrow spider star stone tower train "
    "turtle valley violin whale window wolf zebra"
).split()))
GENERATED = re.compile(r"[^-]+-(.+)-x-?\d+-z-?\d+$")
NUMBERED = re.compile(r"-(\d+)-x-?\d+-z-?\d+$")


# ---------------------------------------------------------------- families


def occupancy(path: str) -> tuple[str, np.ndarray]:
    w, h, l, arr, palette = load_schem(Path(path))
    blocks = np.frombuffer(arr.tobytes(), dtype=np.uint16).reshape(h, l, w)
    empty = np.zeros(max(palette) + 1, dtype=bool)
    for index, state in palette.items():
        empty[index] = state.split("[", 1)[0] in EMPTY_BLOCKS
    return path, ~empty[blocks]


def world_order(stamp_dir: Path) -> int:
    match = NUMBERED.search(stamp_dir.name)
    return int(match[1]) if match else 0


def families_for(stamp_dirs: list[Path], threshold: float) -> list[list[Path]]:
    """Group stamps into structure families; each family sorted in world order."""
    with ProcessPoolExecutor() as pool:
        occ = dict(pool.map(occupancy, [str(d / "schematic.schem") for d in stamp_dirs], chunksize=32))
    exact: dict[tuple, list[Path]] = defaultdict(list)
    for d in stamp_dirs:
        o = occ[str(d / "schematic.schem")]
        exact[(o.shape, np.packbits(o).tobytes())].append(d)
    keys = list(exact)
    parent = list(range(len(keys)))

    def find(i: int) -> int:
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    by_shape: dict[tuple, list[int]] = defaultdict(list)
    for i, key in enumerate(keys):
        by_shape[key[0]].append(i)
    reps = {i: occ[str(exact[k][0] / "schematic.schem")] for i, k in enumerate(keys)}
    for members in by_shape.values():
        for a in range(len(members)):
            for b in range(a + 1, len(members)):
                i, j = members[a], members[b]
                x, y = reps[i], reps[j]
                union = np.count_nonzero(x | y)
                if union and np.count_nonzero(x & y) / union >= threshold:
                    parent[find(i)] = find(j)
    merged: dict[int, list[Path]] = defaultdict(list)
    for i, key in enumerate(keys):
        merged[find(i)].extend(exact[key])
    families = [sorted(m, key=world_order) for m in merged.values()]
    families.sort(key=lambda f: world_order(f[0]))
    return families


# ---------------------------------------------------------------- nicknames


def reserved_names() -> set[str]:
    """Every nickname the voice catalog already answers to."""
    names: set[str] = set()
    for tsv, column in ((VOICE / "blueprint-catalog.tsv", 2), (VOICE / "blueprint-aliases.tsv", 1)):
        if not tsv.is_file():
            continue
        with tsv.open(encoding="utf-8-sig", newline="") as stream:
            for row in csv.reader(stream, delimiter="\t"):
                if len(row) > column:
                    names.add(row[column].strip().lower())
                match = GENERATED.fullmatch(Path(row[0]).stem) if row else None
                if match:
                    names.add(match[1].replace("-", " "))
    return names


def nickname_pool(offset: int):
    """Adjective-noun pairs spread so neighbouring families sound different."""
    for k in range(len(ADJECTIVES)):
        for n in range(len(NOUNS)):
            adj = ADJECTIVES[(n * 17 + k + offset) % len(ADJECTIVES)]
            noun = NOUNS[(n * 11 + offset) % len(NOUNS)]
            if adj != noun:
                yield f"{adj} {noun}"


def read_stamp(stamp_dir: Path) -> dict:
    path = stamp_dir / "stamp.json"
    return json.loads(path.read_text(encoding="utf-8")) if path.is_file() else {}


def title(words: str) -> str:
    return " ".join(w.capitalize() for w in words.split())


# ---------------------------------------------------------------- sheets


def write_sheet(path: Path, family: list[Path], label: str, cols: int = 10, cell: int = 96) -> None:
    from PIL import Image, ImageDraw

    rows = (len(family) + cols - 1) // cols
    sheet = Image.new("RGB", (cols * cell, rows * cell + 22), (24, 26, 32))
    ImageDraw.Draw(sheet).text((6, 4), label, fill=(240, 215, 140))
    for i, d in enumerate(family):
        thumb = generated(d, "thumb.webp")
        if not thumb.is_file():
            continue
        with Image.open(thumb) as im:
            im = im.convert("RGB").resize((cell - 4, cell - 4))
            sheet.paste(im, ((i % cols) * cell + 2, 22 + (i // cols) * cell + 2))
    sheet.save(path)


# ---------------------------------------------------------------- main


def main() -> None:
    parser = argparse.ArgumentParser(description="Family nicknames + variant numbers for house stamps.")
    parser.add_argument("--library", type=Path, default=DEFAULT_LIBRARY)
    parser.add_argument("--categories", nargs="*", default=list(HOUSE_CATEGORIES))
    parser.add_argument("--threshold", type=float, default=0.93, help="Occupancy overlap to merge families")
    parser.add_argument("--aliases", type=Path, default=VOICE / "house-aliases.tsv",
                        help="Voice alias TSV to write (relative schem path -> spoken name)")
    parser.add_argument("--sheets", type=Path, help="Write one contact sheet PNG per family here")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    reserved = reserved_names()
    taken: set[str] = set()
    plan: list[tuple[str, list[Path], str]] = []  # category, family, nickname
    for c_index, category in enumerate(args.categories):
        stamp_dirs = sorted(p.parent for p in (args.library / category).glob("*/schematic.schem"))
        if not stamp_dirs:
            continue
        families = families_for(stamp_dirs, args.threshold)
        pool = nickname_pool(offset=(c_index + 11) * 7)
        for family in families:
            existing = read_stamp(family[0]).get("nickname")
            if existing and existing not in taken and existing not in reserved:
                nickname = existing
            else:
                nickname = next(p for p in pool if p not in reserved and p not in taken)
            taken.add(nickname)
            plan.append((category, family, nickname))
        sizes = sorted(len(f) for f in families)
        print(f"{category}: {len(stamp_dirs)} stamps -> {len(families)} families "
              f"(median {sizes[len(sizes) // 2]}, max {sizes[-1]}, singles {sizes.count(1)})")

    if args.sheets:
        args.sheets.mkdir(parents=True, exist_ok=True)
        for category, family, nickname in plan:
            write_sheet(args.sheets / f"{category}-{nickname.replace(' ', '-')}.png", family,
                        f"{category}: {title(nickname)} ({len(family)} variants)")
        print(f"sheets -> {args.sheets}")

    if args.dry_run:
        for category, family, nickname in plan[:12]:
            print(f"  {category:16} {title(nickname):18} x{len(family):<3} {family[0].name}")
        return

    aliases: list[tuple[str, str]] = []
    for category, family, nickname in plan:
        for variant, stamp_dir in enumerate(family, 1):
            stamp = read_stamp(stamp_dir)
            spoken = f"{nickname} {variant}"
            # A name given in the viewer stays; the family's nickname still finds the stamp.
            own_name = stamp.get("name") and (stamp.get("renamed") or stamp.get("madeFrom"))
            stamp.update(
                {
                    "name": stamp["name"] if own_name else title(spoken),
                    "nickname": nickname,
                    "variant": variant,
                    "family_size": len(family),
                    "tags": stamp.get("tags") or [category],
                }
            )
            (stamp_dir / "stamp.json").write_text(json.dumps(stamp, indent=2) + "\n", encoding="utf-8")
            aliases.append((f"{category}/{stamp_dir.name}.schem", spoken))
    args.aliases.parent.mkdir(parents=True, exist_ok=True)
    with args.aliases.open("w", encoding="utf-8", newline="") as stream:
        csv.writer(stream, delimiter="\t", lineterminator="\n").writerows(sorted(aliases))
    print(f"Named {len(aliases)} stamps in {len(plan)} families; voice aliases -> {args.aliases}")


if __name__ == "__main__":
    main()
