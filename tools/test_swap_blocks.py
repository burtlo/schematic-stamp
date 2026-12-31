#!/usr/bin/env python3
"""Tests for the blocks the viewer offers in place of others."""
from __future__ import annotations

import unittest

import nbtlib
import numpy as np

from litematic_to_schem import build_schem
from mc_block_models import MinecraftAssets
from schem_io import DEFAULT_JAR, parse_state
from stamp_variant import swap_cells
from swap_blocks import drawn_combinations, state_text, stays_working, swap_blocks, wall_form


@unittest.skipUnless(DEFAULT_JAR.is_file(), "needs the Minecraft client jar")
class SwapBlocksTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.assets = MinecraftAssets(DEFAULT_JAR)
        cls.addClassCleanup(cls.assets.close)
        cls.blocks = swap_blocks(cls.assets)

    def test_offers_what_can_be_placed_and_nothing_else(self) -> None:
        ids = {item for item, _, _ in self.blocks.offered}
        self.assertTrue({"minecraft:oak_stairs", "minecraft:redstone", "minecraft:torch", "minecraft:potted_poppy", "minecraft:sand"} <= ids)
        self.assertFalse({"minecraft:wall_torch", "minecraft:piston_head", "minecraft:command_block", "minecraft:infested_stone", "minecraft:water", "minecraft:air"} & ids)
        self.assertEqual(len(ids), len(self.blocks.offered))

    def test_a_shape_shares_its_settings(self) -> None:
        same = self.blocks.same_family
        self.assertTrue(same("minecraft:oak_stairs", "minecraft:stone_brick_stairs"))
        self.assertTrue(same("minecraft:chest", "minecraft:waxed_copper_chest"))
        self.assertFalse(same("minecraft:chest", "minecraft:ender_chest"))
        self.assertFalse(same("minecraft:stone_pressure_plate", "minecraft:heavy_weighted_pressure_plate"))
        self.assertEqual(self.blocks.shape("minecraft:oak_log"), self.blocks.shape("minecraft:stone"))

    def test_usual_settings_are_among_the_values_and_every_state_draws(self) -> None:
        for key, family in self.blocks.families.items():
            for prop, values in family.props.items():
                self.assertIn(family.usual[prop], values, f"{key} {prop}")
        for _, base, _ in self.blocks.offered:
            usual = state_text(base, self.blocks.families[self.blocks.family_of[base]].usual)
            self.blocks.check(usual, usual)
            self.assertNotIn("__missing__", {quad["tex"] for quad in self.assets.bake_quads(usual)}, base)
        self.assertEqual(len(drawn_combinations(self.blocks.families["stairs"])), 40)

    def test_wall_forms(self) -> None:
        self.assertEqual([wall_form(f"minecraft:{name}") for name in ("torch", "oak_sign", "oak_hanging_sign", "stone", "wall_torch")],
                         ["minecraft:wall_torch", "minecraft:oak_wall_sign", "minecraft:oak_wall_hanging_sign", None, None])

    def test_which_swaps_keep_a_circuit_working(self) -> None:
        def works(a: str, b: str, piston: bool = False) -> bool:
            return stays_working(self.blocks, f"minecraft:{a}", f"minecraft:{b}", piston)
        self.assertTrue(works("stone", "oak_log[axis=y]") and works("oak_stairs", "brick_stairs"))
        self.assertFalse(works("stone", "gold_block", piston=True) or works("stone", "glass") or works("oak_button", "stone_button"))

    def test_a_block_may_be_set_differently_but_is_then_untested(self) -> None:
        for old, new in (("repeater[delay=1,facing=north,locked=false,powered=false]", "repeater[delay=4,facing=north,locked=false,powered=false]"),
                         ("oak_stairs[facing=north,half=top,shape=straight,waterlogged=false]", "oak_stairs[facing=north,half=top,shape=straight,waterlogged=true]"),
                         ("oak_door[facing=north,half=upper,hinge=left,open=false,powered=false]", "oak_door[facing=north,half=upper,hinge=left,open=true,powered=false]")):
            self.blocks.check(f"minecraft:{new}", f"minecraft:{old}")
            self.assertFalse(stays_working(self.blocks, f"minecraft:{old}", f"minecraft:{new}", False), new)
        for old, new in (("oak_stairs[waterlogged=false]", "oak_stairs[waterlogged=maybe]"), ("stone", "stone[waterlogged=true]"), ("repeater[delay=1]", "repeater[delay=9]")):
            with self.assertRaises(ValueError):
                self.blocks.check(f"minecraft:{new}", f"minecraft:{old}")

    def test_water_stays_where_the_new_shape_can_hold_it(self) -> None:
        wet = "minecraft:oak_stairs[facing=north,half=top,shape=straight,waterlogged=true]"
        self.blocks.check("minecraft:oak_slab[type=bottom,waterlogged=true]", wet)
        for new, old in (("oak_slab[type=bottom,waterlogged=maybe]", wet), ("barrel[facing=north,waterlogged=true]", wet),
                         ("oak_slab[type=bottom,waterlogged=true]", "minecraft:stone")):
            with self.assertRaises(ValueError):
                self.blocks.check(f"minecraft:{new}", old)

    def test_contents_move_within_a_family_only(self) -> None:
        names = ["minecraft:chest[facing=north,type=single,waterlogged=false]", "minecraft:furnace[facing=north,lit=false]"]
        entities = nbtlib.List[nbtlib.Compound]([nbtlib.Compound({"Id": nbtlib.String(parse_state(name)[0]), "Pos": nbtlib.IntArray([x, 0, 0])}) for x, name in enumerate(names)])
        root = build_schem(np.array([[[0, 1]]], dtype=np.int64), names, entities, data_version=4556, name="t", author="", created_by="test")
        swap_cells(root, [("minecraft:trapped_chest[facing=north,type=single,waterlogged=false]", [0]), ("minecraft:stone", [1])], self.blocks)
        self.assertEqual([(str(e["Id"]), list(e["Pos"])) for e in root["BlockEntities"]], [("minecraft:trapped_chest", [0, 0, 0])])


if __name__ == "__main__":
    unittest.main()
