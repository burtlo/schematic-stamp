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
import copy
import json
import math
import re
import shutil
from collections.abc import Callable
from pathlib import Path

import nbtlib
import numpy as np

from extract_library import DEFAULT_DEST
from litematic_to_schem import build_schem, save_stamp
from schem_io import (
    DEFAULT_JAR,
    EMPTY_BLOCKS,
    PISTON_PARTS,
    ROLE_CATALOGS,
    decode_blockdata,
    generated,
    materials_for_schem,
    parse_state,
)
from mc_block_models import MinecraftAssets
from solid_blocks import EXTRA_SOLIDS, is_swap_target
from shapes import NAME_PARTS
from swap_blocks import SwapBlocks, stays_working, swap_blocks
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


def beside_pistons(vol: np.ndarray, names: dict[int, str]) -> np.ndarray:
    """Which cells of a (y, z, x) volume touch a piston."""
    piston = np.isin(vol, [i for i, name in names.items() if parse_state(name)[0] in PISTON_PARTS])
    beside = np.zeros_like(piston)
    for axis in range(3):
        ahead, behind = [slice(None)] * 3, [slice(None)] * 3
        ahead[axis], behind[axis] = slice(1, None), slice(None, -1)
        beside[tuple(ahead)] |= piston[tuple(behind)]
        beside[tuple(behind)] |= piston[tuple(ahead)]
    return beside


def swap_cells(src: nbtlib.File, swaps: list[tuple[str, list[int]]], blocks: SwapBlocks) -> bool:
    """Put each new state in the listed cells (index x + z*width + y*width*length), leaving all else as it is.

    A block swapped for one of its own kind keeps what it holds; any other loses it. Returns whether a circuit is
    sure to work as before.
    """
    width, height, length = int(src["Width"]), int(src["Height"]), int(src["Length"])
    cells = np.asarray(decode_blockdata(bytes(src["BlockData"]), width, height, length), dtype=np.int64)
    names = {int(v): str(k) for k, v in src["Palette"].items()}
    index = {name: i for i, name in names.items()}
    if not any(where for _, where in swaps):
        raise ValueError("Nothing to swap.")
    before = cells.copy()
    piston = beside_pistons(before.reshape(height, length, width), names).reshape(-1)
    works = True
    changed: dict[int, tuple[str, str]] = {}
    for state, where in swaps:
        if any(not 0 <= cell < len(cells) for cell in where):
            raise ValueError("Those blocks are not in this build.")
        for kind, beside in {(int(before[cell]), bool(piston[cell])) for cell in where}:
            blocks.check(state, names[kind])
            works = works and stays_working(blocks, names[kind], state, beside)
        changed.update((cell, (names[int(before[cell])], state)) for cell in where)
        if state not in index:
            index[state] = max(names) + 1
            names[index[state]] = state
        cells[where] = index[state]
    write_cells(src, cells, names)

    if "BlockEntities" in src:
        stay = nbtlib.List[nbtlib.Compound]()
        for entity in src["BlockEntities"]:
            x, y, z = entity_cell(entity)
            old, new = changed.get(x + z * width + y * width * length, ("", ""))
            if old and not blocks.same_family(parse_state(old)[0], parse_state(new)[0]):
                continue
            if str(entity.get("Id")) in OWN_ENTITY and new:
                # These few keep their contents under the block's own name; the rest of a family share one.
                entity["Id"] = nbtlib.String(entity_id(parse_state(new)[0], str(entity["Id"])))
            stay.append(entity)
        src["BlockEntities"] = stay
    return works


OWN_ENTITY = frozenset(f"minecraft:{name}" for name in ("chest", "trapped_chest", "furnace", "blast_furnace", "smoker", "dropper", "dispenser"))


def entity_id(base: str, old: str) -> str:
    """The block entity a block of one of the OWN_ENTITY families has; copper chests share the plain chest's."""
    if base in OWN_ENTITY:
        return base
    return "minecraft:chest" if base.endswith("_chest") else old


