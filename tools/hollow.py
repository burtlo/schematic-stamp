#!/usr/bin/env python3
"""
Empty the blocks of a build that nobody can see from inside or outside.

A block is hidden when all six blocks around it are full and opaque. Only roomy pockets are emptied
(MIN_POCKET blocks, nowhere thinner than two), nothing is touched near blocks that do something, and
torches are added where monsters could spawn in a space with no way in. The bottom layer always stays, since the ground may be uneven.

  python tools/hollow.py IN.schem OUT.schem [--open-ceiling]

--open-ceiling also takes out the ceiling between an emptied roof and the room under it.
"""
from __future__ import annotations

import argparse
import gzip
import io
import re
from pathlib import Path

import nbtlib
import numpy as np

from mc_block_models import MinecraftAssets
from schem_io import DEFAULT_JAR, EMPTY_BLOCKS, decode_blockdata, parse_state

MIN_POCKET = 16
KEEP_AWAY = 2
TORCH_LIGHT = 14
LEAF_REACH = 6
STEPS = ((1, 0, 0), (-1, 0, 0), (0, 1, 0), (0, -1, 0), (0, 0, 1), (0, 0, -1))
FALLING = re.compile(r"(red_|suspicious_)?sand|(suspicious_)?gravel|.*anvil|.*_concrete_powder|dragon_egg|pointed_dripstone|scaffolding")
ACTIVE = re.compile(
    r"redstone.*|repeater|comparator|lever|observer|target|daylight_detector|tripwire.*|.*sculk.*|lightning_rod|"
    r".*piston.*|.*_button|.*_pressure_plate|dispenser|dropper|hopper|crafter|note_block|jukebox|.*rail|tnt|slime_block|honey_block|"
    r".*sulfur.*|magma_block|lava|.*campfire|bubble_column|spawner|trial_spawner|vault|beacon|conduit|bell|"
    r".*copper_bulb|bee_nest|beehive|soul_sand|farmland|.*portal.*|command_block|.*_command_block"
)
VALUED = re.compile(r".*chest|barrel|.*shulker_box|.*furnace|smoker|.*bookshelf|.*froglight|shroomlight|glowstone|sea_lantern|.*lamp")
WAY_IN = re.compile(r".*_door|.*_fence_gate|.*trapdoor|ladder|vine|.*carpet|.*torch|.*_sign")
DECORATIVE_LAMP = re.compile(r"redstone_(lamp|ore|block)|deepslate_redstone_ore")


def shifted(mask: np.ndarray, step: tuple[int, int, int], fill: bool = False) -> np.ndarray:
    """mask moved so each cell holds the value of its neighbour in the direction of step."""
    out = np.full_like(mask, fill)
    take = tuple(slice(max(d, 0), n + min(d, 0)) for d, n in zip(step, mask.shape))
    put = tuple(slice(max(-d, 0), n + min(-d, 0)) for d, n in zip(step, mask.shape))
    out[put] = mask[take]
    return out


def near(mask: np.ndarray, reach: int) -> np.ndarray:
    """Cells within reach of the mask, corners included."""
    for axis in range(3):
        for _ in range(reach):
            step = tuple(int(i == axis) for i in range(3))
            mask = mask | shifted(mask, step) | shifted(mask, tuple(-d for d in step))
    return mask


def roomy(mask: np.ndarray) -> np.ndarray:
    """The part of the mask covered by 2x2x2 cubes that fit in it."""
    corner = mask
    for step in ((1, 0, 0), (0, 1, 0), (0, 0, 1)):
        corner = corner & shifted(corner, step)
    for step in ((-1, 0, 0), (0, -1, 0), (0, 0, -1)):
        corner = corner | shifted(corner, step)
    return corner


def pockets(mask: np.ndarray) -> list[np.ndarray]:
    left, out = {tuple(c) for c in np.argwhere(mask).tolist()}, []
    while left:
        group = [left.pop()]
        for y, z, x in group:
            for dy, dz, dx in STEPS:
                cell = (y + dy, z + dz, x + dx)
                if cell in left:
                    left.remove(cell)
                    group.append(cell)
        found = np.zeros_like(mask)
        found[tuple(np.array(group).T)] = True
        out.append(found)
    return out


def torch_light(source: tuple[int, int, int], opaque: np.ndarray) -> np.ndarray:
    """Cells a torch at source lights at all, which is enough to stop monsters."""
    box = tuple(slice(max(c - TORCH_LIGHT, 0), c + TORCH_LIGHT) for c in source)
    clear = ~opaque[box]
    lit = np.zeros_like(clear)
    lit[tuple(c - part.start for c, part in zip(source, box))] = True
    for _ in range(TORCH_LIGHT - 1):
        lit |= np.logical_or.reduce([shifted(lit, step) for step in STEPS]) & clear
    out = np.zeros_like(opaque)
    out[box] = lit
    return out


