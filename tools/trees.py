#!/usr/bin/env python3
"""
Trees drawn from code: seventeen kinds, each small, medium and large, in the Trees category.

A tree is a trunk, some boughs and a canopy. The canopy is a shape (a cone, a ball, flat pads, a weeping dome) whose
edge is made uneven by noise and pierced by a few holes; leaves that end up touching nothing are left out. Lighter
leaves sit higher. The same tree comes out every time, and one whose blocks are the same keeps its files.

Leaves are persistent, so they never decay. The yellow, orange and red poplar leaves need Minecraft 26.4.

Usage:
  npm run stamp -- generate trees
"""
from __future__ import annotations

import argparse
import json
import math
import random
from collections import deque
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable

import numpy as np

from extract_library import DEFAULT_DEST
from layout_to_stamp import AIR, build_states
from litematic_to_schem import save_stamp
from schem_io import DEFAULT_JAR, load_schem
from stamp_origin import OURS

CATEGORY = "trees"
SIZES = ("small", "medium", "large")
Cell = tuple[int, int, int]
SIDES = ((1, 0, 0), (-1, 0, 0), (0, 1, 0), (0, -1, 0), (0, 0, 1), (0, 0, -1))
FAR = 7
"""The farthest a leaf counts its distance from wood."""


@dataclass
class Tree:
    """Cells around the foot of the trunk at (0, 0, 0); y is up."""

    seed: str
    wood: dict[Cell, str] = field(default_factory=dict)
    leaves: dict[Cell, float] = field(default_factory=dict)
    """How light each leaf is, 0 to 1."""

    def __post_init__(self) -> None:
        self.random = random.Random(self.seed)
        self.waves = [(self.random.uniform(0, math.tau), self.random.uniform(0, math.tau)) for _ in range(4)]

    def noise(self, x: float, y: float, z: float) -> float:
        """About -1 to 1, the same value for near places."""
        a, b, c, d = self.waves
        return (math.sin(x * 0.9 + z * 0.5 + a[0]) + math.sin(z * 1.1 - y * 0.6 + b[0])
                + math.sin(y * 1.2 + x * 0.4 + c[0]) + math.sin((x - z) * 1.7 + y * 0.8 + d[0]) * 0.8) / 2.6

    def line(self, start: Cell, end: Cell, block: str) -> None:
        """Wood from one cell to another, every block sharing a face with the next."""
        at, steps = list(start), max(1, 2 * max(abs(b - a) for a, b in zip(start, end)))
        self.wood[start] = block
        for step in range(1, steps + 1):
            to = [round(a + (b - a) * step / steps) for a, b in zip(start, end)]
            for axis in (1, 0, 2):
                if at[axis] != to[axis]:
                    at[axis] = to[axis]
                    self.wood[tuple(at)] = block

    def trunk(self, points: list[Cell], block: str, roots: int = 0, thick: int = 0) -> None:
        """Through these points; `roots` flare out at the foot and the lowest `thick` layers are two blocks wide."""
        for start, end in zip(points, points[1:]):
            self.line(start, end, block)
        for x, y, z in list(self.wood):
            if y < thick:
                for dx, dz in ((1, 0), (0, 1), (1, 1)):
                    self.wood[x + dx, y, z + dz] = block
        x, _, z = points[0]
        around = [(-1, 0), (2, 1), (0, 2), (1, -1)] if thick else [(1, 0), (0, 1), (-1, 0), (0, -1)]
        for dx, dz in around[:roots]:
            self.wood[x + dx, 0, z + dz] = block

    def canopy(self, middle: tuple[float, float], low: int, high: int, radius: Callable[[float], float],
               rough: float = 0.8, holes: float = 0.05, light: tuple[float, float] = (0.0, 1.0), ragged: float = 1.0) -> None:
        """Leaves around a line up from `low` to `high`, as far out as `radius` says for 0 at the bottom to 1 at the top.

        `ragged` is how much of the edge is broken up by tufts that stick out and gaps that show the wood."""
        edges: list[tuple[int, float, float, float]] = []
        for y in range(low, high + 1):
            t = (y - low) / max(1, high - low)
            reach = radius(t)
            if 0 < t < 0.8 and reach > 1:
                edges += [(y, reach, light[0] + (light[1] - light[0]) * t, self.random.uniform(0, math.tau)) for _ in range(round(reach * 1.3 * ragged))]
            wide = math.ceil(reach + rough + 1)
            for x in range(math.floor(middle[0]) - wide, math.ceil(middle[0]) + wide + 1):
                for z in range(math.floor(middle[1]) - wide, math.ceil(middle[1]) + wide + 1):
                    away = math.hypot(x - middle[0], z - middle[1])
                    edge = reach + rough * self.noise(x, y, z) * (min(1.0, reach / 2) if reach > 1 else 0)
                    if away > max(edge, 0.3) or (away > 1.2 and self.random.random() < holes):
                        continue
                    shade = light[0] + (light[1] - light[0]) * t + 0.12 * (away / max(1.0, reach)) + self.random.uniform(-0.22, 0.22)
                    self.leaves[x, y, z] = shade
        for number, (y, reach, shade, angle) in enumerate(edges):
            out = reach + (0.9 if number % 2 else 0.2)
            x, z = round(middle[0] + out * math.cos(angle)), round(middle[1] + out * math.sin(angle))
            clump = [(x + dx, y + dy, z + dz) for dx in (0, 1) for dz in (0, 1) for dy in (0, number % 3 // 2)]
            for cell in clump:
                if number % 2:
                    self.leaves.setdefault(cell, shade + self.random.uniform(-0.25, 0.25))
                else:
                    self.leaves.pop(cell, None)

    def pad(self, middle: Cell, wide: float, high: float, **look) -> None:
        """A cloud of leaves, flat underneath."""
        x, y, z = middle
        top = max(1, round(high))
        self.canopy((x, z), y, y + top, lambda t: wide * math.sqrt(max(0.0, 1 - t * t * 0.85)), **{"ragged": 0.0, **look})

    def strands(self, chance: float, longest: int, floor: int) -> None:
        """Leaves hanging from the canopy's outside, down to `floor` at the lowest."""
        lowest: dict[tuple[int, int], int] = {}
        for x, y, z in self.leaves:
            lowest[x, z] = min(y, lowest.get((x, z), y))
        for (x, z), y in sorted(lowest.items()):
            outside = sum((x + dx, z + dz) not in lowest for dx, dz in ((1, 0), (-1, 0), (0, 1), (0, -1)))
            if outside and self.random.random() < chance:
                for down in range(1, self.random.randint(max(1, longest // 2), longest) + 1):
                    if y - down >= floor:
                        self.leaves[x, y - down, z] = 0.35 + self.random.uniform(-0.3, 0.3)

    def distances(self) -> dict[Cell, int]:
        """Steps from each leaf to the nearest wood through leaves; leaves with no way there are missing."""
        found: dict[Cell, int] = {}
        queue = deque((cell, 0) for cell in self.wood)
        while queue:
            (x, y, z), steps = queue.popleft()
            for dx, dy, dz in SIDES:
                cell = (x + dx, y + dy, z + dz)
                if cell in self.leaves and cell not in self.wood and cell not in found:
                    found[cell] = steps + 1
                    queue.append((cell, steps + 1))
        return found

    def hollow(self) -> None:
        """Take out leaves that nobody sees: three deep from the outside."""
        solid = set(self.leaves) | set(self.wood)
        for _ in range(3):
            solid = {(x, y, z) for x, y, z in solid if all((x + dx, y + dy, z + dz) in solid for dx, dy, dz in SIDES)}
        for cell in solid:
            self.leaves.pop(cell, None)

    def states(self, colors: list[tuple[float, str]]) -> np.ndarray:
        """(y, z, x) block states. `colors` are leaves with the lightness each one goes up to."""
        self.hollow()
        cells = dict(self.wood)
        for cell, steps in self.distances().items():
            block = next((block for upto, block in colors if self.leaves[cell] <= upto), colors[-1][1])
            cells[cell] = f"minecraft:{block}[distance={min(FAR, steps)},persistent=true,waterlogged=false]"
        low = [min(cell[axis] for cell in cells) for axis in range(3)]
        high = [max(cell[axis] for cell in cells) for axis in range(3)]
        out = np.full([high[axis] - low[axis] + 1 for axis in (1, 2, 0)], AIR, dtype=object)
        for (x, y, z), state in cells.items():
            out[y - low[1], z - low[2], x - low[0]] = state if "[" in state else f"minecraft:{state}[axis=y]"
        return out


def cone(wide: float, tip: float = 0.4) -> Callable[[float], float]:
    return lambda t: tip if t > 0.93 else max(1.0, tip + (wide - tip) * (1 - t) ** 0.85)


def egg(wide: float, fullest: float = 0.4) -> Callable[[float], float]:
    """Widest at `fullest` of the height, round below it and drawn in above."""
    def radius(t: float) -> float:
        off = (t - fullest) / (fullest if t < fullest else 1 - fullest)
        return max(0.5, wide * math.sqrt(max(0.0, 1 - off * off * 0.92)))
    return radius


def tiers(wide: float, count: int, high: int) -> Callable[[float], float]:
    """A cone in skirts: each one wide at its lower edge, with a gap that shows the trunk above it."""
    def radius(t: float) -> float:
        within = (t * count) % 1
        size = 0.6 + (wide - 0.6) * (1 - t)
        return max(1.0, size * (1 - 0.6 * within)) if t < 1 - 1.5 / high else 0.4
    return radius


def boughs(tree: Tree, start: Cell, ends: list[Cell], block: str) -> None:
    """Wood out to each end, with leaves around its tip."""
    for x, y, z in ends:
        tree.line(start, (x, y, z), block)
        for dx, dy, dz in SIDES:
            tree.leaves.setdefault((x + dx, y + dy, z + dz), 0.5)


def pine(tree: Tree, size: int) -> None:
    """A bare, crooked trunk with a few clouds of needles near the top."""
    wood = ("jungle_wood", "jungle_wood", "dark_oak_wood")[size]
    top = (10, 13, 15)[size]
    bend = (0, 1, 1)[size]
    tree.trunk([(bend, 0, 0), (bend, 2, 0), (0, 4, 0), (0, top - 1, 1)], wood, roots=size)
    tree.wood[(-1, (4, 5, 6)[size], 0)] = wood
    pads = [[((2, 7, 1), 1.8, 1), ((-2, 5, 0), 1.3, 1), ((0, 9, 1), 1.7, 2)],
            [((3, 7, 1), 2.1, 1), ((-2, 9, 0), 2.0, 1), ((1, 10, -1), 1.9, 1), ((0, 12, 1), 2.1, 2)],
            [((3, 9, 1), 2.1, 1), ((-3, 10, 1), 2.1, 1), ((1, 11, -2), 2.4, 2), ((0, 12, 2), 2.7, 2), ((0, 14, 1), 2.4, 2)]][size]
    for (x, y, z), wide, high in pads:
        tree.line((0, max(3, y - 1), 0), (x, y, z), wood)
        tree.pad((x, y, z), wide, high, rough=0.7, light=(0.1, 0.8))


def weeping_pine(tree: Tree, size: int) -> None:
    """A trunk that leans one way and back, with wide flat layers."""
    wood = ("jungle_wood", "jungle_wood", "dark_oak_wood")[size]
    path = [[(0, 0, 0), (0, 2, 0), (-1, 4, 0), (-1, 8, 0)],
            [(2, 0, 0), (1, 2, 0), (0, 4, 1), (-2, 6, 0), (-1, 10, 0)],
            [(1, 0, 0), (1, 2, 0), (-1, 5, 0), (0, 11, 0)]][size]
    tree.trunk(path, wood, roots=(0, 1, 4)[size], thick=(0, 0, 4)[size])
    pads = [[((2, 7, 0), 1.7, 1), ((-3, 5, 1), 1.7, 1), ((-1, 8, 0), 2.0, 1)],
            [((3, 6, 1), 2.4, 1), ((-5, 8, 0), 2.3, 1), ((-1, 5, 3), 1.8, 1), ((1, 8, -2), 2.0, 1), ((-2, 10, 0), 2.6, 1)],
            [((5, 9, 1), 3.0, 1), ((-5, 8, 0), 2.8, 1), ((0, 8, 5), 2.6, 1), ((1, 9, -5), 2.7, 1), ((0, 11, 0), 4.4, 3)]][size]
    for (x, y, z), wide, high in pads:
        near = min((cell for cell in tree.wood if cell[1] <= y - 1), key=lambda c: abs(c[1] - (y - 2)) * 2 + abs(c[0] - x) + abs(c[2] - z))
        tree.line(near, (x, y, z), wood)
        tree.pad((x, y, z), wide, high, rough=0.8, light=(0.15, 0.95))
    if size:
        tree.strands(0.2, 2, 4)


def dwarf_pine(tree: Tree, size: int) -> None:
    """Low and much wider than it is high."""
    wood = ("spruce_wood", "spruce_wood", "dark_oak_wood")[size]
    fork = (2, 3, 4)[size]
    tree.trunk([(0, 0, 0), (0, fork, 0)], wood, roots=(0, 0, 3)[size], thick=(0, 0, 3)[size])
    pads = [[((0, 3, 0), 2.6, 2)],
            [((0, 5, 0), 3.0, 2), ((4, 4, 1), 2.4, 2), ((-4, 3, 0), 2.6, 2), ((0, 4, 4), 2.3, 1), ((1, 4, -4), 2.3, 1)],
            [((0, 7, 0), 4.6, 3), ((6, 5, 1), 3.2, 2), ((-6, 5, 0), 3.4, 2), ((1, 5, 6), 3.1, 2), ((-1, 5, -6), 3.1, 2)]][size]
    for (x, y, z), wide, high in pads:
        tree.line((0, fork, 0), (x, y, z), wood)
        tree.pad((x, y, z), wide, high, rough=0.8, light=(0.15, 1.0))


def korean_pine(tree: Tree, size: int) -> None:
    wood = ("spruce_wood", "spruce_wood", "dark_oak_wood")[size]
    top, low, wide, count = ((11, 3, 3.0, 2), (15, 3, 4.1, 4), (18, 4, 4.8, 5))[size]
    tree.trunk([(0, 0, 0), (0, top - 2, 0)], wood, roots=(0, 1, 2)[size])
    tree.canopy((0, 0), low, top, tiers(wide, count, top - low), rough=0.6, holes=0.04, light=(0.1, 1.05), ragged=0.3)


def fir(tree: Tree, size: int) -> None:
    """Slim and thick with needles almost to the ground."""
    top, wide = ((11, 2.7), (15, 3.6), (19, 4.1))[size]
    tree.trunk([(0, 0, 0), (0, top - 2, 0)], "spruce_wood")
    tree.canopy((0, 0), 1, top, cone(wide), rough=0.8, holes=0.07, light=((0.1, 0.8), (0.0, 0.8), (0.2, 1.05))[size])


def juniper(tree: Tree, size: int) -> None:
    """An uneven column."""
    wood = ("spruce_wood", "spruce_wood", "dark_oak_wood")[size]
    top, low, wide = ((7, 1, 1.7), (13, 1, 1.6), (15, 4, 2.2))[size]
    tree.trunk([(0, 0, 0), (0, top - 1, 0)], wood, roots=(0, 0, 3)[size])
    tree.canopy((0, 0), low, top, lambda t: wide * (1 if t < 0.85 else 0.7), rough=0.9, light=(0.2, 0.75))
    for x, y, z in ((), ((-3, 2, 0), (1, 3, 2)), ((3, 8, 0), (-2, 6, 1), (1, 10, -3)))[size]:
        tree.line((0, y, 0), (x, y, z), wood)
        tree.pad((x, y, z), 1.3 if size == 1 else 1.7, 1, rough=0.4, light=(0.2, 0.7))


def zelkova(tree: Tree, size: int) -> None:
    """A round head on boughs that fan out from one point."""
    wood = ("spruce_wood", "spruce_wood", "dark_oak_wood")[size]
    top, low, wide = ((10, 4, 3.3), (13, 4, 4.4), (16, 5, 5.4))[size]
    tree.trunk([(0, 0, 0), (0, low + 1, 0), (0, top - 2, 0)], wood, roots=(0, 1, 4)[size])
    reach = round(wide - 1)
    boughs(tree, (0, low, 0), [(reach, low + 3, 1), (-reach, low + 3, 0), (0, low + 4, reach), (1, low + 4, -reach)], wood)
    tree.canopy((0, 0), low, top, egg(wide, 0.55), rough=1.3, holes=0.09, light=(0.05, 1.0))


def ginkgo(tree: Tree, size: int) -> None:
    """A golden drop."""
    top, low, wide = ((12, 4, 2.4), (15, 3, 3.3), (18, 4, 3.8))[size]
    tree.trunk([(0, 0, 0), (0, top - 1, 0)], "oak_wood", roots=(0, 1, 2)[size])
    boughs(tree, (0, low, 0), [(2, low + 2, 0), (-1, low + 3, 2)][: size + 1], "oak_wood")
    tree.canopy((0, 0), low, top, egg(wide, 0.3), rough=1.0, holes=0.06, light=(0.3, 0.85))


def oak(tree: Tree, size: int) -> None:
    """Broad, with a loose bough or two."""
    top, low, wide = ((10, 3, 2.9), (13, 3, 3.7), (16, 4, 4.0))[size]
    tree.trunk([(0, 0, 0), (0, top - 2, 0)], "oak_wood", roots=(0, 2, 4)[size])
    tree.canopy((0, 0), low, top, egg(wide, 0.4), rough=1.3, holes=0.07, light=(0.1, 0.9))
    for x, y, z in (((3, 6, 1),), ((-5, 4, 1), (3, 5, -4)), ((6, 6, 0), (-5, 5, 2), (1, 5, 5), (-1, 9, -4)))[size]:
        tree.line((0, y - 1, 0), (x, y, z), "oak_wood")
        tree.pad((x, y, z), 1.7 + size * 0.2, 1, rough=0.7, light=(0.2, 0.7))


def maple(tree: Tree, size: int) -> None:
    """Red below, through orange, to gold at the top."""
    wood = "dark_oak_wood"
    if size == 0:
        tree.trunk([(0, 0, 0), (0, 8, 0)], wood)
        tree.canopy((0, 0), 2, 9, egg(2.4, 0.35), rough=1.0, holes=0.05, light=(0.1, 1.0))
        return
    if size == 1:
        tree.trunk([(0, 0, 0), (0, 4, 0), (0, 10, 0)], wood, roots=1)
        boughs(tree, (0, 2, 0), [(4, 6, 1), (-4, 6, 0), (1, 6, 4), (0, 7, -4)], wood)
        tree.canopy((0, 0), 4, 12, egg(5.6, 0.45), rough=1.3, holes=0.06, light=(0.0, 0.95))
        return
    tree.trunk([(0, 0, 0), (0, 5, 0), (0, 14, 0)], wood, roots=1)
    tree.trunk([(2, 0, 1), (2, 4, 1), (1, 7, 0)], wood)
    boughs(tree, (0, 5, 0), [(4, 7, 1), (-4, 7, 0), (0, 8, 4), (1, 8, -4)], wood)
    tree.canopy((0, 0), 5, 10, egg(4.8, 0.4), rough=1.3, holes=0.09, light=(0.0, 0.55))
    tree.canopy((0, 0), 11, 16, egg(2.8, 0.5), rough=1.1, holes=0.08, light=(0.5, 1.0))


def cherry_blossom(tree: Tree, size: int) -> None:
    """Dark boughs that open like a cup under a wide pink head."""
    wood = "cherry_wood"
    top, low, wide, fork = ((8, 4, 2.6, 2), (13, 6, 5.0, 3), (16, 5, 5.4, 4))[size]
    tree.trunk([(0, 0, 0), (0, fork, 0), (0, top - 2, 0)], wood, roots=(0, 1, 4)[size], thick=(0, 0, 3)[size])
    reach = round(wide - 1)
    ends = [(reach, low + 1, 0), (-reach, low + 1, 1), (0, low + 2, reach), (-1, low + 2, -reach)]
    boughs(tree, (0, fork, 0), ends, wood)
    tree.canopy((0, 0), low, top, egg(wide, 0.4), rough=1.3, holes=0.07)
    if size == 2:
        for x, y, z in ((6, 7, 2), (-6, 8, 0), (1, 6, 6)):
            tree.line((0, y - 2, 0), (x, y, z), wood)
            tree.pad((x, y, z), 2.0, 1)


def fringetree(tree: Tree, size: int) -> None:
    """White blossom with a touch of fresh green low on one side."""
    wood = ("spruce_wood", "pale_oak_wood", "spruce_wood")[size]
    top, low, wide = ((8, 3, 2.7), (13, 3, 3.3), (15, 4, 3.9))[size]
    tree.trunk([(0, 0, 0), (0, top - 2, 0)], wood, roots=(0, 0, 3)[size])
    boughs(tree, (0, low + 1, 0), [(2, low + 3, 0), (-2, low + 4, 1), (0, low + 3, -2)], wood)
    tree.canopy((0, 0), low, top, egg(wide, 0.5), rough=1.2, holes=0.07, light=(0.5, 0.7))
    for x, y, z in list(tree.leaves):
        if x + z > wide * 0.75 and y < low + (top - low) * (0.35 + 0.15 * size):
            tree.leaves[x, y, z] = 0.0 if tree.random.random() < 0.75 else 1.0


def weeping_willow(tree: Tree, size: int) -> None:
    """A dome with strands that hang almost to the ground."""
    top, low, wide, longest = ((8, 5, 3.0, 3), (12, 7, 4.6, 5), (15, 9, 5.2, 8))[size]
    tree.trunk([(0, 0, 0), (0, top - 1, 0)], "oak_wood", roots=(0, 0, 3)[size])
    reach = round(wide - 1)
    boughs(tree, (0, low - 1, 0), [(reach, low + 1, 0), (-reach, low + 1, 0), (0, low + 1, reach), (0, low + 1, -reach)][: 2 + size], "oak_wood")
    tree.canopy((0, 0), low, top, lambda t: wide * math.sqrt(max(0.05, 1 - t * t * 0.9)), rough=1.0, holes=0.05, light=(0.3, 0.8), ragged=0.5)
    tree.strands((0.75, 0.7, 0.75)[size], longest, 2)


def plane_tree(tree: Tree, size: int) -> None:
    """A full, bright green head on a pale trunk."""
    top, low, wide = ((10, 2, 3.1), (13, 3, 3.7), (16, 4, 4.2))[size]
    tree.trunk([(0, 0, 0), (0, top - 2, 0)], "birch_wood", roots=(0, 0, 2)[size])
    boughs(tree, (0, low + 1, 0), [(2, low + 4, 0), (-2, low + 5, 1), (0, low + 5, -2)], "birch_wood")
    tree.canopy((0, 0), low, top, egg(wide, 0.5), rough=1.1, holes=0.04, light=(0.3, 0.7))
    if size == 1:
        for x, y, z in ((5, 6, 0), (-5, 6, 1)):
            tree.line((0, y - 1, 0), (x, y, z), "birch_wood")
            tree.pad((x, y, z), 1.6, 1, rough=0.6, light=(0.3, 0.7))


def dawn_redwood(tree: Tree, size: int) -> None:
    """Tall, thin and open, with bare red boughs near the foot."""
    wood = ("mangrove_wood", "mangrove_wood", "dark_oak_wood")[size]
    top, low, wide, count = ((13, 3, 2.8, 4), (16, 4, 3.3, 5), (21, 5, 3.7, 7))[size]
    tree.trunk([(0, 0, 0), (0, top - 2, 0)], wood, roots=(1, 2, 3)[size])
    boughs(tree, (0, 1, 0), [(2, 2, 0), (-1, 3, 1), (0, 4, -2)][: size + 1], wood)
    tree.canopy((0, 0), low, top, tiers(wide, count, top - low), rough=0.8, holes=0.12, light=(0.15, 1.0), ragged=0.5)


def birch(tree: Tree, size: int) -> None:
    """An airy, drawn-in head, more than one stem when it is older."""
    top, low, wide = ((10, 4, 2.4), (14, 4, 3.0), (16, 5, 3.4))[size]
    tree.trunk([(0, 0, 0), (0, top - 1, 0)], "birch_wood", roots=(0, 0, 2)[size])
    if size == 1:
        tree.trunk([(2, 0, 1), (2, 5, 1), (1, 8, 1)], "birch_wood")
    tree.canopy((0, 0), low, top, egg(wide, 0.3), rough=1.2, holes=0.08, light=(0.2, 0.8))
    x, y, z = ((3, 5, 0), (-4, 6, 0), (4, 7, 1))[size]
    tree.line((0, y - 1, 0), (x, y, z), "birch_wood")
    tree.pad((x, y, z), 1.4, 1, rough=0.5, light=(0.2, 0.8))


def elm(tree: Tree, size: int) -> None:
    """A dark, heavy frame that shows through a mottled head."""
    wood = "dark_oak_wood"
    top, low, wide = ((10, 1, 2.7), (14, 3, 4.6), (17, 4, 5.0))[size]
    tree.trunk([(0, 0, 0), (0, top - 2, 0)], wood, roots=(0, 3, 4)[size])
    reach = round(wide - 0.5)
    if size:
        boughs(tree, (0, low, 0), [(reach, low + 3, 0), (-reach, low + 4, 1), (1, low + 3, reach), (0, low + 5, -reach)], wood)
    tree.canopy((0, 0), low, top, egg(wide, 0.5), rough=1.4, holes=0.09, light=(0.0, 1.0))


NEEDLES = [(0.45, "spruce_leaves"), (0.8, "oak_leaves"), (9, "azalea_leaves")]
BROAD = [(0.55, "oak_leaves"), (0.8, "jungle_leaves"), (9, "azalea_leaves")]

KINDS: list[tuple[str, str, Callable[[Tree, int], None], list[tuple[float, str]], str]] = [
    ("pine", "Pine", pine, [(0.5, "spruce_leaves"), (9, "oak_leaves")], "Clouds of needles on a bare, crooked trunk."),
    ("weeping-pine", "Weeping Pine", weeping_pine, [(0.35, "spruce_leaves"), (9, "oak_leaves")], "Wide flat layers on a leaning trunk."),
    ("dwarf-pine", "Dwarf Pine", dwarf_pine, NEEDLES, "Low and spreading, wider than it is high."),
    ("korean-pine", "Korean Pine", korean_pine, NEEDLES, "A cone in clear tiers."),
    ("fir", "Fir", fir, [(0.6, "spruce_leaves"), (0.9, "oak_leaves"), (9, "azalea_leaves")], "Slim and dense, almost to the ground."),
    ("juniper", "Juniper", juniper, [(0.4, "spruce_leaves"), (9, "oak_leaves")], "An uneven green column."),
    ("zelkova", "Zelkova", zelkova, BROAD, "A round head on boughs that fan out."),
    ("ginkgo", "Ginkgo", ginkgo, [(0.22, "orange_poplar_leaves"), (9, "yellow_poplar_leaves")], "A golden autumn drop."),
    ("oak", "Oak", oak, [(0.5, "oak_leaves"), (9, "jungle_leaves")], "Broad, with loose boughs."),
    ("maple", "Maple", maple, [(0.32, "red_poplar_leaves"), (0.8, "orange_poplar_leaves"), (9, "yellow_poplar_leaves")], "Autumn red below, through orange, to gold."),
    ("cherry-blossom", "Cherry Blossom", cherry_blossom, [(9, "cherry_leaves")], "Dark boughs under a wide pink head."),
    ("chinese-fringetree", "Chinese Fringetree", fringetree, [(0.1, "azalea_leaves"), (9, "pale_oak_leaves")], "White blossom with a touch of fresh green."),
    ("weeping-willow", "Weeping Willow", weeping_willow, [(0.35, "mangrove_leaves"), (9, "azalea_leaves")], "A dome with long hanging strands."),
    ("plane-tree", "Plane Tree", plane_tree, [(9, "jungle_leaves")], "A full green head on a pale trunk."),
    ("dawn-redwood", "Dawn Redwood", dawn_redwood, [(0.4, "oak_leaves"), (9, "azalea_leaves")], "Tall, thin and open, with a red trunk."),
    ("birch", "Birch", birch, [(0.5, "birch_leaves"), (9, "azalea_leaves")], "An airy light green head on white stems."),
    ("elm", "Elm", elm, BROAD, "A heavy dark frame in a mottled green head."),
]


def grow(key: str, size: int) -> np.ndarray:
    _, _, draw, colors, _ = next(kind for kind in KINDS if kind[0] == key)
    tree = Tree(f"{key}-{SIZES[size]}")
    draw(tree, size)
    return tree.states(colors)


def is_same(schem: Path, states: np.ndarray) -> bool:
    if not schem.is_file():
        return False
    width, height, length, cells, palette = load_schem(schem)
    return (height, length, width) == states.shape and [palette[i] for i in cells] == list(states.flat)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--dest", type=Path, default=DEFAULT_DEST)
    parser.add_argument("--jar", type=Path, default=DEFAULT_JAR)
    args = parser.parse_args()
    for key, name, _, _, about in KINDS:
        for size, word in enumerate(SIZES):
            stamp_id = f"tree-{key}-{size + 1}-{word}"
            out = args.dest / CATEGORY / stamp_id
            states = grow(key, size)
            if is_same(out / "schematic.schem", states):
                continue
            title = f"{word.capitalize()} {name}"
            save_stamp(build_states(states, title), out, stamp_id, CATEGORY, args.jar, name=title, description=about)
            stamp = json.loads((out / "stamp.json").read_text(encoding="utf-8"))
            stamp.update(sourceId=OURS, tags=[CATEGORY, "tree", f"{word} tree"])
            (out / "stamp.json").write_text(json.dumps(stamp, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