def write_cells(src: nbtlib.File, cells: np.ndarray, names: dict[int, str]) -> None:
    """Store the cells as the schematic's blocks, with a palette of only the states they use."""
    used, local = np.unique(cells, return_inverse=True)
    src["PaletteMax"] = nbtlib.Int(len(used))
    src["Palette"] = nbtlib.Compound({names[int(old)]: nbtlib.Int(new) for new, old in enumerate(used)})
    src["BlockData"] = nbtlib.ByteArray(np.frombuffer(encode_varints(local.reshape(-1).astype(np.int64)), dtype=np.int8).copy())


FRAME_TURNS = {2: 5, 5: 3, 3: 4, 4: 2}
"""Facing of an item frame after a quarter turn: north, east, south, west."""


class Furniture:
    """A piece out of another stamp to put in a build: some of its blocks, and all that stands among them, in quarter
    turns clockwise from above. `offset` is added to a place in the turned stamp. `blocks` has each state as turned
    (the viewer works those out, web/src/schem/turnState.ts) with the stamp's cells it is in."""

    def __init__(self, source: Path, turn: int, offset: tuple[int, int, int], blocks: list[tuple[str, list[int]]]):
        self.source, self.turn, self.offset, self.blocks = source, turn % 4, offset, blocks

    def place(self, x: float, z: float, width: float, length: float) -> tuple[float, float]:
        """Where a point is once turned; for a cell, give its middle."""
        for _ in range(self.turn):
            x, z = length - z, x
            width, length = length, width
        return x + self.offset[0], z + self.offset[2]


def put_in(src: nbtlib.File, pieces: list[Furniture]) -> None:
    """Lay furniture into a schematic, with what its blocks hold."""
    size = width, height, length = int(src["Width"]), int(src["Height"]), int(src["Length"])
    cells = np.asarray(decode_blockdata(bytes(src["BlockData"]), width, height, length), dtype=np.int64).copy()
    names = {int(v): str(k) for k, v in src["Palette"].items()}
    index = {name: i for i, name in names.items()}
    holding = {entity_cell(entity): entity for entity in src.get("BlockEntities", [])}
    entities = list(src.get("Entities", []))
    for piece in pieces:
        root = nbtlib.load(piece.source / "schematic.schem")
        wide, tall, long = int(root["Width"]), int(root["Height"]), int(root["Length"])
        own = np.asarray(decode_blockdata(bytes(root["BlockData"]), wide, tall, long), dtype=np.int64)
        own_names = {int(v): str(k) for k, v in root["Palette"].items()}
        own_holding = {entity_cell(entity): entity for entity in root.get("BlockEntities", [])}

        def place(x: int, y: int, z: int) -> Pos:
            nx, nz = piece.place(x + 0.5, z + 0.5, wide, long)
            return math.floor(nx), y + piece.offset[1], math.floor(nz)

        for state, where in piece.blocks:
            # What banners show and frames hold is kept beside the blocks, and only drawn as if it were one.
            state = re.sub(r",?patterns=[^,\]]*", "", state).replace("[]", "")
            if parse_state(state)[0] in FRAME_BLOCKS:
                continue
            base, props = parse_state(state)
            for cell in where:
                if not 0 <= cell < len(own):
                    raise ValueError("Those blocks are not in that furniture.")
                old_base, old_props = parse_state(own_names[int(own[cell])])
                if base != old_base or set(props) != set(old_props):
                    raise ValueError(f"{piece.source.name} has no {base} there.")
                at = cell % wide, cell // (wide * long), cell // wide % long
                to = place(*at)
                if not all(0 <= v < n for v, n in zip(to, size)):
                    raise ValueError("The furniture does not fit in this build.")
                if state not in index:
                    index[state] = max(names) + 1
                    names[index[state]] = state
                cells[to[0] + to[2] * width + to[1] * width * length] = index[state]
                holding.pop(to, None)
                if at in own_holding:
                    entry = nbtlib.Compound(own_holding[at])
                    entry["Pos"] = nbtlib.IntArray(to)
                    holding[to] = entry
        entities += [turned_entity(copy.deepcopy(entity), piece, wide, long, place) for entity in root.get("Entities", [])]
    write_cells(src, cells, names)
    src["BlockEntities"] = nbtlib.List[nbtlib.Compound](list(holding.values()))
    if entities:
        src["Entities"] = nbtlib.List[nbtlib.Compound](entities)


