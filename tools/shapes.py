"""
Which stamps are one build in other blocks: the packs repeat each house, crane or chest in up to dozens of palettes.

Two stamps share a shape when they are in one category and fill the same cells, wherever the build stands in its box.
Plants that grow at random on the houses do not count, and neither do a block or two of difference in a whole build.
Only members of a pack start a group: numbered ones ("river dolphin 7", see house_names.py) and those named after the
plot they came from ("chests-mild-pebble-x296-z44"). A palette saved from one in the viewer joins it. The catalog names
each group after its first stamp, and the viewer shows it as one stamp with palettes. Stamps given the same "build" in
stamp.json are one too, also when they fill other cells: the same house furnished, empty or mirrored.
"""
from __future__ import annotations

import base64
import hashlib
import json
import os
import re
import zlib
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

from schem_io import EMPTY_BLOCKS, load_schem, parse_state
from stamp_cache import StampCache, signature
from swap_blocks import shape_of

# A wire is not a palette: circuits that fill the same cells can still do different things.
SEPARATE = {"redstone"}
# These are told apart by what they carry, so the same crate with pumpkins in place of ore is another build.
CARGO = {"loads"}
# Grows at random on a pack's houses, differently on each palette.
GROWTH = frozenset(f"minecraft:{name}" for name in (
    "vine glow_lichen short_grass tall_grass fern large_fern red_mushroom brown_mushroom blue_orchid lilac warped_roots "
    "small_amethyst_bud medium_amethyst_bud large_amethyst_bud amethyst_cluster"
).split())
PLOT = re.compile(r"-x-?\d+-z-?\d+$")
# Smaller than this, filling the same cells says nothing: a flower on a trapdoor is as big as any other.
LEAST = 8
# In stamp.json, what a name like "Empty Corner Porch Farmhouse, Coral Kingdom" is made of.
NAME_PARTS = ("build", "palette", "version", "paletteBlocks")
# Two builds this alike (cells both fill, of all either fills), and this many cells apart at most, are one.
NEAR = (0.99, 2)
# The crane pack changes a wheel's rim or a hook along with the palette.
NEAR_IN = {"cranes": (0.9, 20)}
# Starting other processes only pays off for a whole pack.
MANY = 200


def filled(stamp_dir: Path) -> tuple[np.ndarray, np.ndarray, list[str]]:
    """Which cells of the box count, [y, z, x], with every cell's block as an index into the names that follow."""
    width, height, length, cells, palette = load_schem(stamp_dir / "schematic.schem")
    names = [parse_state(palette.get(i, "minecraft:air"))[0] for i in range(max(palette) + 1)]
    blocks = np.asarray(cells).reshape(height, length, width)
    solid = ~np.array([name in EMPTY_BLOCKS for name in names])[blocks]
    if stamp_dir.parent.name.endswith("houses"):
        built = solid & ~np.array([name in GROWTH for name in names])[blocks]
        solid = built if built.any() else solid
    return solid, blocks, names


def bounds(solid: np.ndarray) -> tuple[slice, ...]:
    """The part of the box the build stands in."""
    at = np.argwhere(solid)
    return tuple(slice(int(low), int(high) + 1) for low, high in zip(at.min(0), at.max(0))) if len(at) else (slice(0, 0),) * 3


