#!/usr/bin/env python3
"""Unit tests for structure_to_schem."""
from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

import nbtlib

from schem_io import DEFAULT_JAR, idx_xyz, load_schem
from structure_to_schem import convert, full_state

needs_jar = unittest.skipUnless(DEFAULT_JAR.is_file(), "needs the Minecraft client jar")


def structure(size: tuple[int, int, int], palette: list[tuple[str, dict]], blocks: list[tuple]) -> nbtlib.File:
    return nbtlib.File(
        {
            "DataVersion": nbtlib.Int(1631),
            "size": nbtlib.List[nbtlib.Int]([nbtlib.Int(v) for v in size]),
            "palette": nbtlib.List[nbtlib.Compound]([
                nbtlib.Compound({"Name": nbtlib.String(n),
                                 **({"Properties": nbtlib.Compound({k: nbtlib.String(v) for k, v in p.items()})} if p else {})})
                for n, p in palette
            ]),
            "blocks": nbtlib.List[nbtlib.Compound]([
                nbtlib.Compound({"pos": nbtlib.List[nbtlib.Int]([nbtlib.Int(v) for v in pos]), "state": nbtlib.Int(s)})
                for pos, s in blocks
            ]),
            "entities": nbtlib.List[nbtlib.Compound]([]),
        },
        root_name="",
    )


class FullStateTests(unittest.TestCase):
    @needs_jar
    def test_repeater_gets_unlocked_unpowered(self) -> None:
        self.assertEqual(full_state("minecraft:repeater", {"facing": "north"}),
                         "minecraft:repeater[delay=1,facing=north,locked=false,powered=false]")

    @needs_jar
    def test_standing_torch_starts_lit(self) -> None:
        self.assertEqual(full_state("minecraft:redstone_torch", {}), "minecraft:redstone_torch[lit=true]")

    @needs_jar
    def test_lamp_starts_dark(self) -> None:
        self.assertEqual(full_state("minecraft:redstone_lamp", {}), "minecraft:redstone_lamp[lit=false]")


class ConvertTests(unittest.TestCase):
    @needs_jar
    def test_floor_goes_under_dust_and_floor_lever_only(self) -> None:
        nbt = structure(
            (3, 1, 1),
            [("minecraft:lever", {"face": "floor"}), ("minecraft:redstone_wire", {}), ("minecraft:redstone_lamp", {})],
            [((0, 0, 0), 0), ((1, 0, 0), 1), ((2, 0, 0), 2)],
        )
        with tempfile.TemporaryDirectory() as tmp:
            src = Path(tmp) / "line.nbt"
            nbt.save(src, gzipped=True)
            root, shift = convert(src)
            out = Path(tmp) / "line.schem"
            root.save(out, gzipped=True)
            w, h, l, arr, names = load_schem(out)
        at = lambda x, y, z: names[arr[idx_xyz(x, y, z, w, l)]]
        self.assertEqual(shift, 1)
        self.assertEqual((w, h, l), (3, 2, 1))
        self.assertEqual(at(0, 0, 0), "minecraft:smooth_stone")
        self.assertEqual(at(1, 0, 0), "minecraft:smooth_stone")
        self.assertEqual(at(2, 0, 0), "minecraft:air")
        self.assertTrue(at(1, 1, 0).startswith("minecraft:redstone_wire[east=side"))

    @needs_jar
    def test_no_floor_row_when_nothing_needs_one(self) -> None:
        nbt = structure((1, 1, 1), [("minecraft:stone", {})], [((0, 0, 0), 0)])
        with tempfile.TemporaryDirectory() as tmp:
            src = Path(tmp) / "stone.nbt"
            nbt.save(src, gzipped=True)
            root, shift = convert(src)
        self.assertEqual(shift, 0)
        self.assertEqual(int(root["Height"]), 1)


if __name__ == "__main__":
    unittest.main()
