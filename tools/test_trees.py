#!/usr/bin/env python3
"""Unit tests for trees."""
from __future__ import annotations

import re
import tempfile
import unittest
from pathlib import Path

from layout_to_stamp import AIR, build_states
from trees import KINDS, SIDES, SIZES, grow, is_same


class TreeTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.trees = {(key, size): grow(key, size) for key, *_ in KINDS for size in range(3)}

    def test_every_kind_grows_with_its_size(self) -> None:
        self.assertEqual(len(self.trees), len(KINDS) * len(SIZES))
        for key, *_ in KINDS:
            heights = [self.trees[key, size].shape[0] for size in range(3)]
            self.assertEqual(heights, sorted(set(heights)), key)
            self.assertLessEqual(heights[-1], 24, key)

    def test_all_in_one_piece_standing_on_wood(self) -> None:
        for name, states in self.trees.items():
            cells = {(y, z, x) for y, z, x in zip(*(states != AIR).nonzero())}
            foot = [cell for cell in cells if cell[0] == 0]
            self.assertTrue(foot and all("_wood" in states[cell] for cell in foot), name)
            seen, queue = {foot[0]}, [foot[0]]
            while queue:
                y, z, x = queue.pop()
                for dx, dy, dz in SIDES:
                    near = (y + dy, z + dz, x + dx)
                    if near in cells and near not in seen:
                        seen.add(near)
                        queue.append(near)
            self.assertEqual(seen, cells, name)

    def test_leaves_never_decay(self) -> None:
        for name, states in self.trees.items():
            leaves = {state for state in states.flat if "_leaves" in state}
            self.assertTrue(leaves, name)
            for state in leaves:
                self.assertRegex(state, re.compile(r"\[distance=[1-7],persistent=true,waterlogged=false\]$"))

    def test_the_same_tree_every_time(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            schem = Path(folder) / "schematic.schem"
            build_states(self.trees["fir", 0], "Fir").save(schem, gzipped=True)
            self.assertTrue(is_same(schem, grow("fir", 0)))
            self.assertFalse(is_same(schem, self.trees["fir", 1]))


if __name__ == "__main__":
    unittest.main()
