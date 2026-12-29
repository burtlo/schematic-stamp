#!/usr/bin/env python3
"""Unit tests for wild trees."""
from __future__ import annotations

import re
import unittest

from layout_to_stamp import AIR
from trees import KINDS, SIZES
from wild_trees import grow, outlines


class WildTreeTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.outlines = outlines()
        cls.trees = {name: grow(*name, rows) for name, rows in cls.outlines.items()}

    def test_an_outline_for_every_kind_and_size(self) -> None:
        self.assertEqual(set(self.outlines), {(key, size) for key, *_ in KINDS for size in range(len(SIZES))})
        for name, rows in self.outlines.items():
            self.assertEqual(len({len(row) for row in rows}), 1, name)
            self.assertRegex("".join(rows), r"^[.GDYLORWFt]+$", name)
            self.assertRegex(rows[-1], "[WF]", name)

    def test_the_front_shows_exactly_the_outline(self) -> None:
        for name, rows in self.outlines.items():
            states = self.trees[name]
            seen = (states != AIR).any(axis=1)[::-1]
            self.assertEqual(["".join("#" if cell else "." for cell in row) for row in seen], [re.sub(r"[^.]", "#", row) for row in rows], name)

    def test_wood_shows_just_where_it_is_drawn(self) -> None:
        for name, rows in self.outlines.items():
            states = self.trees[name]
            for y, row in enumerate(reversed(rows)):
                for x, letter in enumerate(row):
                    if letter not in ".t":
                        front = [state for state in states[y, :, x] if state != AIR][-1]
                        self.assertRegex(front, "_wood|_wall" if letter in "WF" else "_leaves", (name, x, y))

    def test_as_deep_as_a_tree(self) -> None:
        for name, states in self.trees.items():
            _, deep, wide = states.shape
            self.assertGreaterEqual(deep, wide * 0.6, name)

    def test_leaves_never_decay_and_it_is_the_same_every_time(self) -> None:
        for name, states in self.trees.items():
            for state in {state for state in states.flat if "_leaves" in state}:
                self.assertRegex(state, r"\[distance=[1-7],persistent=true,waterlogged=false\]$")
            self.assertTrue((grow(*name, self.outlines[name]) == states).all(), name)

    def test_walls_join_the_wood_beside_them(self) -> None:
        for name, states in self.trees.items():
            for y, z, x in zip(*(states != AIR).nonzero()):
                if "_wall[" not in states[y, z, x]:
                    continue
                for side, dz, dx in (("east", 0, 1), ("west", 0, -1), ("south", 1, 0), ("north", -1, 0)):
                    inside = 0 <= z + dz < states.shape[1] and 0 <= x + dx < states.shape[2]
                    beside = inside and bool(re.search("_wood|_wall", states[y, z + dz, x + dx]))
                    self.assertEqual(f"{side}=none" not in states[y, z, x], beside, (name, x, y, z))


if __name__ == "__main__":
    unittest.main()
