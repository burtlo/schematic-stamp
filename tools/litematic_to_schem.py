#!/usr/bin/env python3
"""
Import a Litematica .litematic file into the library as a stamp.

Every region is merged into one Sponge v2 .schem (regions are placed by their
Position; negative sizes are normalised). Block entities are kept, entities are
dropped. The stamp folder gets stamp.json and materials.json like
extract_library.py writes, plus the litematic's name/author in stamp.json.

Usage:
  node scripts/python.mjs tools/litematic_to_schem.py import/abfielder/brewer.litematic \
      --category redstone --id redstone-auto-potion-brewer --name "Auto Potion Brewer"
"""
from __future__ import annotations

import argparse
import json
import re
from pathlib import Path

import nbtlib
import numpy as np

from extract_library import DEFAULT_DEST, write_stamp_files
from schem_io import DEFAULT_JAR
from world_to_schem import BE_SKIP_KEYS, encode_varints

AIR = "minecraft:air"


def palette_name(entry: nbtlib.Compound) -> str:
    name = str(entry["Name"])
    props = entry.get("Properties")
    if not props:
        return name
    inner = ",".join(f"{k}={props[k]}" for k in sorted(props))
    return f"{name}[{inner}]"


def unpack_litematic_states(longs: np.ndarray, palette_len: int, count: int) -> np.ndarray:
    """Litematica packs indices tightly, letting values straddle two longs."""
    bits = max(2, (palette_len - 1).bit_length())
    words = [int(v) & 0xFFFFFFFFFFFFFFFF for v in longs.tolist()]
    mask = (1 << bits) - 1
    out = np.empty(count, dtype=np.int64)
    for i in range(count):
        start = i * bits
        word, offset = divmod(start, 64)
        value = words[word] >> offset
        if offset + bits > 64:
            value |= words[word + 1] << (64 - offset)
        out[i] = value & mask
    return out


def region_bounds(region: nbtlib.Compound) -> tuple[tuple[int, int, int], tuple[int, int, int]]:
    """(min corner, size) in schematic space for a region with possibly negative size."""
    pos = region["Position"]
    size = region["Size"]
    lo, dims = [], []
    for axis in ("x", "y", "z"):
        p, s = int(pos[axis]), int(size[axis])
        lo.append(p + s + 1 if s < 0 else p)
        dims.append(abs(s))
    return (lo[0], lo[1], lo[2]), (dims[0], dims[1], dims[2])


def build_schem(
    vol: np.ndarray,
    names: list[str],
    entities: nbtlib.List,
    *,
    data_version: int,
    name: str,
    author: str,
    created_by: str,
) -> nbtlib.File:
    """Sponge v2 root from a (y, z, x) array of indices into names."""
    height, length, width = vol.shape
    used, local = np.unique(vol.reshape(-1), return_inverse=True)
    return nbtlib.File(
        {
            "Version": nbtlib.Int(2),
            "DataVersion": nbtlib.Int(data_version),
            "Width": nbtlib.Short(width),
            "Height": nbtlib.Short(height),
            "Length": nbtlib.Short(length),
            "Offset": nbtlib.IntArray([0, 0, 0]),
            "PaletteMax": nbtlib.Int(len(used)),
            "Palette": nbtlib.Compound({names[g]: nbtlib.Int(i) for i, g in enumerate(used)}),
            "BlockData": nbtlib.ByteArray(
                np.frombuffer(encode_varints(local.astype(np.int64)), dtype=np.int8).copy()
            ),
            "BlockEntities": entities,
            "Metadata": nbtlib.Compound(
                {
                    "Name": nbtlib.String(name),
                    "Author": nbtlib.String(author),
                    "CreatedBy": nbtlib.String(created_by),
                }
            ),
        },
        root_name="",
    )


