#!/usr/bin/env python3
"""
Make a new stamp from an existing one by cropping it and swapping blocks.

Use it to split a schematic that holds several copies of a machine into one
copy, or to make a material variant (e.g. a barrel where the original has a
shulker box). Block entities outside the crop are dropped; a swapped block's
entity gets the new id and loses its contents.

Usage:
  node scripts/python.mjs tools/stamp_variant.py library/redstone/redstone-auto-potion-brewer \
      --crop 0,0,0,1,6,6 --replace minecraft:shulker_box=minecraft:barrel[facing=up,open=false] \
      --id redstone-potion-brewer-barrel --name "Potion Brewer (Barrel)" \
      --nickname "violet brewer" --variant 2 --family-size 2
"""
from __future__ import annotations

import argparse
import json
import shutil
from pathlib import Path

import nbtlib
import numpy as np

from extract_library import DEFAULT_DEST
from litematic_to_schem import build_schem, save_stamp
from schem_io import DEFAULT_JAR, ROLE_CATALOGS, decode_blockdata, generated, is_plain_solid, materials_for_schem, parse_state
from solid_blocks import EXTRA_SOLIDS, is_swap_target
from world_to_schem import encode_varints


def parse_box(text: str) -> tuple[int, int, int, int, int, int]:
    """'x0,y0,z0,x1,y1,z1', inclusive corners."""
    values = [int(v) for v in text.split(",")]
    if len(values) != 6:
        raise argparse.ArgumentTypeError("crop needs six numbers: x0,y0,z0,x1,y1,z1")
    x0, y0, z0, x1, y1, z1 = values
    return min(x0, x1), min(y0, y1), min(z0, z1), max(x0, x1), max(y0, y1), max(z0, z1)


def parse_replace(text: str) -> tuple[str, str]:
    old, sep, new = text.partition("=")
    if not sep or not old or not new:
        raise argparse.ArgumentTypeError("replace needs OLD_BLOCK=NEW_STATE")
    return old, new


def make_variant(
    schem_path: Path,
    crop: tuple[int, int, int, int, int, int] | None,
    replacements: list[tuple[str, str]],
) -> nbtlib.File:
    src = nbtlib.load(schem_path)
    width, height, length = int(src["Width"]), int(src["Height"]), int(src["Length"])
    by_index = {int(v): str(k) for k, v in src["Palette"].items()}
    arr = np.asarray(decode_blockdata(bytes(src["BlockData"]), width, height, length), dtype=np.int64)
    vol = arr.reshape(height, length, width)

    x0, y0, z0, x1, y1, z1 = crop or (0, 0, 0, width - 1, height - 1, length - 1)
    vol = vol[y0 : y1 + 1, z0 : z1 + 1, x0 : x1 + 1]

    swap = dict(replacements)
    names: list[str] = []
    for i in range(max(by_index) + 1):
        state = by_index.get(i, "minecraft:air")
        names.append(swap.get(state.split("[", 1)[0], state))

    entities = nbtlib.List[nbtlib.Compound]()
    for be in src.get("BlockEntities", []):
        x, y, z = (int(v) for v in be["Pos"])
        if not (x0 <= x <= x1 and y0 <= y <= y1 and z0 <= z <= z1):
            continue
        entry = nbtlib.Compound(be)
        entry["Pos"] = nbtlib.IntArray([x - x0, y - y0, z - z0])
        old_id = str(be["Id"])
        if old_id in swap:
            entry = nbtlib.Compound({"Id": nbtlib.String(swap[old_id].split("[", 1)[0]), "Pos": entry["Pos"]})
        entities.append(entry)

    meta = src.get("Metadata", {})
    return build_schem(
        vol,
        names,
        entities,
        data_version=int(src["DataVersion"]),
        name=str(meta.get("Name", schem_path.parent.name)),
        author=str(meta.get("Author", "")),
        created_by="stamp_variant.py",
    )


def swap_cells(src: nbtlib.File, swaps: list[tuple[str, list[int]]], also_solid: frozenset[str] = frozenset()) -> None:
    """Put each new state in the listed cells (index x + z*width + y*width*length), leaving all else as it is.

    Only plain solid blocks (or also_solid ones) may be replaced, so nothing with contents or a function is lost.
    """
    width, height, length = int(src["Width"]), int(src["Height"]), int(src["Length"])
    cells = np.asarray(decode_blockdata(bytes(src["BlockData"]), width, height, length), dtype=np.int64)
    names = {int(v): str(k) for k, v in src["Palette"].items()}
    index = {name: i for i, name in names.items()}
    solid = {i for i, name in names.items() if is_plain_solid(parse_state(name)[0]) or parse_state(name)[0] in also_solid}
    if not any(where for _, where in swaps):
        raise ValueError("Nothing to swap.")
    before = cells.copy()
    for state, where in swaps:
        if not is_swap_target(state):
            raise ValueError(f"{state} is not a solid block to build with.")
        if any(not 0 <= cell < len(cells) or int(before[cell]) not in solid for cell in where):
            raise ValueError("Only the build's solid blocks can be swapped.")
        if state not in index:
            index[state] = max(names) + 1
            names[index[state]] = state
        cells[where] = index[state]
    used, local = np.unique(cells, return_inverse=True)
    src["PaletteMax"] = nbtlib.Int(len(used))
    src["Palette"] = nbtlib.Compound({names[int(old)]: nbtlib.Int(new) for new, old in enumerate(used)})
    src["BlockData"] = nbtlib.ByteArray(np.frombuffer(encode_varints(local.reshape(-1).astype(np.int64)), dtype=np.int8).copy())


