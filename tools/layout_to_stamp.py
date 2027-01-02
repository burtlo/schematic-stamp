#!/usr/bin/env python3
"""
Build a stamp from a hand-drawn layer layout, for designs that only exist as
videos or pictures.

A layout file has `key: value` header lines, a `legend:` block mapping one
character to a block state, then `layer <y>:` blocks of rows. Each row runs
west to east (x) and rows run north to south (z); `.` and missing cells are
air, and unlisted layers are empty. Redstone dust and fence connections are
computed from neighbours, and container/comparator block entities are added empty.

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

A build that has to be made in order lists its steps instead. Each section holds
only the layers that change; the rest carry over from the step before, and the
last step is the finished build. `step:` is something the builder does, `watch:`
something the game then does by itself (a piston extends). See docs/build-steps.md.

  step: Put a piston behind the gap
  note: Stand in the gap and look away from the wall.
  layer 0:
    ..P
  watch: The piston pushes the block in
  layer 0:
    .hE

An armour stand is not a block and can share its space with one, so it has a line of its own, under the step's title:
a name, the x, y and z it stands at, the way it faces and what it wears. It stays from step to step; name it again to
say only what changes, or `gone`. Whole numbers are a cell, whose middle it stands in; decimals are the exact spot.

  stand bust: 2 0 1 facing=south head=iron_helmet
  stand bust: 2.5 0 1.44
  stand bust: gone

Cushions and item frames work the same way. A cushion's y is the top of what it was put on, in decimals; a frame is in
the cell in front of what it hangs on and may share it with a block, such as a pressure plate.

  cushion seat: 1 0.5 1 color=red
  frame plate: 2 1 0 facing=up item=cooked_beef
  frame handle: 1 1 1 facing=south item=dark_oak_stairs turn=7

`turn` is how many times what is in the frame was turned, an eighth of the way round each.

`fish nemo: 1 2 1 facing=east base=orange color=white pattern=kob` is a tropical fish out of a bucket.

A bee or a boat (`boat ferry: 2.5 1 2.5 facing=east wood=spruce rope=5,4,2`) holds the other end of a rope; `rope` is the
fence it is tied to, or `none`.

`cart ore: 2 1 0 facing=east kind=hopper` is a minecart (`kind` is chest, hopper, furnace, tnt or left out) and
`sheep dolly: 1 2 1 facing=south color=white sheared=false` a sheep.

A banner's patterns are written into its block state, first to last:

  a minecraft:white_wall_banner[facing=south,patterns=stripe_left:black+border:white]

A chiseled bookshelf gets a plain book in every slot its state calls occupied (`slot_0_occupied=true`).

Circuit tests in `<layout>.circuit.json` beside the layout go with the stamp (docs/circuit-tests.md).

Header keys: name, category, id, author, source, sourceId (a source in
import/sources.json, or "ours"), description, nickname, tags (comma separated).

Usage:
  node scripts/python.mjs tools/layout_to_stamp.py import/handbuilt/bubble-elevator.txt
"""
from __future__ import annotations

import argparse
import json
import re
import shutil
from dataclasses import dataclass, field
from pathlib import Path

import nbtlib
import numpy as np

from armor_stand import BEE, CARTS, CUSHION, DYES, FACINGS, FISH_PATTERNS, FRAME_FACINGS, FRAMES, SHEEP, SLOTS, Stand, fish_state, fish_variant, stand_entity, stand_props, stand_state, tied_state, tied_to
from extract_library import DEFAULT_DEST
from litematic_to_schem import build_schem, save_stamp
from redstone_wire import AIR, base_name, connect_fences, connect_wires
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
STEP = re.compile(r"^(step|watch)\s*:\s*(.*)$")
MOST_PATTERNS = 6
RAIL_TOP = 0.0625
"""How high a cart sits in the cell of its rail."""
STAND = re.compile(r"^((?:stand|cushion|frame|fish|bee|boat|cart|sheep)\s+\S+)\s*:\s*(.+)$")


