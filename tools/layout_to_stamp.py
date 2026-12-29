#!/usr/bin/env python3
"""
Build a stamp from a hand-drawn layer layout, for designs that only exist as
videos or pictures.

A layout file has `key: value` header lines, a `legend:` block mapping one
character to a block state, then `layer <y>:` blocks of rows. Each row runs
west to east (x) and rows run north to south (z); `.` and missing cells are
air, and unlisted layers are empty. Redstone dust connections are computed
from neighbours, and container/comparator block entities are added empty.

  name: Bubble Elevator
  category: redstone
  id: redstone-bubble-elevator
  legend:
    S minecraft:soul_sand
    D minecraft:dropper[facing=east,triggered=false]
  layer 0:
    ..S
  layer 1:
    .D~

Header keys: name, category, id, author, source, description, nickname, tags
(comma separated).

Usage:
  node scripts/python.mjs tools/layout_to_stamp.py import/handbuilt/bubble-elevator.txt
"""
from __future__ import annotations

import argparse
import json
import re
from dataclasses import dataclass, field
from pathlib import Path

import nbtlib
import numpy as np

from extract_library import DEFAULT_DEST
from litematic_to_schem import build_schem, save_stamp
from redstone_wire import AIR, base_name, connect_wires
from schem_io import DEFAULT_JAR

STATE_DATA_VERSION = 4556
"""States are written with current block names, so the game must not upgrade them."""

BLOCK_ENTITY_BLOCKS = frozenset(
    {
        "minecraft:chest",
        "minecraft:trapped_chest",
        "minecraft:barrel",
        "minecraft:hopper",
        "minecraft:dropper",
        "minecraft:dispenser",
        "minecraft:comparator",
        "minecraft:furnace",
        "minecraft:brewing_stand",
    }
)
LAYER = re.compile(r"^layer\s+(\d+)\s*:$")


@dataclass
class Layout:
    header: dict[str, str] = field(default_factory=dict)
    legend: dict[str, str] = field(default_factory=lambda: {".": AIR})
    layers: dict[int, list[str]] = field(default_factory=dict)


def parse_layout(text: str) -> Layout:
    layout = Layout()
    section: str | None = None
    current: list[str] | None = None
    for raw in text.splitlines():
        line = raw.rstrip()
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        if stripped == "legend:":
            section, current = "legend", None
            continue
        match = LAYER.match(stripped)
        if match:
            section, current = "layer", []
            layout.layers[int(match.group(1))] = current
            continue
        if section == "legend":
            char, _, state = stripped.partition(" ")
            if len(char) != 1 or not state.strip():
                raise ValueError(f"legend lines are '<char> <block state>': {raw!r}")
            layout.legend[char] = state.strip()
        elif section == "layer" and current is not None:
            current.append(stripped)
        else:
            key, sep, value = stripped.partition(":")
            if not sep:
                raise ValueError(f"expected 'key: value' header: {raw!r}")
            layout.header[key.strip()] = value.strip()
    return layout


def layout_states(layout: Layout) -> np.ndarray:
    """(y, z, x) array of block state strings."""
    if not layout.layers:
        raise ValueError("layout has no layers")
    height = max(layout.layers) + 1
    length = max(len(rows) for rows in layout.layers.values())
    width = max(len(row) for rows in layout.layers.values() for row in rows)
    states = np.full((height, length, width), AIR, dtype=object)
    for y, rows in layout.layers.items():
        for z, row in enumerate(rows):
            for x, char in enumerate(row):
                if char not in layout.legend:
                    raise ValueError(f"layer {y} row {z}: '{char}' is not in the legend")
                states[y, z, x] = layout.legend[char]
    connect_wires(states)
    return states


def build(layout: Layout) -> nbtlib.File:
    return build_states(layout_states(layout), layout.header.get("name", ""), layout.header.get("author", ""))


def build_states(states: np.ndarray, name: str, author: str = "") -> nbtlib.File:
    """A schematic of a (y, z, x) array of block state strings."""
    names = [AIR]
    lookup = {AIR: 0}
    vol = np.zeros(states.shape, dtype=np.int64)
    entities = nbtlib.List[nbtlib.Compound]()
    for (y, z, x), state in np.ndenumerate(states):
        if state not in lookup:
            lookup[state] = len(names)
            names.append(state)
        vol[y, z, x] = lookup[state]
        if base_name(state) in BLOCK_ENTITY_BLOCKS:
            entities.append(
                nbtlib.Compound({"Id": nbtlib.String(base_name(state)), "Pos": nbtlib.IntArray([x, y, z])})
            )
    return build_schem(
        vol,
        names,
        entities,
        data_version=STATE_DATA_VERSION,
        name=name,
        author=author,
        created_by="layout_to_stamp.py",
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Build a library stamp from a layer layout file.")
    parser.add_argument("layout", type=Path)
    parser.add_argument("--dest", type=Path, default=DEFAULT_DEST)
    parser.add_argument("--jar", type=Path, default=DEFAULT_JAR)
    args = parser.parse_args()

    layout = parse_layout(args.layout.read_text(encoding="utf-8"))
    header = layout.header
    category, stamp_id = header["category"], header["id"]
    out_dir = args.dest / category / stamp_id
    save_stamp(
        build(layout),
        out_dir,
        stamp_id,
        category,
        args.jar,
        name=header["name"],
        description=header.get("description", ""),
        author=header.get("author", ""),
        source=header.get("source", ""),
    )
    stamp_path = out_dir / "stamp.json"
    stamp = json.loads(stamp_path.read_text(encoding="utf-8"))
    nickname = header.get("nickname")
    if nickname:
        stamp["nickname"] = nickname
    extra = [t.strip() for t in header.get("tags", "").split(",") if t.strip()]
    stamp["tags"] = list(dict.fromkeys([category, *([nickname] if nickname else []), *extra]))
    stamp_path.write_text(json.dumps(stamp, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