def turned_entity(entity: nbtlib.Compound, piece: Furniture, wide: int, long: int, place: Callable[[int, int, int], Pos]) -> nbtlib.Compound:
    x, y, z = (float(v) for v in entity["Pos"])
    cell = entity_cell(entity)
    nx, nz = piece.place(x, z, wide, long)
    entity["Pos"] = nbtlib.List[nbtlib.Double]([nx, y + piece.offset[1], nz])
    for data in (entity, entity.get("Data", {})):
        # Two of the same piece are not the same entity.
        data.pop("UUID", None)
        if "Rotation" in data:
            yaw, pitch = (float(v) for v in data["Rotation"])
            data["Rotation"] = nbtlib.List[nbtlib.Float]([(yaw + 90 * piece.turn) % 360, pitch])
        for key in ("block_pos", "leash"):
            if isinstance(data.get(key), nbtlib.IntArray):
                at = tuple(int(v) for v in data[key])
                data[key] = nbtlib.IntArray(place(*at))
        if "Facing" in data:
            facing = int(data["Facing"])
            for _ in range(piece.turn):
                facing = FRAME_TURNS.get(facing, facing)
            data["Facing"] = nbtlib.Byte(facing)
            if facing < 2:
                # An item lying flat turns with its frame; seen from below, the other way.
                way = 2 if facing == 1 else -2
                data["ItemRotation"] = nbtlib.Byte((int(data.get("ItemRotation", 0)) + way * piece.turn) % 8)
    # A frame's own point is on the edge of its cell, which may round to the next one once turned.
    if "Facing" in (entity.get("Data") or entity):
        inside = [min(max(v, c + 0.001), c + 0.999) for v, c in zip(entity["Pos"], place(*cell))]
        entity["Pos"] = nbtlib.List[nbtlib.Double](inside)
    return entity


Pos = tuple[int, int, int]
FRAME_BLOCKS = frozenset(("minecraft:item_frame", "minecraft:glow_item_frame"))
AXES = ("x", "y", "z")


class Layers:
    """The layers to keep along one axis, numbered as in the viewer: 0 is the lowest, west or north one."""

    def __init__(self, axis: str, shown: list[int]):
        if axis not in AXES:
            raise ValueError(f"Unknown layer direction: {axis}")
        self.axis = AXES.index(axis)
        self.shown = frozenset(shown)

    def keeps(self, pos: Pos) -> bool:
        return pos[self.axis] in self.shown

    def label(self) -> str:
        """For example "Y 0–3, 7"."""
        runs: list[list[int]] = []
        for layer in sorted(self.shown):
            if runs and layer == runs[-1][1] + 1:
                runs[-1][1] = layer
            else:
                runs.append([layer, layer])
        return f"{AXES[self.axis].upper()} " + ", ".join(str(a) if a == b else f"{a}–{b}" for a, b in runs)


def entity_cell(entity: nbtlib.Compound) -> Pos:
    x, y, z = (math.floor(float(v)) for v in entity["Pos"])
    return x, y, z


