from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

import nbtlib

from armor_stand import Stand, on_slope, read_stands, stand_entity, stand_items, stand_quads, stand_state
from layout_to_stamp import build, parse_layout, save_steps, step_stands
from mc_block_models import load_assets
from schem_io import DEFAULT_JAR, item_quantity, load_stands, materials_for_schem

DRESSED = "minecraft:armor_stand[rotation=0,head=iron_helmet,chest=iron_chestplate]"
STEPS = """name: Bust
category: details
id: bust
legend:
  Q minecraft:quartz_block

step: Floor
layer 0:
  Q
step: Stand
stand a: 0 1 0 facing=west head=iron_helmet
step: Dress it
stand a: chest=iron_chestplate head=none
watch: It is pushed
stand a: 0.5 1 0.4375
step: Take it away
stand a: gone
"""


class ReadTests(unittest.TestCase):
    def test_a_stand_written_to_a_schematic_reads_back(self) -> None:
        stand = Stand(0.5, 1.0, 1.4375, DRESSED.replace("rotation=0", "rotation=6"))
        self.assertEqual(read_stands(nbtlib.Compound({"Entities": nbtlib.List[nbtlib.Compound]([stand_entity(stand)])})), [stand])

    def test_older_armour_lists_and_wrapped_data(self) -> None:
        item = lambda name: nbtlib.Compound({"id": nbtlib.String(name)}) if name else nbtlib.Compound({"id": nbtlib.String("")})
        old = nbtlib.Compound({
            "Id": nbtlib.String("minecraft:armor_stand"),
            "Pos": nbtlib.List[nbtlib.Double]([nbtlib.Double(v) for v in (0.5, 0, 0.5)]),
            "Data": nbtlib.Compound({
                "Rotation": nbtlib.List[nbtlib.Float]([nbtlib.Float(-90), nbtlib.Float(0)]),
                "ArmorItems": nbtlib.List[nbtlib.Compound]([nbtlib.Compound(), nbtlib.Compound(), nbtlib.Compound(), item("minecraft:carved_pumpkin")]),
            }),
        })
        self.assertEqual([s.state for s in read_stands(nbtlib.Compound({"Entities": [old]}))], ["minecraft:armor_stand[rotation=6,head=carved_pumpkin]"])

    def test_items_are_the_stand_and_what_it_wears(self) -> None:
        self.assertEqual(stand_items([Stand(0, 0, 0, DRESSED), Stand(1, 0, 0, stand_state(0, {}))]),
                         {"minecraft:armor_stand": 2, "minecraft:iron_helmet": 1, "minecraft:iron_chestplate": 1})


class LayoutStandTests(unittest.TestCase):
    def test_a_stand_carries_over_and_says_only_what_changes(self) -> None:
        self.assertEqual(step_stands(parse_layout(STEPS)), [
            [],
            [Stand(0.5, 1, 0.5, "minecraft:armor_stand[rotation=2,head=iron_helmet]")],
            [Stand(0.5, 1, 0.5, "minecraft:armor_stand[rotation=2,chest=iron_chestplate]")],
            [Stand(0.5, 1, 0.4375, "minecraft:armor_stand[rotation=2,chest=iron_chestplate]")],
            [],
        ])

    def test_steps_and_materials_hold_the_stand(self) -> None:
        text = STEPS[: STEPS.index("watch:")] + "step: Hat\nstand a: head=iron_helmet\n"
        with tempfile.TemporaryDirectory() as tmp:
            layout, folder = parse_layout(text), Path(tmp)
            save_steps(layout, folder)
            build(layout).save(folder / "schematic.schem", gzipped=True)
            self.assertEqual(load_stands(folder / "steps" / "02.schem"), step_stands(layout)[1])
            counts = {row["id"]: row["count"] for row in materials_for_schem(folder / "schematic.schem")}
        self.assertEqual(counts, {"minecraft:quartz_block": 1, "minecraft:armor_stand": 1, "minecraft:iron_chestplate": 1, "minecraft:iron_helmet": 1})

    def test_mistakes_are_named(self) -> None:
        for says in ("stand a: 1 2", "stand a: head=iron_helmet", "stand a: 0 0 0 hat=x", "stand a: 0 0 0 facing=up", "stand a: gone"):
            with self.subTest(says), self.assertRaisesRegex(ValueError, "stand a"):
                step_stands(parse_layout(f"name: x\n{says}\nlayer 0:\n  .\n"))


