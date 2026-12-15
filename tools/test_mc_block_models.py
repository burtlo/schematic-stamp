#!/usr/bin/env python3
"""Tests for entity-block preview stand-ins."""
from __future__ import annotations

import unittest

from mc_block_models import DEFAULT_JAR, FACE_NORMALS, MinecraftAssets, redstone_wire_color


@unittest.skipUnless(DEFAULT_JAR.is_file(), "Minecraft 26.2 jar not installed")
class McBlockModelTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.assets = MinecraftAssets(DEFAULT_JAR)

    @classmethod
    def tearDownClass(cls) -> None:
        cls.assets.close()

    def test_rotated_cube_culls_against_the_correct_neighbour(self) -> None:
        for block, flag in (("observer", "powered"), ("dropper", "triggered")):
            for facing in FACE_NORMALS:
                state = f"minecraft:{block}[facing={facing},{flag}=false]"
                with self.subTest(state=state):
                    quads = self.assets.bake_quads(state)
                    self.assertEqual({q["cull"] for q in quads}, set(FACE_NORMALS))
                    for quad in quads:
                        normal = FACE_NORMALS[quad["cull"]]
                        axis = next(i for i, value in enumerate(normal) if value)
                        for vertex in quad["verts"]:
                            self.assertAlmostEqual(vertex[axis], (normal[axis] + 1) / 2)

    def test_a_state_missing_a_property_uses_the_first_variant_that_fits(self) -> None:
        variants = {
            "facing=down,enabled=true": {"model": "block/unlocked"},
            "facing=down,enabled=false": {"model": "block/locked"},
            "facing=west,enabled=true": {"model": "block/west"},
        }
        self.assertEqual(self.assets._match_variants(variants, {"facing": "down"})[0]["model"], "block/unlocked")
        self.assertEqual(self.assets._match_variants(variants, {"facing": "down", "enabled": "false"})[0]["model"],
                         "block/locked")
        self.assertEqual(self.assets._match_variants(variants, {"facing": "up"}), [])

    def test_the_old_chain_name_uses_the_iron_chain_model(self) -> None:
        quads = self.assets.bake_quads("minecraft:chain[axis=y,waterlogged=false]")
        self.assertTrue(quads)
        self.assertEqual({q["tex"] for q in quads}, {"minecraft:block/iron_chain"})

    def test_rails_have_one_double_sided_surface(self) -> None:
        for block in ("rail", "powered_rail", "detector_rail", "activator_rail"):
            power = "" if block == "rail" else "powered=false,"
            for shape in ("north_south", "east_west", "ascending_north", "ascending_east"):
                state = f"minecraft:{block}[{power}shape={shape},waterlogged=false]"
                with self.subTest(state=state):
                    quads = self.assets.bake_quads(state)
                    self.assertEqual(len(quads), 1)
                    self.assertEqual(quads[0]["shade"], 1.0)

    def test_decorated_pot_uses_entity_texture(self) -> None:
        quads = self.assets.bake_quads(
            "minecraft:decorated_pot[cracked=false,facing=west,waterlogged=false]"
        )
        texes = {quad["tex"] for quad in quads}
        self.assertTrue(quads)
        self.assertNotIn("__missing__", texes)
        self.assertIn("entity/decorated_pot/decorated_pot_side", texes)
        self.assertIn("entity/decorated_pot/decorated_pot_base", texes)

    def test_chest_uses_entity_texture(self) -> None:
        quads = self.assets.bake_quads(
            "minecraft:chest[facing=north,type=single,waterlogged=false]"
        )
        texes = {quad["tex"] for quad in quads}
        self.assertNotIn("__missing__", texes)
        self.assertTrue(all(tex.startswith("entity/chest/normal@") for tex in texes))
        self.assertIn("entity/chest/normal@28,0,14,14", texes)
        for tex in texes:
            self._assert_real_texture(tex)

    def test_chest_turns_with_facing(self) -> None:
        def latch_z(facing: str) -> float:
            quads = self.assets.bake_quads(f"minecraft:chest[facing={facing},type=single,waterlogged=false]")
            latch = [q for q in quads if q["tex"].endswith("@1,1,2,4")]
            return min(p[2] for q in latch for p in q["verts"])

        self.assertLess(latch_z("north"), 1 / 16 + 1e-6)
        self.assertGreater(latch_z("south"), 14 / 16)

    def test_shulker_boxes_use_block_texture(self) -> None:
        plain = {q["tex"] for q in self.assets.bake_quads("minecraft:shulker_box[facing=up]")}
        purple = {q["tex"] for q in self.assets.bake_quads("minecraft:purple_shulker_box[facing=up]")}
        self.assertEqual(plain, {"block/shulker_box"})
        self.assertEqual(purple, {"block/purple_shulker_box"})
        self._assert_real_texture("block/shulker_box")

    def test_item_frame_lies_on_its_facing_side_with_item_icon(self) -> None:
        quads = self.assets.bake_quads("minecraft:item_frame[facing=up,item=nether_wart]")
        texes = {quad["tex"] for quad in quads}
        self.assertIn("item/nether_wart", texes)
        self.assertLessEqual(max(v[1] for q in quads for v in q["verts"]), 1 / 16 + 1e-6)
        for tex in texes:
            self._assert_real_texture(tex)
        empty = self.assets.bake_quads("minecraft:item_frame[facing=north]")
        self.assertFalse(any(q["tex"].startswith("item/") for q in empty))
        self.assertGreater(min(v[2] for q in empty for v in q["verts"]), 15 / 16 - 1e-6)

    def test_wall_lever_sits_on_the_block_it_hangs_from(self) -> None:
        east = self.assets.bake_quads("minecraft:lever[face=wall,facing=east,powered=false]")
        self.assertLess(min(v[0] for q in east for v in q["verts"]), 1e-6)
        self.assertLess(max(v[0] for q in east for v in q["verts"]), 0.75)
        north = self.assets.bake_quads("minecraft:lever[face=wall,facing=north,powered=false]")
        self.assertGreater(max(v[2] for q in north for v in q["verts"]), 1 - 1e-6)
        floor = self.assets.bake_quads("minecraft:lever[face=floor,facing=north,powered=false]")
        self.assertLess(min(v[1] for q in floor for v in q["verts"]), 1e-6)

    def test_large_chest_halves_meet_at_the_seam(self) -> None:
        xs = lambda state: [v[0] for q in self.assets.bake_quads(state) for v in q["verts"]]
        left = xs("minecraft:chest[facing=south,type=left,waterlogged=false]")
        right = xs("minecraft:chest[facing=south,type=right,waterlogged=false]")
        single = xs("minecraft:chest[facing=south,type=single,waterlogged=false]")
        self.assertLess(min(left), 1e-6)
        self.assertGreater(max(right), 1 - 1e-6)
        self.assertGreater(min(single), 0.05)

    def test_large_chest_halves_use_their_own_sheets_without_a_seam_face(self) -> None:
        for half in ("left", "right"):
            quads = self.assets.bake_quads(f"minecraft:chest[facing=north,type={half},waterlogged=false]")
            self.assertTrue(all(q["tex"].startswith(f"entity/chest/normal_{half}@") for q in quads[:8]), half)
            self.assertEqual(len(quads), 13)  # base and lid lose their inner side; the latch keeps 5 faces
            for quad in quads:
                self._assert_real_texture(quad["tex"])

    def test_copper_chests_use_their_sheet(self) -> None:
        from mc_block_models import chest_sheet_for
        self.assertEqual(chest_sheet_for("minecraft:waxed_weathered_copper_chest"), "entity/chest/copper_weathered")
        self.assertEqual(chest_sheet_for("minecraft:copper_chest"), "entity/chest/copper")
        self.assertIsNone(chest_sheet_for("minecraft:barrel"))

    def _assert_real_texture(self, tex_id: str) -> None:
        im = self.assets.load_texture(tex_id)
        self.assertNotEqual(im.getpixel((8, 8))[:3], (246, 0, 246), tex_id)

    def test_stained_glass_pane_uses_sprite_object(self) -> None:
        quads = self.assets.bake_quads(
            "minecraft:white_stained_glass_pane[east=false,north=false,south=true,waterlogged=false,west=true]"
        )
        texes = {quad["tex"] for quad in quads}
        self.assertTrue(quads)
        self.assertTrue(any("white_stained_glass" in tex for tex in texes))
        for tex in texes:
            self._assert_real_texture(tex)

    def test_heavy_core_resolves_unhashed_slot(self) -> None:
        quads = self.assets.bake_quads("minecraft:heavy_core[waterlogged=false]")
        texes = {quad["tex"] for quad in quads}
        self.assertTrue(any("heavy_core" in tex for tex in texes))
        for tex in texes:
            self._assert_real_texture(tex)

    def test_redstone_wire_uses_sprite_object(self) -> None:
        quads = self.assets.bake_quads(
            "minecraft:redstone_wire[east=none,north=none,power=0,south=none,west=none]"
        )
        texes = {quad["tex"] for quad in quads}
        self.assertTrue(any("redstone_dust" in tex for tex in texes))
        for tex in texes:
            self._assert_real_texture(tex)


    def test_unpowered_dust_is_dark_red_not_grass(self) -> None:
        assets = MinecraftAssets(DEFAULT_JAR)
        state = "minecraft:redstone_wire[east=side,north=none,power=0,south=none,west=side]"
        tints = {q["tint"] for q in assets.bake_quads(state) if q["tint"] != (1.0, 1.0, 1.0)}
        self.assertEqual(tints, {redstone_wire_color(state)})
        red, green, blue = redstone_wire_color(state)
        self.assertAlmostEqual(red, 0.3)
        self.assertEqual((green, blue), (0.0, 0.0))

if __name__ == "__main__":
    unittest.main()
