"""Tests for hollow.py: what is emptied, what is left alone, and the light put in."""
from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path

import nbtlib
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from hollow import Build, hollow, pockets, removable, roomy, shifted, torch_light
from mc_block_models import MinecraftAssets
from schem_io import DEFAULT_JAR


@unittest.skipUnless(DEFAULT_JAR.is_file(), "needs the Minecraft jar")
class HollowTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.assets = MinecraftAssets(DEFAULT_JAR)

    def build(self, size: tuple[int, int, int], blocks: dict[tuple[int, int, int], str] | None = None) -> Build:
        """A solid stone box of size (y, z, x) with some cells replaced."""
        h, l, w = size
        states = ["minecraft:stone", *dict.fromkeys((blocks or {}).values())]
        cells = np.zeros(size, np.int8)
        for cell, state in (blocks or {}).items():
            cells[cell] = states.index(state)
        root = nbtlib.File({
            "Width": nbtlib.Short(w), "Height": nbtlib.Short(h), "Length": nbtlib.Short(l),
            "Palette": nbtlib.Compound({s: nbtlib.Int(i) for i, s in enumerate(states)}),
            "BlockData": nbtlib.ByteArray(cells.ravel()),
        })
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "a.schem"
            root.save(path, gzipped=True)
            return Build(path, self.assets)

    def test_big_pocket_is_emptied_and_the_shell_stays(self) -> None:
        build = self.build((6, 6, 6))
        done = hollow(build)
        self.assertEqual((done["emptied"], done["torches"]), (64, 1))
        shell = np.ones((6, 6, 6), bool)
        shell[1:-1, 1:-1, 1:-1] = False
        self.assertTrue(build.opaque[shell].all())

    def test_small_and_thin_pockets_stay(self) -> None:
        for size in ((3, 3, 3), (4, 4, 4), (3, 9, 9), (20, 3, 3)):
            self.assertEqual(hollow(self.build(size))["emptied"], 0, size)

    def test_every_place_a_monster_could_stand_is_lit(self) -> None:
        build = self.build((5, 40, 8))
        hollow(build)
        stand = ~build.opaque & shifted(~build.opaque, (1, 0, 0)) & shifted(build.opaque, (-1, 0, 0))
        torch = build.where(lambda s: s == "minecraft:torch")
        lit = np.logical_or.reduce([torch_light(tuple(c), build.opaque) for c in np.argwhere(torch).tolist()])
        inside = np.zeros_like(stand)
        inside[1:-1, 1:-1, 1:-1] = True
        self.assertFalse((stand & inside & ~lit).any())

    def test_blocks_near_working_parts_stay(self) -> None:
        for part in ("redstone_wire", "sticky_piston[extended=false,facing=up]", "potent_sulfur", "lava", "magma_block", "observer[facing=up,powered=false]"):
            build = self.build((12, 12, 12), {(6, 6, 6): f"minecraft:{part}"})
            may = removable(build)
            self.assertFalse(may[4:9, 4:9, 4:9].any(), part)
            self.assertTrue(may[2, 2, 2], part)

    def test_support_of_falling_blocks_stays(self) -> None:
        build = self.build((8, 8, 8), {(4, 4, 4): "minecraft:sand"})
        may = removable(build)
        self.assertFalse(may[4, 4, 4] or may[3, 4, 4])

    def test_roomy_drops_a_thin_tail(self) -> None:
        mask = np.zeros((6, 6, 10), bool)
        mask[1:4, 1:4, 1:4] = mask[1, 1, 4:9] = True
        self.assertEqual(int(roomy(mask).sum()), 27)
        self.assertEqual(len(pockets(mask)), 1)

    def test_open_ceiling_joins_the_roof_to_the_room(self) -> None:
        room = {(y, z, x): "minecraft:air" for y in (1, 2, 3) for z in range(1, 6) for x in range(1, 6)}
        closed, opened = self.build((10, 7, 7), room), self.build((10, 7, 7), room)
        self.assertEqual(hollow(closed)["ceiling"], 0)
        self.assertEqual(hollow(opened, open_ceiling=True)["ceiling"], 25)

    def test_a_space_with_a_door_gets_no_torch(self) -> None:
        room = {(y, z, x): "minecraft:air" for y in (1, 2, 3) for z in range(1, 6) for x in range(1, 5)}
        door = {(y, 3, 0): f"minecraft:oak_door[facing=east,half={half},hinge=left,open=false,powered=false]" for y, half in ((1, "lower"), (2, "upper"))}
        self.assertGreater(hollow(self.build((10, 7, 7), room), open_ceiling=True)["torches"], 0)
        self.assertEqual(hollow(self.build((10, 7, 7), room | door), open_ceiling=True)["torches"], 0)


if __name__ == "__main__":
    unittest.main()