@dataclass
class Step:
    title: str
    auto: bool = False
    """The game does this one by itself; there is nothing to place."""
    note: str = ""
    layers: dict[int, list[str]] = field(default_factory=dict)
    stands: list[tuple[str, str]] = field(default_factory=list)
    """Armour stands, cushions and frames put down, changed or gone in this step: kind and name, and what the line says."""


@dataclass
class Layout:
    header: dict[str, str] = field(default_factory=dict)
    legend: dict[str, str] = field(default_factory=lambda: {".": AIR})
    layers: dict[int, list[str]] = field(default_factory=dict)
    """The whole build, or what stands before the first step when there are steps."""
    stands: list[tuple[str, str]] = field(default_factory=list)
    steps: list[Step] = field(default_factory=list)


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
        match = STEP.match(stripped)
        if match:
            if not match.group(2):
                raise ValueError(f"a step needs a title: {raw!r}")
            layout.steps.append(Step(match.group(2), auto=match.group(1) == "watch"))
            section, current = "step", None
            continue
        match = STAND.match(stripped)
        if match:
            (layout.steps[-1] if layout.steps else layout).stands.append((match.group(1), match.group(2)))
            continue
        match = LAYER.match(stripped)
        if match:
            section, current = "layer", []
            (layout.steps[-1] if layout.steps else layout).layers[int(match.group(1))] = current
            continue
        if section == "step":
            key, _, value = stripped.partition(":")
            if key != "note":
                raise ValueError(f"after a step's title come 'note:', 'stand' lines and its layers: {raw!r}")
            layout.steps[-1].note = value.strip()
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


def stand_after(name: str, says: str, before: Stand | None) -> Stand | None:
    """A stand as a line leaves it; None when it is gone."""
    if says == "gone":
        if not before:
            raise ValueError(f"{name} is not there to take away")
        return None
    words = says.split()
    numbers = [word for word in words if "=" not in word]
    settings = dict(word.split("=", 1) for word in words if "=" in word)
    if len(numbers) not in (0, 3) or not (numbers or before):
        raise ValueError(f"{name}: give x, y and z: {says!r}")
    kind = name.split()[0]
    if kind != "stand":
        return _attached_after(name, kind, settings, numbers, before)
    unknown = settings.keys() - {"facing", *SLOTS}
    if unknown:
        raise ValueError(f"{name}: {', '.join(sorted(unknown))} is not one of facing, {', '.join(SLOTS)}")
    facing = settings.pop("facing", None)
    if facing and facing not in FACINGS:
        raise ValueError(f"{name}: facing is one of {', '.join(FACINGS)}")
    worn = stand_props(before.state) if before else {}
    rotation = FACINGS.index(facing) if facing else int(worn.get("rotation", 0))
    state = stand_state(rotation, {**worn, **{slot: item.removeprefix("minecraft:") for slot, item in settings.items() if item != "none"},
                                   **{slot: "" for slot, item in settings.items() if item == "none"}})
    return _put(numbers, before, state)


def _put(numbers: list[str], before: Stand | None, state: str) -> Stand:
    if not numbers:
        return before._replace(state=state)
    x, y, z = (float(n) for n in numbers)
    return Stand(x if "." in numbers[0] else x + 0.5, y, z if "." in numbers[2] else z + 0.5, state)