def keep_layers(src: nbtlib.File, layers: Layers, marked: list[Pos]) -> tuple[Callable[[Pos], Pos | None], bool]:
    """Cut a schematic down to some of its layers. Hidden layers between shown ones become air, so the build keeps
    its shape; the empty space around what is left is cropped, but never a marked cell (a port or a note).

    Returns where a marked cell is in the new schematic (None when it is gone), and whether any block was lost.
    """
    width, height, length = size = int(src["Width"]), int(src["Height"]), int(src["Length"])
    count = size[layers.axis]
    if not layers.shown or not all(0 <= layer < count for layer in layers.shown):
        raise ValueError("Those layers are not in this build.")
    if len(layers.shown) == count:
        raise ValueError("Hide some layers first: every layer is shown.")
    names = {int(v): str(k) for k, v in src["Palette"].items()}
    vol = np.asarray(decode_blockdata(bytes(src["BlockData"]), width, height, length), dtype=np.int64).reshape(height, length, width)
    hidden = np.ones_like(vol, dtype=bool)
    across: list = [slice(None)] * 3
    across[{0: 2, 1: 0, 2: 1}[layers.axis]] = sorted(layers.shown)
    hidden[tuple(across)] = False

    def cell_in(entity: nbtlib.Compound) -> Pos:
        """The cell an entity counts as in; one hanging just outside the box belongs to the edge."""
        x, y, z = (min(max(c, 0), n - 1) for c, n in zip(entity_cell(entity), size))
        return x, y, z

    def kept(entity: nbtlib.Compound) -> bool:
        return layers.keeps(cell_in(entity))

    block_entities, entities = list(src.get("BlockEntities", [])), list(src.get("Entities", []))
    filled = np.isin(vol, [i for i, name in names.items() if parse_state(name)[0] not in EMPTY_BLOCKS])
    lost = bool((filled & hidden).any()) or not all(map(kept, block_entities + entities))
    inside = [cell_in(entity) for entity in filter(kept, entities)]

    def stands(pos: Pos) -> bool:
        """Whether a marked cell still means something: an empty one (where a plant will grow) needs the block below."""
        x, y, z = pos
        if not layers.keeps(pos) or not all(0 <= c < n for c, n in zip(pos, size)):
            return False
        return bool(filled[y, z, x]) or pos in inside or y == 0 or layers.keeps((x, y - 1, z))

    marked = [pos for pos in marked if stands(pos)]
    filled &= ~hidden
    if not filled.any() and not inside:
        raise ValueError("The layers shown have no blocks in them.")
    air = next((i for i, name in names.items() if name == "minecraft:air"), max(names) + 1)
    names[air] = "minecraft:air"
    vol[hidden] = air

    ys, zs, xs = np.nonzero(filled)
    spots = np.concatenate([np.stack([xs, ys, zs], axis=1), np.array(inside + marked, dtype=np.int64).reshape(-1, 3)])
    low, high = [int(v) for v in spots.min(axis=0)], [int(v) for v in spots.max(axis=0)]
    box = [slice(a, b + 1) for a, b in zip(low, high)]

    def moved(pos: Pos) -> Pos | None:
        if not layers.keeps(pos) or not all(a <= v <= b for v, a, b in zip(pos, low, high)):
            return None
        return pos[0] - low[0], pos[1] - low[1], pos[2] - low[2]

    write_cells(src, vol[box[1], box[2], box[0]].reshape(-1), names)
    for key, a, b in zip(("Width", "Height", "Length"), low, high):
        src[key] = nbtlib.Short(b - a + 1)
    if "BiomeData" in src:
        biomes = np.asarray(decode_blockdata(bytes(src["BiomeData"]), width, 1, length), dtype=np.int64).reshape(length, width)
        packed = encode_varints(biomes[box[2], box[0]].reshape(-1))
        src["BiomeData"] = nbtlib.ByteArray(np.frombuffer(packed, dtype=np.int8).copy())
    # A paste point away from the corner stays where it was in the build; one at the corner stays at the corner.
    if any(int(v) for v in src.get("Offset", [])):
        src["Offset"] = nbtlib.IntArray([int(v) + a for v, a in zip(src["Offset"], low)])
    meta, keys = src.get("Metadata", {}), ("WEOffsetX", "WEOffsetY", "WEOffsetZ")
    if any(int(meta.get(key, 0)) for key in keys):
        for key, a in zip(keys, low):
            meta[key] = nbtlib.Int(int(meta.get(key, 0)) + a)

    if "BlockEntities" in src:
        stay = [(entry, moved(entity_cell(entry))) for entry in block_entities]
        for entry, pos in stay:
            if pos:
                entry["Pos"] = nbtlib.IntArray(pos)
        src["BlockEntities"] = nbtlib.List[nbtlib.Compound]([entry for entry, pos in stay if pos])
    if "Entities" in src:
        entities = [entity for entity in entities if kept(entity)]
        for entity in entities:
            for data in (entity, entity.get("Data", {})):
                # Frames also name their cell. One far from Pos is a leftover world position, not a place in the build.
                at = [int(v) for v in data.get("block_pos", [])]
                if at and all(abs(v - c) <= 1 for v, c in zip(at, entity_cell(entity))):
                    data["block_pos"] = nbtlib.IntArray([v - a for v, a in zip(at, low)])
            entity["Pos"] = nbtlib.List[nbtlib.Double]([float(v) - a for v, a in zip(entity["Pos"], low)])
        src["Entities"] = nbtlib.List[nbtlib.Compound](entities)
    alive = frozenset(marked)
    return lambda pos: moved(pos) if pos in alive else None, lost


