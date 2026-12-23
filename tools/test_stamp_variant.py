#!/usr/bin/env python3
"""Unit tests for stamp_variant."""
from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

import nbtlib
import numpy as np

from litematic_to_schem import build_schem
from mc_block_models import MinecraftAssets
from schem_io import DEFAULT_JAR, idx_xyz, load_schem
from solid_blocks import is_swap_target, solid_blocks
from stamp_variant import make_variant, save_swapped


class MakeVariantTests(unittest.TestCase):
    def test_crop_and_swap_keep_block_entities_in_range(self) -> None:
        names = ["minecraft:air", "minecraft:stone", "minecraft:shulker_box[facing=up]"]
        vol = np.zeros((1, 1, 4), dtype=np.int64)
        vol[0, 0, 1] = 2
        vol[0, 0, 2] = 1
        vol[0, 0, 3] = 2
        entities = nbtlib.List[nbtlib.Compound](
            [
                nbtlib.Compound({"Id": nbtlib.String("minecraft:shulker_box"), "Pos": nbtlib.IntArray([1, 0, 0]),
                                 "Items": nbtlib.List[nbtlib.Compound]()}),
                nbtlib.Compound({"Id": nbtlib.String("minecraft:shulker_box"), "Pos": nbtlib.IntArray([3, 0, 0])}),
            ]
        )
        src = build_schem(vol, names, entities, data_version=4556, name="t", author="", created_by="test")
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "src.schem"
            src.save(path, gzipped=True)
            out = make_variant(path, (1, 0, 0, 2, 0, 0), [("minecraft:shulker_box", "minecraft:barrel[facing=up,open=false]")])
            out_path = Path(tmp) / "out.schem"
            out.save(out_path, gzipped=True)
            w, _h, l, arr, palette = load_schem(out_path)

        self.assertEqual((w, l), (2, 1))
        self.assertEqual(palette[arr[idx_xyz(0, 0, 0, w, l)]], "minecraft:barrel[facing=up,open=false]")
        self.assertEqual(palette[arr[idx_xyz(1, 0, 0, w, l)]], "minecraft:stone")
        self.assertEqual(len(out["BlockEntities"]), 1)
        entity = out["BlockEntities"][0]
        self.assertEqual(str(entity["Id"]), "minecraft:barrel")
        self.assertEqual(list(entity["Pos"]), [0, 0, 0])
        self.assertNotIn("Items", entity)


class SaveSwappedTests(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.source = Path(tmp.name) / "redstone" / "lamp"
        self.source.mkdir(parents=True)
        names = ["minecraft:air", "minecraft:smooth_stone", "minecraft:lever[face=floor,facing=north,powered=false]", "minecraft:hopper[enabled=true,facing=down]"]
        vol = np.array([[[1, 1, 3]], [[2, 0, 0]]], dtype=np.int64)
        entities = nbtlib.List[nbtlib.Compound]([nbtlib.Compound({"Id": nbtlib.String("minecraft:hopper"), "Pos": nbtlib.IntArray([2, 0, 0])})])
        root = build_schem(vol, names, entities, data_version=4556, name="Lamp", author="Someone", created_by="test")
        root["Entities"] = nbtlib.List[nbtlib.Compound]([nbtlib.Compound({"Id": nbtlib.String("minecraft:item_frame"),
                                                                             "Pos": nbtlib.List[nbtlib.Double]([1.5, 1.0, 0.5])})])
        root.save(self.source / "schematic.schem", gzipped=True)
        (self.source / "stamp.json").write_text(json.dumps({
            "id": "lamp", "category": "redstone", "name": "Lamp", "author": "Someone", "nickname": "lamp", "setup": ["Flip it"],
        }), encoding="utf-8")
        (self.source / "schematic.circuit.json").write_text(json.dumps({"name": "Lamp", "tests": [1]}), encoding="utf-8")

    def test_saves_the_listed_cells_and_keeps_everything_else(self) -> None:
        out = save_swapped(self.source, [("minecraft:gray_concrete", [0])], "Lamp (Gray Concrete)", DEFAULT_JAR)
        self.assertEqual(out.name, "lamp--gray-concrete")
        w, h, l, arr, names = load_schem(out / "schematic.schem")
        self.assertEqual([names[i].split("[")[0] for i in arr[:3]],
                         ["minecraft:gray_concrete", "minecraft:smooth_stone", "minecraft:hopper"])
        root = nbtlib.load(out / "schematic.schem")
        self.assertEqual((len(root["BlockEntities"]), len(root["Entities"])), (1, 1))
        stamp = json.loads((out / "stamp.json").read_text(encoding="utf-8"))
        self.assertEqual((stamp["madeFrom"], stamp["author"], stamp["setup"]), ("lamp", "Someone", ["Flip it"]))
        self.assertNotIn("nickname", stamp)
        self.assertEqual(json.loads((out / "schematic.circuit.json").read_text(encoding="utf-8"))["tests"], [1])
        rows = json.loads((out / "materials.json").read_text(encoding="utf-8"))["items"]
        self.assertIn(("minecraft:gray_concrete", 1, "power"), [(r["id"], r["count"], r.get("role")) for r in rows])

    def test_a_saved_copy_can_be_swapped_again_and_never_overwrites(self) -> None:
        gold = save_swapped(self.source, [("minecraft:gold_block", [0, 1])], "Gold", DEFAULT_JAR)
        again = save_swapped(gold, [("minecraft:oak_log[axis=x]", [0])], "Oak", DEFAULT_JAR)
        self.assertEqual(again.name, "lamp--oak-log")
        self.assertEqual(save_swapped(self.source, [("minecraft:gold_block", [0])], "Gold", DEFAULT_JAR).name, "lamp--gold-block-2")

    def test_refuses_working_parts_and_blocks_that_are_not_solid(self) -> None:
        for swaps in ([("minecraft:stone", [2])], [("minecraft:stone", [99])], [("minecraft:glass", [0])],
                      [("minecraft:sand", [0])], [("../x", [0])], []):
            with self.subTest(swaps=swaps), self.assertRaises(ValueError):
                save_swapped(self.source, swaps, "No", DEFAULT_JAR)
        self.assertEqual([p.name for p in self.source.parent.iterdir()], ["lamp"])


@unittest.skipUnless(DEFAULT_JAR.is_file(), "Minecraft jar not installed")
class SolidBlockListTests(unittest.TestCase):
    def test_offers_building_blocks_and_nothing_that_falls_powers_or_does_not_conduct(self) -> None:
        assets = MinecraftAssets(DEFAULT_JAR)
        self.addCleanup(assets.close)
        solids = {state: (name, plain) for state, name, plain in solid_blocks(assets)}
        self.assertEqual(solids["minecraft:smooth_stone"], ("Smooth Stone", 1))
        self.assertEqual(solids["minecraft:gold_block"][1], 0)
        self.assertIn("minecraft:oak_log[axis=y]", solids)
        self.assertGreater(sum("concrete" in state for state in solids), 15)
        self.assertTrue(all(is_swap_target(state) for state in solids))
        bases = {state.split("[")[0].removeprefix("minecraft:") for state in solids}
        self.assertFalse(bases & {"sand", "gravel", "cyan_concrete_powder", "redstone_block", "target", "observer", "tnt",
                                  "glowstone", "sea_lantern", "copper_grate", "copper_bulb", "slime_block", "glass", "furnace"})


if __name__ == "__main__":
    unittest.main()