def save_stamp(
    root: nbtlib.File,
    out_dir: Path,
    stamp_id: str,
    category: str,
    jar: Path,
    *,
    name: str,
    description: str = "",
    author: str = "",
    source: str = "",
) -> None:
    """Write schematic.schem, stamp.json and materials.json into out_dir."""
    out_dir.mkdir(parents=True, exist_ok=True)
    root.save(out_dir / "schematic.schem", gzipped=True)
    write_stamp_files(out_dir, stamp_id, category, jar, name=name)
    stamp_path = out_dir / "stamp.json"
    stamp = json.loads(stamp_path.read_text(encoding="utf-8"))
    if "description" not in stamp.get("edited", []):
        stamp["description"] = description
    if author:
        stamp["author"] = author
    if source:
        stamp["source"] = source
    stamp_path.write_text(json.dumps(stamp, indent=2) + "\n", encoding="utf-8")
    print(
        f"{stamp_id}: {int(root['Width'])}x{int(root['Height'])}x{int(root['Length'])}, "
        f"{len(root['Palette'])} states, {len(root['BlockEntities'])} block entities -> {out_dir}"
    )


def convert(litematic: Path) -> tuple[nbtlib.File, nbtlib.Compound]:
    """Return (Sponge v2 schem root, litematic Metadata)."""
    src = nbtlib.load(litematic)
    regions = list(src["Regions"].values())
    bounds = [region_bounds(r) for r in regions]
    mins = [min(b[0][i] for b in bounds) for i in range(3)]
    maxs = [max(b[0][i] + b[1][i] for b in bounds) for i in range(3)]
    width, height, length = (maxs[i] - mins[i] for i in range(3))

    names = [AIR]
    lookup = {AIR: 0}
    vol = np.zeros((height, length, width), dtype=np.int64)
    entities = nbtlib.List[nbtlib.Compound]()

    for region, ((rx, ry, rz), (sx, sy, sz)) in zip(regions, bounds):
        palette = [palette_name(p) for p in region["BlockStatePalette"]]
        global_ids = []
        for name in palette:
            if name not in lookup:
                lookup[name] = len(names)
                names.append(name)
            global_ids.append(lookup[name])
        states = unpack_litematic_states(
            np.asarray(region["BlockStates"], dtype=np.int64), len(palette), sx * sy * sz
        )
        block = np.asarray(global_ids, dtype=np.int64)[states].reshape(sy, sz, sx)
        ox, oy, oz = rx - mins[0], ry - mins[1], rz - mins[2]
        target = vol[oy : oy + sy, oz : oz + sz, ox : ox + sx]
        np.copyto(target, block, where=block != 0)

        for be in region.get("TileEntities", []):
            x, y, z = int(be["x"]) + ox, int(be["y"]) + oy, int(be["z"]) + oz
            entry = nbtlib.Compound({k: v for k, v in be.items() if k not in BE_SKIP_KEYS})
            block_name = names[int(vol[y, z, x])].split("[", 1)[0]
            entry["Id"] = nbtlib.String(str(be.get("id", block_name)))
            entry["Pos"] = nbtlib.IntArray([x, y, z])
            entities.append(entry)

    meta = src["Metadata"]
    root = build_schem(
        vol,
        names,
        entities,
        data_version=int(src.get("MinecraftDataVersion", 0)),
        name=str(meta.get("Name", litematic.stem)),
        author=str(meta.get("Author", "")),
        created_by="litematic_to_schem.py",
    )
    return root, meta


def slugify(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")


def main() -> None:
    parser = argparse.ArgumentParser(description="Import a .litematic into library/ as a stamp.")
    parser.add_argument("litematic", type=Path)
    parser.add_argument("--category", required=True, help="Library folder, e.g. redstone")
    parser.add_argument("--id", help="Stamp id (default: <category>-<litematic name>)")
    parser.add_argument("--name", help="Display name (default: litematic Metadata.Name)")
    parser.add_argument("--description", default="")
    parser.add_argument("--source", default="", help="Where the schematic came from (URL)")
    parser.add_argument("--dest", type=Path, default=DEFAULT_DEST)
    parser.add_argument("--jar", type=Path, default=DEFAULT_JAR)
    args = parser.parse_args()

    root, meta = convert(args.litematic)
    lit_name = str(meta.get("Name", args.litematic.stem))
    stamp_id = args.id or f"{slugify(args.category)}-{slugify(lit_name)}"
    save_stamp(
        root,
        args.dest / args.category / stamp_id,
        stamp_id,
        args.category,
        args.jar,
        name=args.name or lit_name,
        description=args.description,
        author=str(meta.get("Author", "")),
        source=args.source,
    )

if __name__ == "__main__":
    main()
