#!/usr/bin/env python3
"""Unit tests for gradient_rows."""
from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from gradient_rows import TEXTURES, combinations, gradients, is_same, row
from layout_to_stamp import build


class GradientRowTests(unittest.TestCase):
    def test_reads_every_gradient_of_the_design_tab(self) -> None:
        source = TEXTURES.read_text(encoding="utf-8")
        found = gradients(source)
        self.assertEqual(len(found), source.count('{ id: "color-'))
        self.assertEqual(found[0][:2], ("white-to-black", "White to black"))
        self.assertTrue(all(len(blocks) >= 5 for _, _, blocks in found))
        with self.assertRaises(ValueError):
            gradients("export const GRADIENTS = [\n  { id: 5 },\n];")

    def test_reads_every_combination_of_the_design_tab(self) -> None:
        source = TEXTURES.read_text(encoding="utf-8")
        found = combinations(source)
        self.assertEqual(len(found), source.count('{ id: "combo-'))
        self.assertTrue(all(len(blocks) >= 5 and builds >= 5 for _, _, blocks, builds in found))

    def test_a_row_is_flat_and_in_order(self) -> None:
        blocks = ["white_wool", "stone", "black_concrete"]
        with tempfile.TemporaryDirectory() as folder:
            schem = Path(folder) / "schematic.schem"
            self.assertFalse(is_same(schem, blocks))
            build(row("Test", blocks)).save(schem, gzipped=True)
            self.assertTrue(is_same(schem, blocks))
            self.assertFalse(is_same(schem, blocks[::-1]))


if __name__ == "__main__":
    unittest.main()
