#!/usr/bin/env python3
"""
Trees with an uneven outline of their own: the same seventeen kinds as trees.py, each in three sizes.

`tree_outlines.txt` holds what each tree looks like from the front, block for block. This gives every outline a depth:
the same outline stands a second time across the first, through the trunk, and leaves fill the corners between the two
where both have them. From the front (south) a tree always shows exactly its outline, and from the side much the same.

Usage:
  npm run stamp -- generate wild-trees
"""
from __future__ import annotations

import argparse
import json
import math
from pathlib import Path

import numpy as np

from extract_library import DEFAULT_DEST
from layout_to_stamp import AIR, build_states
from litematic_to_schem import save_stamp
from schem_io import DEFAULT_JAR
from stamp_origin import OURS
from trees import CATEGORY, KINDS, SIZES, Cell, Tree, is_same

OUTLINES = Path(__file__).with_name("tree_outlines.txt")
LEAVES = "GDYLOR"
FULL = "GYLOR"
"""Leaves that come forward; the dark ones stay back."""

NEEDLES = {"D": "spruce", "G": "oak", "Y": "azalea"}
DARK_NEEDLES = {"D": "spruce", "G": "spruce", "Y": "oak"}
BROAD = {"D": "dark_oak", "G": "oak", "Y": "azalea"}
AUTUMN = {"L": "azalea", "Y": "yellow_poplar", "O": "orange_poplar", "R": "red_poplar"}
COLORS: dict[str, dict[str, str]] = {
    "pine": DARK_NEEDLES,
    "weeping-pine": {"D": "spruce", "G": "oak", "Y": "jungle"},
    "dwarf-pine": NEEDLES,
    "korean-pine": NEEDLES,
    "fir": {"D": "spruce", "G": "spruce", "Y": "azalea"},
    "juniper": {"D": "spruce", "G": "oak", "Y": "oak"},
    "zelkova": BROAD,
    "ginkgo": AUTUMN,
    "oak": {"D": "dark_oak", "G": "oak", "Y": "jungle"},
    "maple": AUTUMN,
    "cherry-blossom": {"D": "cherry", "G": "cherry", "Y": "cherry"},
    "chinese-fringetree": {"D": "pale_oak", "G": "pale_oak", "Y": "azalea"},
    "weeping-willow": {"D": "mangrove", "G": "oak", "Y": "azalea"},
    "plane-tree": {"D": "oak", "G": "jungle", "Y": "jungle"},
    "dawn-redwood": NEEDLES,
    "birch": {"D": "oak", "G": "birch", "Y": "azalea"},
    "elm": BROAD,
}
DARK = {("korean-pine", 2), ("fir", 1)}
"""Trees whose needles are darker than others of their kind."""

WOODS: dict[str, tuple[str, str, str]] = {
    "pine": ("jungle", "jungle", "dark_oak"),
    "weeping-pine": ("jungle", "jungle", "dark_oak"),
    "ginkgo": ("oak", "oak", "oak"),
    "oak": ("oak", "oak", "oak"),
    "weeping-willow": ("oak", "oak", "oak"),
    "maple": ("dark_oak", "dark_oak", "dark_oak"),
    "elm": ("dark_oak", "dark_oak", "dark_oak"),
    "cherry-blossom": ("cherry", "cherry", "cherry"),
    "chinese-fringetree": ("spruce", "pale_oak", "spruce"),
    "plane-tree": ("birch", "birch", "birch"),
    "birch": ("birch", "birch", "birch"),
    "dawn-redwood": ("mangrove", "mangrove", "dark_oak"),
}
"""The wood of each size; spruce, and dark oak for the large one, where a kind is not named."""

THIN = {"birch": "diorite", "pale_oak": "diorite", "cherry": "blackstone", "dark_oak": "blackstone", "mangrove": "granite"}
"""The wall whose color goes with a wood, for trunks half a block wide; mud brick where a wood is not named."""


def outlines() -> dict[tuple[str, int], list[str]]:
    """Rows of letters from the top down, for each kind and size."""
    found: dict[tuple[str, int], list[str]] = {}
    rows: list[str] = []
    for line in OUTLINES.read_text(encoding="utf-8").splitlines():
        if line.startswith("#") or not line:
            continue
        if " " in line:
            key, size = line.split()
            rows = found[key, SIZES.index(size)] = []
        else:
            rows.append(line)
    return found


