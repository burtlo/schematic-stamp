#!/usr/bin/env python3
"""Tests for inventory item-icon rendering."""
from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from PIL import Image

from export_web_assets import collect_icon_ids
from item_icons import (
    DEFAULT_GUI_ROTATION,
    adjust_gui_rotation,
    collect_item_ids_from_catalog,
    collect_item_ids_from_library,
    extract_item_model,
    gui_projection_frame,
    load_ingame_icons,
    pack_item_icons,
    read_gui_rotation,
    render_generated,
    render_gui_icon,
    render_item_icon,
    unpack_color,
)
from mc_block_models import DEFAULT_JAR, MinecraftAssets, missing_texture


class ItemIconUnitTests(unittest.TestCase):
    def test_adjust_gui_rotation_turns_stairs_and_cubes(self) -> None:
        self.assertEqual(adjust_gui_rotation("minecraft:block/jungle_stairs", (30.0, 135.0, 0.0)), (30.0, 135.0, 0.0))
        self.assertEqual(adjust_gui_rotation("minecraft:block/oak_planks", (30.0, 225.0, 0.0)), (30.0, 225.0, 0.0))
        self.assertEqual(adjust_gui_rotation("minecraft:block/spruce_fence_inventory", (30.0, 135.0, 0.0)), (30.0, 135.0, 0.0))

    def test_unpack_signed_minecraft_color(self) -> None:
        r, g, b = unpack_color(-12012264)
        self.assertGreater(g, r)
        self.assertGreater(g, b)

    def test_extract_model_uses_select_fallback(self) -> None:
        model, tints = extract_item_model(
            {
                "model": {
                    "type": "minecraft:select",
                    "fallback": {
                        "type": "minecraft:model",
                        "model": "minecraft:item/chest",
                    },
                }
            }
        )
        self.assertEqual(model, "minecraft:item/chest")
        self.assertEqual(tints, [])

    def test_extract_model_reads_constant_tint(self) -> None:
        model, tints = extract_item_model(
            {
                "type": "minecraft:model",
                "model": "minecraft:block/oak_leaves",
                "tints": [{"type": "minecraft:constant", "value": 0xFF00FF}],
            }
        )
        self.assertEqual(model, "minecraft:block/oak_leaves")
        self.assertEqual(tints[0][0], 1.0)
        self.assertEqual(tints[0][2], 1.0)

    def test_generated_layer_is_the_item_sprite(self) -> None:
        class FakeAssets:
            def load_texture(self, tex_id: str) -> Image.Image:
                color = (10, 80, 200, 255) if tex_id == "item/oak_door" else (255, 0, 0, 255)
                return Image.new("RGBA", (16, 16), color)

        icon = render_generated(FakeAssets(), {"layer0": "item/oak_door"}, [], 32)  # type: ignore[arg-type]
        self.assertEqual(icon.size, (32, 32))
        self.assertEqual(icon.getpixel((8, 8))[:3], (10, 80, 200))

    def test_gui_frame_is_the_unit_cube_not_the_mesh(self) -> None:
        minx, miny, maxy, span = gui_projection_frame(DEFAULT_GUI_ROTATION)
        self.assertGreater(span, 0)
        self.assertGreater(maxy, miny)
        self.assertLess(minx, 0)

    def test_gui_icon_draws_opaque_pixels(self) -> None:
        class FakeAssets:
            def load_texture(self, tex_id: str) -> Image.Image:
                return Image.new("RGBA", (16, 16), (40, 180, 70, 255))

        verts = [(0, 0, 0), (1, 0, 0), (1, 1, 0), (0, 1, 0)]
        uvs = [(0, 16), (16, 16), (16, 0), (0, 0)]
        quads = [{"tex": "block/oak_planks", "verts": verts, "uvs": uvs, "shade": 1.0, "tint": (1, 1, 1)}]
        icon = render_gui_icon(quads, FakeAssets(), 16)  # type: ignore[arg-type]
        opaque = sum(1 for px in icon.getdata() if px[3] > 16)
        self.assertGreater(opaque, 20)
        self.assertNotEqual(icon.getpixel((8, 8))[:3], (246, 0, 246))

    def test_pack_item_icons_assigns_grid_cells(self) -> None:
        icons = {
            "minecraft:barrel": Image.new("RGBA", (32, 32), (1, 2, 3, 255)),
            "minecraft:oak_planks": Image.new("RGBA", (32, 32), (4, 5, 6, 255)),
        }
        atlas, positions = pack_item_icons(icons, 32)
        self.assertEqual(atlas.size[0] % 32, 0)
        self.assertEqual(set(positions), set(icons))
        x, y = positions["minecraft:barrel"]
        self.assertEqual(atlas.getpixel((x, y))[:3], (1, 2, 3))

    def test_collect_item_ids_from_catalog(self) -> None:
        with tempfile.TemporaryDirectory() as raw:
            path = Path(raw) / "catalog.json"
            path.write_text(
                json.dumps(
                    {
                        "stamps": [
                            {"materials": [{"id": "minecraft:oak_planks"}, {"id": "minecraft:barrel"}]},
                            {"materials": [{"id": "minecraft:oak_planks"}]},
                        ]
                    }
                ),
                encoding="utf-8",
            )
            self.assertEqual(
                collect_item_ids_from_catalog(path),
                ["minecraft:barrel", "minecraft:oak_planks"],
            )

    def test_collect_item_ids_from_library(self) -> None:
        with tempfile.TemporaryDirectory() as raw:
            for cat, stamp, ids in (
                ("boats", "a", ["minecraft:oak_planks", "minecraft:barrel"]),
                ("japanese_houses", "b", ["minecraft:packed_mud", "minecraft:oak_planks"]),
            ):
                folder = Path(raw) / cat / stamp
                folder.mkdir(parents=True)
                (folder / "materials.json").write_text(
                    json.dumps({"items": [{"id": i, "count": 1, "name": i} for i in ids]}),
                    encoding="utf-8",
                )
            self.assertEqual(
                collect_item_ids_from_library(Path(raw)),
                ["minecraft:barrel", "minecraft:oak_planks", "minecraft:packed_mud"],
            )

    def test_blocks_that_are_never_bought_get_an_icon_too(self) -> None:
        with tempfile.TemporaryDirectory() as raw:
            folder = Path(raw) / "boats" / "a"
            folder.mkdir(parents=True)
            (folder / "materials.json").write_text(
                json.dumps({"items": [{"id": "minecraft:water_bucket", "count": 1, "name": "Water Bucket"}]}),
                encoding="utf-8",
            )
            states = ["minecraft:air", "minecraft:water[level=0]", "minecraft:water[level=8]", "minecraft:tripwire[powered=false]"]
            self.assertEqual(
                collect_icon_ids(Path(raw), states),
                ["minecraft:string", "minecraft:water", "minecraft:water_bucket"],
            )

    def test_load_ingame_icons_reads_manifest(self) -> None:
        with tempfile.TemporaryDirectory() as raw:
            root = Path(raw)
            png = root / "minecraft" / "oak_stairs.png"
            png.parent.mkdir()
            Image.new("RGBA", (64, 64), (10, 20, 30, 255)).save(png)
            (root / "manifest.json").write_text(
                json.dumps({"icons": {"minecraft:oak_stairs": "minecraft/oak_stairs.png"}}),
                encoding="utf-8",
            )
            icons = load_ingame_icons(root)
            self.assertEqual(set(icons), {"minecraft:oak_stairs"})
            self.assertEqual(icons["minecraft:oak_stairs"].getpixel((0, 0))[:3], (10, 20, 30))