def _attached_after(name: str, kind: str, settings: dict[str, str], numbers: list[str], before: Stand | None) -> Stand:
    """A cushion, an item frame, a fish, a bee, a boat, a cart or a sheep as a line leaves it."""
    known = {"cushion": {"color": "white"}, "frame": {"facing": "up", "item": "none", "glow": "false", "turn": "0"},
             "fish": {"facing": "south", "base": "orange", "color": "white", "pattern": "kob"},
             "bee": {"facing": "south", "rope": "none"}, "boat": {"facing": "south", "rope": "none", "wood": "oak"},
             "cart": {"facing": "south", "kind": ""}, "sheep": {"facing": "south", "color": "white", "sheared": "false"}}[kind]
    unknown = settings.keys() - known.keys()
    if unknown:
        raise ValueError(f"{name}: {', '.join(sorted(unknown))} is not one of {', '.join(known)}")
    if before:
        was = stand_props(before.state)
        if "rotation" in was:
            was["facing"] = FACINGS[int(was.pop("rotation"))]
        if kind in ("bee", "boat"):
            post = tied_to(before)
            was["rope"] = ",".join(map(str, post)) if post else "none"
        if kind == "cart":
            was["kind"] = next(each for each, block in CARTS.items() if before.state.startswith(f"minecraft:{block}["))
        if kind == "boat":
            was["wood"] = before.state.removeprefix("minecraft:").partition("_boat")[0]
        known = {**known, **was, **({"glow": str("glow" in before.state).lower()} if kind == "frame" else {})}
    props = {**known, **settings}
    if kind == "cushion":
        return _put(numbers, before, f"{CUSHION}[color={props['color']}]")
    if kind in ("cart", "sheep"):
        for key, choices in (("facing", FACINGS), ("kind", tuple(CARTS)), ("color", DYES), ("sheared", ("true", "false"))):
            if props.get(key, choices[0]) not in choices:
                raise ValueError(f"{name}: {key} is one of {', '.join(choices)}")
        facing = f"rotation={FACINGS.index(props['facing'])}"
        if kind == "cart":
            put = _put(numbers, before, f"minecraft:{CARTS[props['kind']]}[{facing}]")
            return put._replace(y=put.y + RAIL_TOP) if numbers and "." not in numbers[1] else put
        return _put(numbers, before, f"{SHEEP}[{facing},color={props['color']},sheared={props['sheared']}]")
    if kind in ("bee", "boat"):
        if props["facing"] not in FACINGS:
            raise ValueError(f"{name}: facing is one of {', '.join(FACINGS)}")
        put = _put(numbers, before, "")
        post = None if props["rope"] == "none" else tuple(int(v) for v in props["rope"].split(","))
        return put._replace(state=tied_state(BEE if kind == "bee" else f"minecraft:{props['wood']}_boat", FACINGS.index(props["facing"]), put[:3], post))
    if kind == "fish":
        for key, choices in (("facing", FACINGS), ("base", DYES), ("color", DYES), ("pattern", FISH_PATTERNS)):
            if props[key] not in choices:
                raise ValueError(f"{name}: {key} is one of {', '.join(choices)}")
        return _put(numbers, before, fish_state(FACINGS.index(props["facing"]), fish_variant(props)))
    if props["facing"] not in FRAME_FACINGS:
        raise ValueError(f"{name}: facing is one of {', '.join(FRAME_FACINGS)}")
    if props["turn"] not in tuple("01234567"):
        raise ValueError(f"{name}: turn is 0 to 7")
    item = props["item"].removeprefix("minecraft:")
    turn = "" if props["turn"] == "0" else f",turn={props['turn']}"
    return _put(numbers, before, f"{FRAMES[props['glow'] == 'true']}[facing={props['facing']}{'' if item == 'none' else f',item={item}'}{turn}]")


def step_stands(layout: Layout) -> list[list[Stand]]:
    """The armour stands as they are after each step; one list for a build without steps."""
    now: dict[str, Stand] = {}

    def change(lines: list[tuple[str, str]]) -> list[Stand]:
        for name, says in lines:
            stand = stand_after(name, says, now.pop(name, None))
            if stand:
                now[name] = stand
        return list(now.values())

    before = change(layout.stands)
    return [change(step.stands) for step in layout.steps] or [before]


def layer_states(layout: Layout, layers: dict[int, list[str]], shape: tuple[int, int, int]) -> np.ndarray:
    states = np.full(shape, AIR, dtype=object)
    for y, rows in layers.items():
        for z, row in enumerate(rows):
            for x, char in enumerate(row):
                if char not in layout.legend:
                    raise ValueError(f"layer {y} row {z}: '{char}' is not in the legend")
                states[y, z, x] = layout.legend[char]
    connect_wires(states)
    connect_fences(states)
    return states