class Build:
    """The blocks of one schematic as [y, z, x] arrays, keeping everything else in the file as it is."""

    def __init__(self, path: Path, assets: MinecraftAssets) -> None:
        self.root = nbtlib.File.parse(io.BytesIO(gzip.open(path, "rb").read()))
        w, h, l = (int(self.root[k]) & 0xFFFF for k in ("Width", "Height", "Length"))
        self.cells = np.array(decode_blockdata(bytes(self.root["BlockData"]), w, h, l), dtype=np.int32).reshape(h, l, w)
        self.states = {int(v): str(k) for k, v in self.root["Palette"].items()}
        self.air = self.index("minecraft:air")
        self.empty = self.where(lambda s: parse_state(s)[0] in EMPTY_BLOCKS)
        self.opaque = self.where(lambda s: parse_state(s)[0] not in EMPTY_BLOCKS and assets.is_opaque(s))
        self.stored = np.zeros_like(self.empty)
        for entity in self.root.get("BlockEntities", []):
            x, y, z = (int(v) for v in entity["Pos"])
            self.stored[y, z, x] = True

    def index(self, state: str) -> int:
        for i, name in self.states.items():
            if name == state:
                return i
        i = max(self.states, default=-1) + 1
        self.states[i] = state
        return i

    def where(self, test) -> np.ndarray:
        return np.isin(self.cells, [i for i, s in self.states.items() if test(s)])

    def named(self, pattern: re.Pattern[str]) -> np.ndarray:
        return self.where(lambda s: bool(pattern.fullmatch(parse_state(s)[0].removeprefix("minecraft:"))))

    def save(self, path: Path) -> None:
        out = bytearray()
        for v in self.cells.ravel().tolist():
            while v > 127:
                out.append(v & 127 | 128)
                v >>= 7
            out.append(v)
        self.root["BlockData"] = nbtlib.ByteArray(np.frombuffer(bytes(out), np.int8))
        self.root["Palette"] = nbtlib.Compound({s: nbtlib.Int(i) for i, s in self.states.items()})
        self.root["PaletteMax"] = nbtlib.Int(max(self.states) + 1)
        self.root.save(path, gzipped=True)


def removable(build: Build) -> np.ndarray:
    """Hidden blocks that may go, before asking whether their pocket is worth emptying."""
    hidden = np.logical_and.reduce([shifted(build.opaque, step) for step in STEPS]) & ~build.empty
    working = build.named(ACTIVE)
    lamps = build.named(DECORATIVE_LAMP)
    if (working & ~lamps).any():
        lamps[:] = False
    keep = near(working & ~lamps, KEEP_AWAY) | build.stored | build.named(VALUED) | lamps
    leaves = build.where(lambda s: "leaves" in s and parse_state(s)[1].get("persistent") != "true")
    if leaves.any():
        keep |= near(leaves, LEAF_REACH) & build.where(lambda s: re.search(r"_(log|wood|stem|hyphae)\b", s) is not None)
    keep |= build.named(FALLING) | shifted(build.named(FALLING), (1, 0, 0))
    return hidden & ~keep


def ceiling_of(build: Build, pocket: np.ndarray) -> np.ndarray:
    """Blocks with the pocket above them and an indoor space at least two high below them."""
    walls = ~build.empty
    indoors = build.empty.copy()
    for step in STEPS[2:]:
        seen = np.zeros_like(walls)
        for _ in range(walls.shape[1 if step[1] else 2]):
            seen = shifted(walls | seen, step)
        indoors &= seen
    below = shifted(indoors, (-1, 0, 0)) & shifted(shifted(build.empty, (-1, 0, 0)), (-1, 0, 0))
    return build.opaque & shifted(pocket, (1, 0, 0)) & below & ~build.stored


def walk_in(build: Build) -> np.ndarray:
    """Space joined to the outside through gaps and doors, taking the ground as closed; windows do not count."""
    open_to = build.empty | build.named(WAY_IN)
    air = np.pad(open_to, ((0, 1), (1, 1), (1, 1)), constant_values=True)
    seen = np.zeros_like(air)
    seen[-1] = seen[:, 0] = seen[:, -1] = seen[:, :, 0] = seen[:, :, -1] = True
    count = 0
    while count != (count := int(seen.sum())):
        seen |= np.logical_or.reduce([shifted(seen, step) for step in STEPS]) & air
    return seen[:-1, 1:-1, 1:-1]


def hollow(build: Build, open_ceiling: bool = False) -> dict[str, int]:
    """Empty the build's roomy pockets in place and light them; returns what was done."""
    may = removable(build)
    emptied = np.zeros_like(may)
    for pocket in pockets(roomy(may)):
        if pocket.sum() >= MIN_POCKET:
            emptied |= pocket
    ceiling = ceiling_of(build, emptied) if open_ceiling else np.zeros_like(may)
    gone = emptied | ceiling
    build.cells[gone] = build.air
    build.empty |= gone
    build.opaque &= ~gone
    stand = emptied & shifted(build.empty, (1, 0, 0)) & shifted(build.opaque, (-1, 0, 0))
    dark, torches = stand & ~walk_in(build) if ceiling.any() else stand.copy(), 0
    while dark.any():
        spots = np.argwhere(dark)
        tries = spots[np.linspace(0, len(spots) - 1, min(len(spots), 24)).astype(int)]
        reach = {tuple(c): torch_light(tuple(c), build.opaque) for c in tries.tolist()}
        cell = max(reach, key=lambda c: int((reach[c] & dark).sum()))
        build.cells[cell] = build.index("minecraft:torch")
        build.empty[cell] = False
        dark &= ~reach[cell]
        torches += 1
    return {"hidden": int(may.sum()), "emptied": int(emptied.sum()), "ceiling": int(ceiling.sum()), "torches": torches}


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("source", type=Path)
    ap.add_argument("out", type=Path)
    ap.add_argument("--open-ceiling", action="store_true")
    args = ap.parse_args()
    build = Build(args.source, MinecraftAssets(DEFAULT_JAR))
    done = hollow(build, args.open_ceiling)
    build.save(args.out)
    print(args.source.parent.name, done)


if __name__ == "__main__":
    main()
