#!/usr/bin/env python3
"""Raw resources: which recipe each item gets, from the game's own."""
from __future__ import annotations

import unittest

from mc_block_models import DEFAULT_JAR
from recipes import GATHERED, recipe_items, recipe_payload


@unittest.skipUnless(DEFAULT_JAR.is_file(), "needs the game's jar")
class RecipesTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.payload = recipe_payload(DEFAULT_JAR)
        cls.made = cls.payload["made"]

    def gathered(self, item: str, path: tuple[str, ...] = ()) -> set[str]:
        self.assertNotIn(item, path, "a recipe goes in a circle")
        if item not in self.made:
            return {item}
        return {raw for part in self.made[item][2] for raw in self.gathered(part, (*path, item))}

    def test_every_recipe_ends_in_things_to_gather(self) -> None:
        for item in self.made:
            self.gathered(item)

    def test_wood_goes_back_to_its_log(self) -> None:
        for item in ("oak_stairs", "oak_fence", "oak_door", "oak_slab", "stripped_oak_wood"):
            self.assertIn("oak_log", self.gathered(item))
        self.assertEqual(self.made["oak_stairs"], [4, "craft", {"oak_planks": 6}])

    def test_stone_is_cut_where_that_wastes_less(self) -> None:
        self.assertEqual(self.made["stone_brick_stairs"], [1, "cut", {"stone": 1}])
        self.assertEqual(self.made["stone"], [1, "smelt", {"cobblestone": 1}])

    def test_what_is_found_is_not_made(self) -> None:
        self.assertFalse(GATHERED & self.made.keys())
        self.assertEqual(self.gathered("iron_bars"), {"iron_ingot"})
        self.assertEqual(self.gathered("black_wool"), {"white_wool", "ink_sac"})

    def test_blocks_changed_in_the_world(self) -> None:
        self.assertEqual(self.made["stripped_oak_log"], [1, "treat", {"oak_log": 1}])
        self.assertEqual(self.gathered("oxidized_cut_copper"), {"copper_ingot"})
        self.assertEqual(self.made["cyan_concrete"][1], "treat")

    def test_blocks_that_are_no_item(self) -> None:
        self.assertEqual(self.made["potted_fern"][2], {"flower_pot": 1, "fern": 1})
        self.assertEqual(self.made["potted_azalea_bush"][2], {"flower_pot": 1, "azalea": 1})
        self.assertEqual(self.gathered("chain"), {"iron_ingot"})
        self.assertEqual(self.gathered("redstone_wire"), {"redstone"})

    def test_any_wood_is_left_open(self) -> None:
        self.assertIn("#planks", self.gathered("chest"))
        self.assertEqual(self.payload["woods"]["crimson"]["#log"], "crimson_stem")

    def test_pictures_are_for_real_items(self) -> None:
        items = recipe_items(self.payload)
        self.assertTrue({"minecraft:iron_ingot", "minecraft:oak_log"} <= items)
        self.assertFalse([item for item in items if "#" in item])


if __name__ == "__main__":
    unittest.main()
