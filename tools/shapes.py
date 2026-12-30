"""
Which stamps are one build in other blocks: the house packs repeat each house in up to dozens of palettes.

Two stamps share a shape when they are in one category and fill the same cells of the same box. Only numbered members of
a pack ("river dolphin 7", see house_names.py) start a group; a palette saved from one in the viewer joins it. The catalog
names each group after its first stamp, and the viewer shows it as one stamp with palettes.
"""
from __future__ import annotations

import hashlib
import json
import os
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

from schem_io import EMPTY_BLOCKS, load_schem, parse_state
from stamp_cache import StampCache, signature

# A wire is not a palette: circuits that fill the same cells can still do different things.
SEPARATE = {"redstone"}
# Starting other processes only pays off for a whole pack.
MANY = 200


def outline(stamp_dir: Path) -> list | None:
    """[a hash of which cells are filled, whether it is a numbered member of a pack], or None for a stamp of its own."""
    try:
        info = json.loads((stamp_dir / "stamp.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    numbered = "variant" in info
    if not numbered and not info.get("madeFrom"):
        return None
    width, height, length, cells, palette = load_schem(stamp_dir / "schematic.schem")
    empty = [i for i, state in palette.items() if parse_state(state)[0] in EMPTY_BLOCKS]
    filled = np.packbits(~np.isin(np.asarray(cells), empty)).tobytes()
    return [f"{width}x{height}x{length}-{hashlib.sha256(filled).hexdigest()[:24]}", numbered]


def group(outlines: dict[tuple[str, str], list | None]) -> dict[str, str]:
    """From (category, stamp id) in catalog order to each grouped stamp's group: the id of its first stamp."""
    alike: dict[tuple[str, str], list[tuple[str, bool]]] = defaultdict(list)
    for (category, stamp_id), found in outlines.items():
        if found:
            alike[category, found[0]].append((stamp_id, found[1]))
    return {
        stamp_id: members[0][0]
        for members in alike.values()
        if len(members) > 1 and any(numbered for _, numbered in members)
        for stamp_id, _ in members
    }


def shape_with(stamp_dir: Path, original: Path, original_shape: str | None) -> str | None:
    """The group a stamp just saved from `original` belongs to: the original's, or a new one named after the original
    when this is its first palette. None when it fills other cells or its original is not in a pack."""
    if stamp_dir.parent.name in SEPARATE:
        return None
    ours, theirs = outline(stamp_dir), outline(original)
    if not ours or not theirs or ours[0] != theirs[0] or not (original_shape or theirs[1]):
        return None
    return original_shape or original.name


def shapes(library: Path, records: list[dict]) -> dict[str, str]:
    """The group of every stamp that shares its shape with another. Only stamps whose files changed are read."""
    folders = {(str(r["category"]), str(r["id"])): library / str(r["category"]) / str(r["id"])
               for r in records if r["category"] not in SEPARATE}

    def files(folder: Path) -> list[Path]:
        return [folder / "stamp.json", folder / "schematic.schem"]

    with StampCache("shapes", version=1) as cache:
        keys = {at: folder.resolve().as_posix() for at, folder in folders.items()}
        stale = [at for at, folder in folders.items()
                 if (cache.entries.get(keys[at]) or {}).get("sig") != signature(files(folder))]
        if len(stale) > MANY:
            with ProcessPoolExecutor(min(8, os.cpu_count() or 1)) as pool:
                fresh = dict(zip(stale, pool.map(outline, [folders[at] for at in stale], chunksize=64)))
        else:
            fresh = {at: outline(folders[at]) for at in stale}
        return group({at: cache.get(keys[at], files(folder), lambda at=at: fresh[at] if at in fresh else outline(folders[at]))
                      for at, folder in folders.items()})