def spot(item: dict) -> Pos:
    return int(item["x"]), int(item["y"]), int(item["z"])


def move_spots(items: list[dict], moved: Callable[[Pos], Pos | None]) -> list[dict]:
    """Ports or notes at their new positions, without those whose block is gone."""
    placed = [(item, moved(spot(item))) for item in items]
    return [{**item, "x": pos[0], "y": pos[1], "z": pos[2]} for item, pos in placed if pos]


def cut_circuit(circuit: dict, moved: Callable[[Pos], Pos | None], lost: bool) -> dict | None:
    """A circuit's ports in the cut-down build. Once blocks are gone it no longer behaves as described, so its tests
    and signals go too; None when no port is left."""
    ports = move_spots(circuit.get("ports") or [], moved)
    if not lost:
        return {**circuit, "ports": ports}
    if not ports:
        return None
    # "drives" names the part beside a switch that a wire should power, and that part may be gone.
    out = {**circuit, "ports": [{**port, "drives": None} if "drives" in port else port for port in ports], "tests": [], "signals": []}
    out.pop("debug", None)
    return out


def untested(circuit: dict) -> dict:
    """A circuit whose blocks changed in a way that may stop it working: its ports stay, what was said of it goes."""
    out = {**circuit, "tests": [], "signals": []}
    out.pop("debug", None)
    return out


def known_blocks(jar: Path) -> SwapBlocks:
    if not jar.is_file():
        raise ValueError("Swapping blocks needs the Minecraft client jar: run npm run stamp -- doctor.")
    assets = MinecraftAssets(jar)
    try:
        return swap_blocks(assets)
    finally:
        assets.close()


def cut_description(text: str, layers: Layers, name: str) -> str:
    """Says which part this is. The list of ports and signals at a circuit's end described the whole build."""
    return f"Layers {layers.label()} of {name}. {text.split(' Ports:', 1)[0]}".strip()


def changed_description(text: str, name: str) -> str:
    """Says a circuit is not the one that was tested: no claim of a bench test stays, and it starts with what it was."""
    text = re.sub(r"\s*\b(?:Proved|Checked)(?: in game)? on the redstone bench\b[^.]*\.", "", text)
    text = re.sub(r"^Changed from .+? and not tested since\.\s*", "", text.strip())
    return f"Changed from {name} and not tested since. {text}".strip()


# Names a stamp is found by, and what its name is made of; the copy must not answer to the original's.
VOICE_KEYS = ("nickname", "variant", "family_size", *NAME_PARTS)


