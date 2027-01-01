#!/usr/bin/env python3
"""
A stamp for each color gradient and color combination of the viewer's Design tab: its blocks side by side in one row on the ground.

They come from GRADIENTS and COMBINATIONS in web/src/viewer/texture.ts, so both always show the same blocks. Run again after
changing them; rows whose blocks are the same keep their files, and with them their pictures.

Usage:
  npm run stamp -- generate gradients
"""
from __future__ import annotations

import argparse
import json
import re
from pathlib import Path

from extract_library import DEFAULT_DEST
from layout_to_stamp import Layout, build
from litematic_to_schem import save_stamp
from schem_io import DEFAULT_JAR, display_name, generated, load_lang, load_schem, materials_for_schem
from stamp_origin import OURS

CATEGORY = "color_gradients"
TEXTURES = Path(__file__).resolve().parents[1] / "web" / "src" / "viewer" / "texture.ts"
ENTRY = re.compile(r'\{ id: "(?:color|combo)-([a-z0-9-]+)", name: "([^"]+)", (?:builds: (\d+), )?blocks: \[([^\]]+)\] \}')


def listed_rows(source: str, constant: str) -> list[re.Match[str]]:
    """Every line of one of the Design tab's lists, in its order."""
    listed = re.search(rf"export const {constant}\b.*?= \[\n(.*?)\n\];", source, re.S)
    if not listed:
        raise ValueError(f"{constant} was not found")
    rows = [line for line in listed.group(1).strip().splitlines() if not line.strip().startswith("//")]
    found = [ENTRY.search(row) for row in rows]
    if not all(found):
        raise ValueError(f"a line of {constant} could not be read")
    return found


def gradients(source: str) -> list[tuple[str, str, list[str]]]:
    """Id, name and blocks of every gradient."""
    return [(match[1], match[2], re.findall(r'"([^"]+)"', match[4])) for match in listed_rows(source, "GRADIENTS")]


def combinations(source: str) -> list[tuple[str, str, list[str], int]]:
    """Id, name and blocks of every combination, and how many builds of the library have it."""
    return [(match[1], match[2], re.findall(r'"([^"]+)"', match[4]), int(match[3])) for match in listed_rows(source, "COMBINATIONS")]


def row(name: str, blocks: list[str]) -> Layout:
    """One layer, one block deep, west to east."""
    letters = [chr(ord("a") + i) for i in range(len(blocks))]
    legend = {".": "minecraft:air", **{letter: f"minecraft:{block}" for letter, block in zip(letters, blocks)}}
    return Layout({"name": name}, legend, {0: ["".join(letters)]})


def is_same(schem: Path, blocks: list[str]) -> bool:
    if not schem.is_file():
        return False
    width, height, length, cells, palette = load_schem(schem)
    return (width, height, length) == (len(blocks), 1, 1) and [palette[i] for i in cells] == [f"minecraft:{block}" for block in blocks]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--dest", type=Path, default=DEFAULT_DEST)
    parser.add_argument("--jar", type=Path, default=DEFAULT_JAR)
    args = parser.parse_args()
    lang = load_lang(args.jar)
    source = TEXTURES.read_text(encoding="utf-8")
    stamps = [(f"gradient-{key}", f"Gradient - {name}", blocks, "") for key, name, blocks in gradients(source)]
    stamps += [
        (f"combination-{key}", f"Combination - {name}", blocks, f" Use most of the first and a little of the last. Found together in {builds} different builds.")
        for key, name, blocks, builds in combinations(source)
    ]
    for stamp_id, name, blocks, note in stamps:
        out = args.dest / CATEGORY / stamp_id
        if is_same(out / "schematic.schem", blocks) and json.loads((out / "stamp.json").read_text(encoding="utf-8")).get("sourceId"):
            continue
        names = ", ".join(display_name(f"minecraft:{block}", lang) for block in blocks)
        save_stamp(build(row(name, blocks)), out, stamp_id, CATEGORY, args.jar, name=name, description=f"From west to east: {names}.{note}")
        # Gray concrete is left out of lists as a showcase floor, but here it is one of the colors.
        items = materials_for_schem(out / "schematic.schem", args.jar, also_solid=frozenset(f"minecraft:{block}" for block in blocks))
        generated(out, "materials.json", create=True).write_text(json.dumps({"items": items}, indent=2) + "\n", encoding="utf-8")
        stamp = json.loads((out / "stamp.json").read_text(encoding="utf-8"))
        (out / "stamp.json").write_text(json.dumps({**stamp, "sourceId": OURS}, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