def outline(stamp_dir: Path) -> list | None:
    """[a hash of which cells are filled, whether it is a member of a pack], or None for a stamp of its own."""
    try:
        info = json.loads((stamp_dir / "stamp.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    numbered = "variant" in info
    plotted = bool(PLOT.search(stamp_dir.name))
    if not numbered and not plotted and not info.get("madeFrom"):
        return None
    solid, blocks, names = filled(stamp_dir)
    if plotted and not numbered and solid.sum() < LEAST:
        return None
    part = bounds(solid)
    solid = solid[part]
    found = hashlib.sha256(np.packbits(solid).tobytes())
    if stamp_dir.parent.name in CARGO:
        kinds = [shape_of(name.removeprefix("minecraft:")) for name in names]
        kinds = [name if kind == "solid" and not name.endswith(("planks", "log", "wood")) else kind for name, kind in zip(names, kinds)]
        found.update("\n".join(kinds[i] for i in blocks[part][solid]).encode())
    height, length, width = solid.shape
    return [f"{width}x{height}x{length}-{found.hexdigest()[:24]}", numbered or plotted]


def packed(stamp_dir: Path) -> list:
    """[the box, where the build starts in it, the build's size, its filled cells], small enough to keep."""
    solid = filled(stamp_dir)[0]
    part = bounds(solid)
    build = solid[part]
    bits = base64.b64encode(zlib.compress(np.packbits(build).tobytes())).decode()
    return [list(solid.shape), [p.start for p in part], list(build.shape), bits]


def unpacked(kept: list, whole_box: bool) -> np.ndarray:
    """The filled cells of the build itself, or of the box it stands in."""
    box, start, size, bits = kept
    count = int(np.prod(size))
    build = np.unpackbits(np.frombuffer(zlib.decompress(base64.b64decode(bits)), np.uint8), count=count).reshape(size)
    if not whole_box:
        return build
    cells = np.zeros(box, np.uint8)
    cells[tuple(slice(a, a + n) for a, n in zip(start, size))] = build
    return cells


def almost(builds: dict[str, list], near: tuple[float, int]) -> dict[str, str]:
    """From each build that is almost an earlier one to that one. Builds are compared as they stand in boxes of one
    size, and moved together when they are of one size themselves. Each is held against the first of its group only,
    so small differences never add up."""
    alike, apart = near
    joined: dict[str, str] = {}
    for whole_box in (False, True):
        sizes: dict[tuple, list[str]] = defaultdict(list)
        for name, kept in builds.items():
            if name not in joined:
                sizes[tuple(kept[0 if whole_box else 2])].append(name)
        for names in sizes.values():
            if len(names) < 2:
                continue
            cells = np.stack([unpacked(builds[name], whole_box).ravel() for name in names]).astype(np.float32)
            counts, both = cells.sum(1), cells @ cells.T
            heads: list[int] = []
            for i, name in enumerate(names):
                either = counts[heads] + counts[i] - both[i, heads]
                fits = np.flatnonzero((both[i, heads] >= alike * either) & (either - both[i, heads] <= apart))
                if len(fits):
                    joined[name] = names[heads[fits[np.argmax(both[i, heads][fits] / either[fits])]]]
                else:
                    heads.append(i)
    return {name: joined.get(first, first) for name, first in joined.items()}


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


def one_build(rows: list[dict]) -> None:
    """Give all stamps of one named build the same "shape", with every other stamp that shares a shape with one of them:
    furnished, empty and mirrored versions fill other cells."""
    shape_for: dict[tuple[str, str], str] = {}
    renamed: dict[str, str] = {}
    for row in rows:
        if row.get("build"):
            shape = shape_for.setdefault((row["category"], row["build"]), row.get("shape") or row["id"])
            if "shape" in row:
                renamed[row["shape"]] = shape
            row["shape"] = shape
    for row in rows:
        if not row.get("build") and row.get("shape") in renamed:
            row["shape"] = renamed[row["shape"]]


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

    with StampCache("shapes", version=2) as cache:
        keys = {at: folder.resolve().as_posix() for at, folder in folders.items()}
        stale = [at for at, folder in folders.items()
                 if (cache.entries.get(keys[at]) or {}).get("sig") != signature(files(folder))]
        if len(stale) > MANY:
            with ProcessPoolExecutor(min(8, os.cpu_count() or 1)) as pool:
                fresh = dict(zip(stale, pool.map(outline, [folders[at] for at in stale], chunksize=64)))
        else:
            fresh = {at: outline(folders[at]) for at in stale}
        found = {at: cache.get(keys[at], files(folder), lambda at=at: fresh[at] if at in fresh else outline(folders[at]))
                 for at, folder in folders.items()}
    return group(merged(found, folders, files))


def merged(found: dict, folders: dict[tuple[str, str], Path], files) -> dict:
    """The outlines with those that are almost another's replaced by it. Only one stamp of each outline is read."""
    first: dict[str, dict[str, tuple[str, str]]] = defaultdict(dict)
    for at, mine in found.items():
        if mine and mine[1] and at[0] not in CARGO:
            first[at[0]].setdefault(mine[0], at)
    ones = [at for builds in first.values() for at in builds.values()]
    with StampCache("shape-cells", version=1) as cache:
        keys = {at: folders[at].resolve().as_posix() for at in ones}
        stale = [at for at in ones if (cache.entries.get(keys[at]) or {}).get("sig") != signature(files(folders[at]))]
        if len(stale) > MANY:
            with ProcessPoolExecutor(min(8, os.cpu_count() or 1)) as pool:
                fresh = dict(zip(stale, pool.map(packed, [folders[at] for at in stale], chunksize=16)))
        else:
            fresh = {}
        same = {category: almost({name: cache.get(keys[at], files(folders[at]), lambda at=at: fresh[at] if at in fresh else packed(folders[at]))
                                  for name, at in builds.items()}, NEAR_IN.get(category, NEAR))
                for category, builds in first.items()}
    return {at: mine and [same.get(at[0], {}).get(mine[0], mine[0]), mine[1]] for at, mine in found.items()}