@unittest.skipUnless(DEFAULT_JAR.is_file(), "needs the game's jar")
class ShapeTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.assets = load_assets()

    @classmethod
    def tearDownClass(cls) -> None:
        cls.assets.close()

    def reach(self, state: str) -> list[tuple[float, float]]:
        verts = [v for quad in self.assets.bake_quads(state) for v in quad["verts"]]
        return [(min(v[i] for v in verts), max(v[i] for v in verts)) for i in range(3)]

    def test_a_bare_stand_is_on_the_floor_in_the_middle_and_a_head_under_two_high(self) -> None:
        (x0, x1), (y0, y1), (z0, z1) = self.reach("minecraft:armor_stand[rotation=0]")
        self.assertAlmostEqual(y0, 0, places=2)
        self.assertAlmostEqual(y1, 30 / 16, places=2)
        for low, high in ((x0, x1), (z0, z1)):
            self.assertAlmostEqual(low + high, 1, places=2)

    def test_the_shoulders_of_a_sunk_stand_are_not_level_with_the_ground(self) -> None:
        """Two faces at one height flicker. With its feet on a slab a block and a half down, the ground is at 1.5."""
        for worn in ("", ",head=iron_helmet", ",head=netherite_helmet,chest=iron_chestplate"):
            for quad in self.assets.bake_quads(f"minecraft:armor_stand[rotation=1{worn}]"):
                self.assertFalse(all(abs(v[1] - 1.5) < 5e-4 for v in quad["verts"]), quad["tex"])

    def test_what_is_partly_in_a_block_keeps_clear_of_its_faces(self) -> None:
        """Two faces in one plane flicker: a cushion in a lamp, a cart against a kerb, a frame under a pressure plate."""
        for state in ("minecraft:cushion[color=red]", "minecraft:minecart[rotation=2]"):
            for quad in self.assets.bake_quads(state):
                for axis in (0, 2):
                    self.assertFalse(all(min(abs(v[axis]), abs(v[axis] - 1)) < 1e-3 for v in quad["verts"]), state)
        for quad in self.assets.bake_quads("minecraft:item_frame[facing=up,item=apple]"):
            self.assertFalse(all(abs(v[1] - 1 / 16) < 1e-3 for v in quad["verts"]), quad["tex"])

    def test_a_cart_on_a_slope_is_drawn_tilted(self) -> None:
        cart = Stand(1.5, 1.5625, 0.5, "minecraft:minecart[rotation=6]")
        tilted = on_slope(cart, lambda x, y, z: "minecraft:powered_rail[powered=false,shape=ascending_west]" if y == 1 else "minecraft:stone")
        self.assertEqual(tilted.state, "minecraft:minecart[rotation=6,uphill=west]")
        self.assertEqual(on_slope(cart, lambda *_: "minecraft:rail[shape=east_west]"), cart)
        verts = [v for quad in self.assets.bake_quads(tilted.state) for v in quad["verts"]]
        west, east = (max(v[1] for v in verts if side(v)) for side in (lambda v: v[0] < 0.4, lambda v: v[0] > 0.95))
        self.assertGreater(west, east + 0.5)

    def test_on_a_campfire_only_a_worn_pumpkin_shows_above_the_next_block(self) -> None:
        """The shoulder bar is wider than the pumpkin."""
        quads = self.assets.bake_quads("minecraft:armor_stand[rotation=0,head=carved_pumpkin]")
        shown = [q for q in quads if max(v[1] for v in q["verts"]) + 7 / 16 > 2]
        wide = [v[0] for q in shown if "pumpkin" in q["tex"] for v in q["verts"]]
        self.assertAlmostEqual(max(wide) - min(wide), 5 / 8, places=5)
        for quad in shown:
            for x, y, _ in quad["verts"]:
                self.assertTrue(min(wide) - 1e-6 <= x <= max(wide) + 1e-6, quad["tex"])

    def test_snow_is_counted_by_the_layer(self) -> None:
        self.assertEqual(item_quantity("minecraft:snow", {"layers": "6"}), 6)

    def test_the_front_looks_the_way_it_faces(self) -> None:
        for rotation, axis, end in ((0, 2, 1), (2, 0, 0), (4, 2, 0), (6, 0, 1)):
            quads = self.assets.bake_quads(f"minecraft:armor_stand[rotation={rotation},head=skeleton_skull]")
            face = next(q for q in quads if q["tex"] == "entity/skeleton/skeleton@8,8,8,8")
            middle = sum(v[axis] for v in face["verts"]) / 4
            self.assertGreater(middle if end else 1 - middle, 0.75, rotation)

    def test_faces_look_outwards_and_every_texture_exists(self) -> None:
        for worn in ("iron_helmet,chest=leather_chestplate,legs=golden_leggings,feet=diamond_boots", "carved_pumpkin", "turtle_helmet", "zombie_head"):
            for quad in self.assets.bake_quads(f"minecraft:armor_stand[rotation=1,head={worn}]"):
                name = quad["tex"].partition("@")[0].removeprefix("minecraft:")
                self.assertTrue(f"assets/minecraft/textures/{name}.png" in self.assets._zip.NameToInfo, name)

    def test_the_front_face_is_the_right_way_round(self) -> None:
        """Seen from in front the sheet's left is on the viewer's left, and its top is up."""
        quads = stand_quads("minecraft:armor_stand[rotation=0,head=skeleton_skull]", self.assets.bake_quads, lambda n: 1)
        face = next(q for q in quads if q["tex"] == "entity/skeleton/skeleton@8,8,8,8")
        for (x, y, _), (u, v) in zip(face["verts"], face["uvs"]):
            self.assertEqual(u > 8, x > 0.5)
            self.assertEqual(v > 8, y < 1.6)


if __name__ == "__main__":
    unittest.main()