def step_states(layout: Layout) -> list[np.ndarray]:
    """A (y, z, x) array of block state strings for each step, all the same size; one for a build without steps."""
    stages = [dict(layout.layers)] if not layout.steps else []
    standing = dict(layout.layers)
    for step in layout.steps:
        standing = {**standing, **step.layers}
        stages.append(standing)
    drawn = [rows for layers in stages for rows in layers.values()]
    if not any(drawn):
        raise ValueError("layout has no layers")
    shape = (
        max(y for layers in stages for y in layers) + 1,
        max(len(rows) for rows in drawn),
        max(len(row) for rows in drawn for row in rows),
    )
    out = [layer_states(layout, layers, shape) for layers in stages]
    before = layer_states(layout, layout.layers, shape)
    for number, (step, states) in enumerate(zip(layout.steps, out), start=1):
        if np.array_equal(before, states) and not step.stands:
            raise ValueError(f"step {number} ({step.title}) changes nothing")
        before = states
    if layout.steps and layout.steps[0].auto:
        raise ValueError("the first step cannot be a 'watch:'; nothing has been built yet")
    return out


def layout_states(layout: Layout) -> np.ndarray:
    """(y, z, x) array of the finished build's block state strings."""
    return step_states(layout)[-1]


def build(layout: Layout) -> nbtlib.File:
    return schem_of(layout_states(layout), layout.header, step_stands(layout)[-1])


def without_patterns(state: str) -> tuple[str, list[tuple[str, str]]]:
    """A banner's real block state, and its patterns, which the game keeps in a block entity."""
    match = re.search(r",?patterns=([^,\]]+)", state)
    if not match:
        return state, []
    patterns = [tuple(part.split(":")) for part in match[1].split("+")]
    if len(patterns) > MOST_PATTERNS:
        raise ValueError(f"a loom adds at most {MOST_PATTERNS} patterns to a banner, not {len(patterns)}")
    return state.replace(match[0], ""), patterns


def books_in(state: str, x: int, y: int, z: int) -> nbtlib.Compound:
    """Plain books for the slots a chiseled bookshelf shows as taken, the top left one touched last."""
    return nbtlib.Compound({
        "Id": nbtlib.String("minecraft:chiseled_bookshelf"), "Pos": nbtlib.IntArray([x, y, z]), "last_interacted_slot": nbtlib.Int(0),
        "Items": nbtlib.List[nbtlib.Compound]([
            nbtlib.Compound({"Slot": nbtlib.Byte(int(slot)), "id": nbtlib.String("minecraft:book"), "count": nbtlib.Int(1)})
            for slot in re.findall(r"slot_(\d)_occupied=true", state)
        ]),
    })


def schem_of(states: np.ndarray, header: dict[str, str], stands: list[Stand] = []) -> nbtlib.File:
    return build_states(states, header.get("name", ""), header.get("author", ""), stands)