@unittest.skipUnless(DEFAULT_JAR.is_file(), "Minecraft 26.2 jar not installed")
class ItemIconJarTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.assets = MinecraftAssets(DEFAULT_JAR)

    @classmethod
    def tearDownClass(cls) -> None:
        cls.assets.close()

    def test_blocks_without_an_item_do_not_get_the_missing_texture(self) -> None:
        missing = {(248, 0, 248), (255, 0, 255), missing_texture().convert("RGB").getpixel((0, 0))} - {(0, 0, 0)}
        for block in ("fire", "soul_fire", "water", "lava"):
            with self.subTest(block=block):
                icon = render_item_icon(self.assets, f"minecraft:{block}")
                colors = {pixel[:3] for pixel in icon.getdata() if pixel[3]}
                self.assertGreater(len(colors), 3)
                self.assertFalse(colors & missing)

    def test_a_shield_and_a_compass_are_drawn(self) -> None:
        magenta = missing_texture().getpixel((0, 0))[:3]
        for item in ("shield", "compass"):
            with self.subTest(item=item):
                pixels = list(render_item_icon(self.assets, f"minecraft:{item}").convert("RGBA").getdata())
                self.assertGreater(sum(1 for pixel in pixels if pixel[3]), 100)
                self.assertFalse([pixel for pixel in pixels if pixel[3] and pixel[:3] == magenta])

    def test_stairs_use_inventory_gui_angle(self) -> None:
        from item_icons import render_item_icon

        rotation = read_gui_rotation(self.assets, "minecraft:block/jungle_stairs")
        self.assertEqual(rotation, (30.0, 135.0, 0.0))
        icon = render_item_icon(self.assets, "minecraft:jungle_stairs", 32)
        pixels = [p for p in icon.getdata() if p[3] > 16]
        brightness = [(p[0] + p[1] + p[2]) / 3 for p in pixels]
        self.assertGreater(len(pixels), 100)
        self.assertGreater(max(brightness) - min(brightness), 20)

    def test_oak_planks_use_block_gui_angle(self) -> None:
        rotation = read_gui_rotation(self.assets, "minecraft:block/oak_planks")
        self.assertEqual(rotation, (30.0, 225.0, 0.0))

    def test_oak_door_uses_item_sprite_not_missing(self) -> None:
        from item_icons import render_item_icon

        icon = render_item_icon(self.assets, "minecraft:oak_door", 32)
        missing = missing_texture().resize((32, 32), Image.Resampling.NEAREST)
        self.assertNotEqual(icon.getpixel((16, 16))[:3], missing.getpixel((16, 16))[:3])

    def test_oak_planks_inventory_cube_is_not_missing(self) -> None:
        from item_icons import render_item_icon

        icon = render_item_icon(self.assets, "minecraft:oak_planks", 32)
        opaque = sum(1 for px in icon.getdata() if px[3] > 16)
        self.assertGreater(opaque, 100)
        self.assertNotEqual(icon.getpixel((16, 16))[:3], (246, 0, 246))

    def test_stairs_and_trapdoor_share_cube_inventory_scale(self) -> None:
        from item_icons import render_item_icon

        planks = render_item_icon(self.assets, "minecraft:oak_planks", 32)
        stairs = render_item_icon(self.assets, "minecraft:oak_stairs", 32)
        trapdoor = render_item_icon(self.assets, "minecraft:oak_trapdoor", 32)
        planks_n = sum(1 for px in planks.getdata() if px[3] > 16)
        stairs_n = sum(1 for px in stairs.getdata() if px[3] > 16)
        planks_box = _opaque_bbox(planks)
        trap_box = _opaque_bbox(trapdoor)
        self.assertLess(stairs_n, planks_n * 0.92)
        self.assertLess(abs((trap_box[2] - trap_box[0]) - (planks_box[2] - planks_box[0])), 6)
        self.assertLess(trap_box[3] - trap_box[1], (planks_box[3] - planks_box[1]) * 0.55)
        trap_cx = (trap_box[0] + trap_box[2]) / 2
        trap_cy = (trap_box[1] + trap_box[3]) / 2
        self.assertAlmostEqual(trap_cx, 15.5, delta=4)
        self.assertAlmostEqual(trap_cy, 15.5, delta=4)