def spans(line: str) -> list[tuple[float, float]]:
    """For each letter, how far it is from the middle of its run of blocks, and half the length of that run."""
    out: list[tuple[float, float]] = []
    at = 0
    while at < len(line):
        end = at
        while end < len(line) and (line[end] == ".") == (line[at] == "."):
            end += 1
        half = (end - at) / 2
        out += [(abs(i + 0.5 - at - half), half) for i in range(at, end)]
        at = end
    return out


def depths(rows: list[str]) -> list[list[float]]:
    """How far the leaves reach in front of and behind the middle."""
    across = [spans(row) for row in rows]
    down = [spans("".join(column)) for column in zip(*rows)]
    out = []
    for y, row in enumerate(rows):
        line = []
        for x in range(len(row)):
            (off, half), (drop, tall) = across[y][x], down[x][y]
            round_here = math.sqrt(max(0.0, half * half - off * off))
            line.append(min(round_here, 0.6 + 1.5 * math.sqrt(max(0.0, tall * tall - drop * drop))) - 0.5)
        out.append(line)
    return out


def grow(key: str, size: int, rows: list[str]) -> np.ndarray:
    tree = Tree(f"wild-{key}-{SIZES[size]}")
    colors = DARK_NEEDLES if (key, size) in DARK else COLORS[key]
    wood = WOODS.get(key, ("spruce", "spruce", "dark_oak"))[size]
    log, thin = f"{wood}_wood", f"{THIN.get(wood, 'mud_brick')}_wall"
    deep = depths(rows)
    top = len(rows) - 1
    foot = next(x for x, letter in enumerate(rows[-1]) if letter in "WF")
    leaves: dict[Cell, str] = {}
    twigs: set[Cell] = set()
    clumps = [[[tree.random.choice((-1.4, -0.4, 0.4, 1.2)) for _ in range(len(rows[0]) // 2 + 2)] for _ in range(top // 2 + 2)] for _ in range(2)]
    for row, letters in enumerate(rows):
        y = top - row
        for x, letter in enumerate(letters):
            if letter == ".":
                continue
            if letter == "W":
                tree.wood[x, y, 0] = log
            elif letter == "F":
                tree.wood[x, y, 0] = thin
            elif letter == "t":
                twigs.add((x, y, 0))
            else:
                leaves[x, y, 0] = letter
            for z in range(-foot, len(letters) - foot):
                across = letters[foot + z]
                # Dark spots are hollows, and wood that shows has nothing in front of it.
                if not z or across not in LEAVES + "W" or (z > 0 and letter not in FULL):
                    continue
                side = z > 0
                reach = deep[row][x] + 0.4 * tree.noise(x, y, side) + clumps[side][(y + x // 5) // 2][(x + y // 3 % 2) // 2]
                # The outline across: boughs three blocks wide with a rounded tip, and nothing thinner in front.
                beside = abs(x - foot)
                tip = not 0 <= foot + z + (1 if side else -1) < len(letters) or letters[foot + z + (1 if side else -1)] not in LEAVES + "W"
                bough = beside == 0 and not (side and tip) or beside == 1 and not tip and letter in LEAVES
                if beside == 0 and across == "W" and not side:
                    tree.wood[x, y, z] = log
                elif bough or (abs(z) <= reach and letter in LEAVES):
                    leaves[x, y, z] = letter if side else across if across in LEAVES else "G" if "G" in colors else "O"
    grow_inside(tree, rows, deep, leaves, log)
    if size == 2:
        flare(tree, rows, log)
    return finish(tree, leaves, twigs, {letter: f"{leaf}_leaves" for letter, leaf in colors.items()}, wood)


def grow_inside(tree: Tree, rows: list[str], deep: list[list[float]], leaves: dict[Cell, str], log: str) -> None:
    """Carry the trunk on up through the leaves, where they hide it."""
    x, y, _ = max(tree.wood, key=lambda cell: (cell[1], -abs(cell[0] - len(rows[0]) / 2)))
    for row in range(len(rows) - 2 - y, 1, -1):
        if rows[row][x] not in LEAVES or deep[row][x] < 1.5:
            near = [other for other in (x - 1, x + 1) if 0 <= other < len(rows[0]) and rows[row][other] in LEAVES and deep[row][other] >= 1.5]
            if not near:
                return
            x = near[0]
        if (x, len(rows) - 1 - row, 1) in leaves:
            tree.wood[x, len(rows) - 1 - row, 0] = log


def flare(tree: Tree, rows: list[str], log: str) -> None:
    """Roots to the front and back, where the outline has them to the sides."""
    foot = [x for x, letter in enumerate(rows[-1]) if letter == "W"]
    if len(foot) > 1:
        above = [x for x in foot if rows[-2][x] == "W"] or foot
        for z in (1, -1):
            tree.wood[above[0], 0, z] = log


def wall(tree: Tree, solid: set[Cell], cell: Cell, block: str) -> str:
    """The state the game gives a wall between its neighbors: arms reach up to the top under something that covers them."""
    x, y, z = cell

    def joins(at: int, dx: int, dz: int) -> bool:
        return (x + dx, at, z + dz) in tree.wood

    above = (x, y + 1, z)
    arms = {}
    for side, dx, dz in (("east", 1, 0), ("north", 0, -1), ("south", 0, 1), ("west", -1, 0)):
        covered = above in solid or (above in tree.wood and joins(y + 1, dx, dz))
        arms[side] = ("tall" if covered else "low") if joins(y, dx, dz) else "none"
    straight = (arms["east"] == "none") == (arms["west"] == "none") and any(arm != "none" for arm in arms.values())
    up = above in tree.wood or above in solid or not straight
    return f"minecraft:{block}[east={arms['east']},north={arms['north']},south={arms['south']},up={str(up).lower()},waterlogged=false,west={arms['west']}]"


def finish(tree: Tree, leaves: dict[Cell, str], twigs: set[Cell], colors: dict[str, str], wood: str) -> np.ndarray:
    """(y, z, x) block states."""
    tree.leaves = {cell: 0.0 for cell in leaves if cell not in tree.wood}
    tree.hollow()
    steps = tree.distances()
    cells = {cell: f"minecraft:{colors[leaves[cell]]}[distance={min(7, steps.get(cell, 7))},persistent=true,waterlogged=false]" for cell in tree.leaves}
    solid = set(cells) | {cell for cell, block in tree.wood.items() if block.endswith("_wood")}
    for (x, y, z), block in tree.wood.items():
        cells[x, y, z] = f"minecraft:{block}[axis=y]" if block.endswith("_wood") else wall(tree, solid, (x, y, z), block)
    for cell in twigs:
        cells[cell] = f"minecraft:{wood}_trapdoor[facing=south,half=bottom,open=false,powered=false,waterlogged=false]"
    low = [min(cell[axis] for cell in cells) for axis in range(3)]
    high = [max(cell[axis] for cell in cells) for axis in range(3)]
    out = np.full([high[axis] - low[axis] + 1 for axis in (1, 2, 0)], AIR, dtype=object)
    for (x, y, z), state in cells.items():
        out[y - low[1], z - low[2], x - low[0]] = state
    return out


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--dest", type=Path, default=DEFAULT_DEST)
    parser.add_argument("--jar", type=Path, default=DEFAULT_JAR)
    args = parser.parse_args()
    names = {key: name for key, name, *_ in KINDS}
    for (key, size), rows in outlines().items():
        word = SIZES[size]
        stamp_id = f"wild-{key}-{size + 1}-{word}"
        out = args.dest / CATEGORY / stamp_id
        states = grow(key, size, rows)
        if is_same(out / "schematic.schem", states):
            continue
        title = f"{word.capitalize()} Wild {names[key]}"
        save_stamp(build_states(states, title), out, stamp_id, CATEGORY, args.jar, name=title,
                   description="An uneven tree with an outline of its own. Its front faces south.")
        stamp = json.loads((out / "stamp.json").read_text(encoding="utf-8"))
        stamp.update(sourceId=OURS, tags=[CATEGORY, "tree", "wild", f"{word} tree"])
        (out / "stamp.json").write_text(json.dumps(stamp, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