def save_swapped(source: Path, swaps: list[tuple[str, list[int]]], name: str, jar: Path, layers: Layers | None = None,
                 furniture: list[Furniture] | None = None) -> Path:
    """Save a stamp beside its source with some blocks swapped, some layers left out, furniture put in, or all of these;
    returns the new folder. Cells and layers are numbered as in the source.

    Item frames, contents, notes, setup and the credit all carry over for the blocks that remain. Circuit tests do too,
    unless layers with blocks in them were left out or a swap could change how the circuit works.
    """
    works = True
    info = json.loads((source / "stamp.json").read_text(encoding="utf-8"))
    # The steps' schematics show the original's blocks and layers, not the copy's.
    info.pop("steps", None)
    old_name = str(info.get("name") or info["id"])
    circuit_file = source / "schematic.circuit.json"
    circuit = json.loads(circuit_file.read_text(encoding="utf-8")) if circuit_file.is_file() else None
    root = nbtlib.load(source / "schematic.schem")
    if layers:
        width, length = int(root["Width"]), int(root["Length"])
        swaps = [(state, [cell for cell in cells
                          if layers.keeps((cell % width, cell // (width * length), cell // width % length))]) for state, cells in swaps]
        swaps = [(state, cells) for state, cells in swaps if cells]
    if swaps or not (layers or furniture):
        works = swap_cells(root, swaps, known_blocks(jar))
        if not works:
            if isinstance(info.get("circuit"), dict):
                info["circuit"] = untested(info["circuit"])
            if circuit is not None:
                circuit = untested(circuit)
            info.pop("facts", None)
            if circuit is not None or isinstance(info.get("circuit"), dict):
                for data in (info, circuit):
                    if data is not None:
                        data["description"] = changed_description(str(data.get("description") or ""), old_name)
    if furniture:
        put_in(root, furniture)
    if layers:
        circuits = [c for c in (info.get("circuit"), circuit) if isinstance(c, dict)]
        notes = [*(info.get("blockNotes") or []), *(port for c in circuits for port in c.get("ports") or [])]
        moved, lost = keep_layers(root, layers, [spot(note) for note in notes])
        if info.get("blockNotes"):
            info["blockNotes"] = move_spots(info["blockNotes"], moved)
        if isinstance(info.get("circuit"), dict):
            info["circuit"] = cut_circuit(info["circuit"], moved, lost)
            if info["circuit"] is None:
                del info["circuit"]
        if circuit is not None:
            circuit = cut_circuit(circuit, moved, lost)
        if lost:
            info.pop("facts", None)
            for data in (info, circuit):
                if data:
                    data["description"] = cut_description(str(data.get("description") or ""), layers, old_name)
    if "Name" in root.get("Metadata", {}):
        root["Metadata"]["Name"] = nbtlib.String(name)
    first = str(info.get("madeFrom") or info["id"])
    blocks = list(dict.fromkeys(parse_state(state)[0].removeprefix("minecraft:").replace("_", "-") for state, _ in swaps))
    base = f"{first}--{'-'.join([*blocks[:2], *(['furnished'] if furniture else []), *(['layers'] if layers else [])])}"
    number, stamp_id = 1, base
    while (source.parent / stamp_id).exists():
        number += 1
        stamp_id = f"{base}-{number}"
    out_dir = source.parent / stamp_id
    out_dir.mkdir()
    try:
        root.save(out_dir / "schematic.schem", gzipped=True)
        if circuit is not None:
            circuit["name"] = name
            (out_dir / circuit_file.name).write_text(json.dumps(circuit, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        stamp = {**{k: v for k, v in info.items() if k not in VOICE_KEYS}, "id": stamp_id, "name": name, "madeFrom": first}
        (out_dir / "stamp.json").write_text(json.dumps(stamp, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        category = str(info.get("category") or source.parent.name)
        rows = materials_for_schem(out_dir / "schematic.schem", jar, roles=category in ROLE_CATALOGS,
                                   also_solid=frozenset(parse_state(state)[0] for state, _ in swaps if is_swap_target(state))
                                   | (swapped_before(source) if info.get("madeFrom") else frozenset()))
        generated(out_dir, "materials.json", create=True).write_text(
            json.dumps({"items": rows}, indent=2) + "\n", encoding="utf-8")
    except BaseException:
        shutil.rmtree(out_dir, ignore_errors=True)
        raise
    return out_dir


def swapped_before(source: Path) -> frozenset[str]:
    """Blocks a saved copy may hold as building blocks. Gray concrete is one only if the copy's own list counts it:
    a copy of some layers can still have the original's gray showcase floor, which nobody has to gather."""
    gray = "minecraft:gray_concrete"
    listed = generated(source, "materials.json")
    if listed.is_file():
        data = json.loads(listed.read_text(encoding="utf-8"))
        if all(row.get("id") != gray for row in (data.get("items", []) if isinstance(data, dict) else data)):
            return EXTRA_SOLIDS
    return EXTRA_SOLIDS | {gray}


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