def _opaque_bbox(icon: Image.Image, alpha: int = 16) -> tuple[int, int, int, int]:
    xs: list[int] = []
    ys: list[int] = []
    width, height = icon.size
    for y in range(height):
        for x in range(width):
            if icon.getpixel((x, y))[3] > alpha:
                xs.append(x)
                ys.append(y)
    return min(xs), min(ys), max(xs), max(ys)



@unittest.skipUnless(DEFAULT_JAR.is_file(), "Minecraft jar not installed")
class PlacedFromIconTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.assets = MinecraftAssets(DEFAULT_JAR)

    @classmethod
    def tearDownClass(cls) -> None:
        cls.assets.close()

    def _pink_share(self, im: Image.Image) -> float:
        px = [p for p in im.convert("RGBA").getdata() if p[3] > 0]
        pink = [p for p in px if p[0] > 200 and p[2] > 200 and p[1] < 60]
        return len(pink) / max(1, len(px))

    def test_blocks_without_an_item_show_what_they_are_placed_from(self) -> None:
        from item_icons import render_item_icon

        for block in ("minecraft:carrots", "minecraft:pitcher_crop", "minecraft:cave_vines", "minecraft:redstone_wire", "minecraft:chain"):
            self.assertLess(self._pink_share(render_item_icon(self.assets, block)), 0.05, block)

    def test_renamed_chain_bakes_its_model(self) -> None:
        texes = {quad["tex"] for quad in self.assets.bake_quads("minecraft:chain[axis=y,waterlogged=false]")}
        self.assertNotIn("block/missing", texes)
        self.assertTrue(texes)

if __name__ == "__main__":
    unittest.main()