def build_states(states: np.ndarray, name: str, author: str = "", stands: list[Stand] = []) -> nbtlib.File:
    """A schematic of a (y, z, x) array of block state strings."""
    names = [AIR]
    lookup = {AIR: 0}
    vol = np.zeros(states.shape, dtype=np.int64)
    entities = nbtlib.List[nbtlib.Compound]()
    for (y, z, x), state in np.ndenumerate(states):
        state, patterns = without_patterns(state)
        if state not in lookup:
            lookup[state] = len(names)
            names.append(state)
        vol[y, z, x] = lookup[state]
        if patterns:
            rows = [nbtlib.Compound({"pattern": nbtlib.String(f"minecraft:{pattern}"), "color": nbtlib.String(dye)}) for pattern, dye in patterns]
            entities.append(nbtlib.Compound({
                "Id": nbtlib.String("minecraft:banner"), "Pos": nbtlib.IntArray([x, y, z]), "patterns": nbtlib.List[nbtlib.Compound](rows),
            }))
        if base_name(state) == "minecraft:chiseled_bookshelf":
            entities.append(books_in(state, x, y, z))
        if base_name(state) == "minecraft:lectern" and "has_book=true" in state:
            book = nbtlib.Compound({"id": nbtlib.String("minecraft:writable_book"), "count": nbtlib.Int(1)})
            entities.append(nbtlib.Compound({"Id": nbtlib.String("minecraft:lectern"), "Pos": nbtlib.IntArray([x, y, z]), "Book": book, "Page": nbtlib.Int(0)}))
        elif base_name(state) in BLOCK_ENTITY_BLOCKS:
            entities.append(
                nbtlib.Compound({"Id": nbtlib.String(base_name(state)), "Pos": nbtlib.IntArray([x, y, z])})
            )
    root = build_schem(
        vol,
        names,
        entities,
        data_version=STATE_DATA_VERSION,
        name=name,
        author=author,
        created_by="layout_to_stamp.py",
    )
    if stands:
        root["Entities"] = nbtlib.List[nbtlib.Compound]([stand_entity(stand) for stand in stands])
    return root


# The tag of builds that do not come right from placing the blocks alone; the viewer shows it first.
REQUIRES_SETUP = "requires setup"


def save_steps(layout: Layout, out_dir: Path) -> list[dict]:
    """Write a schematic for every step but the last, which is schematic.schem, and return stamp.json's "steps"."""
    shutil.rmtree(out_dir / "steps", ignore_errors=True)
    if not layout.steps:
        return []
    (out_dir / "steps").mkdir()
    rows = []
    stages = step_states(layout)
    for number, (step, states, stands) in enumerate(zip(layout.steps, stages, step_stands(layout)), start=1):
        file = "schematic.schem" if number == len(stages) else f"steps/{number:02}.schem"
        if number < len(stages):
            schem_of(states, layout.header, stands).save(out_dir / file, gzipped=True)
        row: dict = {"title": step.title, "schem": file}
        if step.note:
            row["note"] = step.note
        if step.auto:
            row["auto"] = True
        rows.append(row)
    return rows


def make_stamp(path: Path, dest: Path = DEFAULT_DEST, jar: Path = DEFAULT_JAR) -> None:
    """Write the stamp a layout file describes, with its circuit tests and steps, into its category in `dest`."""
    layout = parse_layout(path.read_text(encoding="utf-8"))
    header = layout.header
    category, stamp_id = header["category"], header["id"]
    out_dir = dest / category / stamp_id
    save_stamp(
        build(layout),
        out_dir,
        stamp_id,
        category,
        jar,
        name=header["name"],
        description=header.get("description", ""),
        author=header.get("author", ""),
        source=header.get("source", ""),
    )
    tests = path.with_suffix(".circuit.json")
    if tests.is_file():
        shutil.copyfile(tests, out_dir / "schematic.circuit.json")
    stamp_path = out_dir / "stamp.json"
    stamp = json.loads(stamp_path.read_text(encoding="utf-8"))
    steps = save_steps(layout, out_dir)
    if steps:
        stamp["steps"] = steps
    if header.get("sourceId"):
        stamp["sourceId"] = header["sourceId"]
    nickname = header.get("nickname")
    if nickname:
        stamp["nickname"] = nickname
    extra = [t.strip() for t in header.get("tags", "").split(",") if t.strip()]
    stamp["tags"] = list(dict.fromkeys([category, *extra, *([REQUIRES_SETUP] if steps else [])]))
    stamp_path.write_text(json.dumps(stamp, indent=2) + "\n", encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser(description="Build a library stamp from a layer layout file.")
    parser.add_argument("layout", type=Path)
    parser.add_argument("--dest", type=Path, default=DEFAULT_DEST)
    parser.add_argument("--jar", type=Path, default=DEFAULT_JAR)
    args = parser.parse_args()

    make_stamp(args.layout, args.dest, args.jar)


if __name__ == "__main__":
    main()