# Names a voice command finds a stamp by; the copy must not answer to the original's.
VOICE_KEYS = ("nickname", "variant", "family_size")


def save_swapped(source: Path, swaps: list[tuple[str, list[int]]], name: str, jar: Path) -> Path:
    """Save a stamp beside its source with some solid blocks swapped; returns the new folder.

    Item frames, contents, circuit tests, setup notes and the credit all carry over.
    """
    info = json.loads((source / "stamp.json").read_text(encoding="utf-8"))
    root = nbtlib.load(source / "schematic.schem")
    swap_cells(root, swaps, EXTRA_SOLIDS if info.get("madeFrom") else frozenset())
    if "Name" in root.get("Metadata", {}):
        root["Metadata"]["Name"] = nbtlib.String(name)
    first = str(info.get("madeFrom") or info["id"])
    blocks = list(dict.fromkeys(parse_state(state)[0].removeprefix("minecraft:").replace("_", "-") for state, _ in swaps))
    base = f"{first}--{'-'.join(blocks[:2])}"
    number, stamp_id = 1, base
    while (source.parent / stamp_id).exists():
        number += 1
        stamp_id = f"{base}-{number}"
    out_dir = source.parent / stamp_id
    out_dir.mkdir()
    try:
        root.save(out_dir / "schematic.schem", gzipped=True)
        circuit = source / "schematic.circuit.json"
        if circuit.is_file():
            data = json.loads(circuit.read_text(encoding="utf-8"))
            data["name"] = name
            (out_dir / circuit.name).write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        stamp = {**{k: v for k, v in info.items() if k not in VOICE_KEYS}, "id": stamp_id, "name": name, "madeFrom": first}
        (out_dir / "stamp.json").write_text(json.dumps(stamp, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        category = str(info.get("category") or source.parent.name)
        rows = materials_for_schem(out_dir / "schematic.schem", jar, roles=category in ROLE_CATALOGS,
                                   also_solid=frozenset(parse_state(state)[0] for state, _ in swaps)
                                   | (EXTRA_SOLIDS | {"minecraft:gray_concrete"} if info.get("madeFrom") else frozenset()))
        generated(out_dir, "materials.json", create=True).write_text(
            json.dumps({"items": rows}, indent=2) + "\n", encoding="utf-8")
    except BaseException:
        shutil.rmtree(out_dir, ignore_errors=True)
        raise
    return out_dir


def main() -> None:
    parser = argparse.ArgumentParser(description="Crop a stamp and swap blocks to make a variant stamp.")
    parser.add_argument("stamp", type=Path, help="Source stamp folder (with schematic.schem)")
    parser.add_argument("--crop", type=parse_box, help="x0,y0,z0,x1,y1,z1 inclusive, in schematic space")
    parser.add_argument("--replace", type=parse_replace, action="append", default=[],
                        help="OLD_BLOCK=NEW_STATE, e.g. minecraft:shulker_box=minecraft:barrel[facing=up,open=false]")
    parser.add_argument("--id", required=True)
    parser.add_argument("--name", required=True)
    parser.add_argument("--category", help="Default: the source stamp's category")
    parser.add_argument("--description", help="Default: the source stamp's description")
    parser.add_argument("--nickname", help="Voice nickname shared by the variant family")
    parser.add_argument("--variant", type=int, help="Variant number within the nickname family")
    parser.add_argument("--family-size", type=int)
    parser.add_argument("--tag", action="append", default=[], help="Extra tag (repeatable)")
    parser.add_argument("--dest", type=Path, default=DEFAULT_DEST)
    parser.add_argument("--jar", type=Path, default=DEFAULT_JAR)
    args = parser.parse_args()

    source = json.loads((args.stamp / "stamp.json").read_text(encoding="utf-8"))
    category = args.category or source["category"]
    root = make_variant(args.stamp / "schematic.schem", args.crop, args.replace)
    out_dir = args.dest / category / args.id
    save_stamp(
        root,
        out_dir,
        args.id,
        category,
        args.jar,
        name=args.name,
        description=source.get("description", "") if args.description is None else args.description,
        author=source.get("author", ""),
        source=source.get("source", ""),
    )

    stamp_path = out_dir / "stamp.json"
    stamp = json.loads(stamp_path.read_text(encoding="utf-8"))
    if args.nickname:
        stamp["nickname"] = args.nickname
    if args.variant is not None:
        stamp["variant"] = args.variant
    if args.family_size is not None:
        stamp["family_size"] = args.family_size
    stamp["tags"] = list(dict.fromkeys([category, *([args.nickname] if args.nickname else []), *args.tag]))
    stamp_path.write_text(json.dumps(stamp, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
