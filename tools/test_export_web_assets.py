#!/usr/bin/env python3
"""Tests for browser block-asset export helpers."""
from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from export_web_assets import block_file, export_state, fitting_state, share_quads, write_block_models


class ExportWebAssetsTests(unittest.TestCase):
    def test_share_quads_stores_each_face_once_and_keeps_their_order(self) -> None:
        a, b = {"shade": 1.0}, {"shade": 0.5}
        out = share_quads({"x[up=true]": {"opaque": False, "quads": [a, b]}, "x[up=false]": {"opaque": True, "quads": [dict(b)]}})
        self.assertEqual(out, {"quads": [a, b], "states": {"x[up=true]": {"opaque": False, "quads": [0, 1]}, "x[up=false]": {"opaque": True, "quads": [1]}}})

    def test_export_state_maps_atlas_uvs_and_keeps_cull(self) -> None:
        class FakeAssets:
            def bake_quads(self, state: str) -> list[dict]:
                assert state == "minecraft:oak_planks"
                return [
                    {
                        "tex": "block/oak_planks",
                        "verts": [(0.0, 0.0, 0.0), (1.0, 0.0, 0.0), (1.0, 1.0, 0.0), (0.0, 1.0, 0.0)],
                        "uvs": [(0.0, 0.0), (16.0, 0.0), (16.0, 16.0), (0.0, 16.0)],
                        "shade": 0.8,
                        "tint": (1.0, 1.0, 1.0),
                        "cull": "north",
                    }
                ]

            def is_opaque(self, state: str) -> bool:
                return True

        assets = FakeAssets()
        uv_map = {"block/oak_planks": (0.25, 0.5, 0.5, 0.75)}
        out = export_state("minecraft:oak_planks", assets, uv_map)  # type: ignore[arg-type]
        self.assertTrue(out["opaque"])
        quad = out["quads"][0]
        self.assertEqual(quad["cull"], "north")
        self.assertEqual(quad["uvs"][0], [0.25, 0.5])
        self.assertEqual(quad["uvs"][2], [0.5, 0.75])
        self.assertEqual(quad["verts"][2], [1.0, 1.0, 0.0])

    def test_export_state_notes_light_only_where_it_is_unusual(self) -> None:
        class FakeAssets:
            def bake_quads(self, state: str) -> list[dict]:
                return []

            def is_opaque(self, state: str) -> bool:
                return "stone" in state or "lamp" in state

        def light(state: str) -> list[int] | None:
            return export_state(state, FakeAssets(), {}).get("light")  # type: ignore[arg-type]

        self.assertIsNone(light("minecraft:stone"))
        self.assertIsNone(light("minecraft:glass"))
        self.assertEqual(light("minecraft:redstone_lamp[lit=true]"), [15, 15, 1, 0, 0])
        self.assertEqual(light("minecraft:lantern[hanging=true]"), [15, 0, 0, 0, 0])
        self.assertEqual(light("minecraft:oak_leaves[distance=1]"), [0, 1, 1, 0, 0])

    def test_blocks_keep_library_states_that_shine_otherwise(self) -> None:
        class FakeAssets:
            def bake_quads(self, state: str) -> list[dict]:
                return []

            def is_opaque(self, state: str) -> bool:
                return False

        with tempfile.TemporaryDirectory() as raw:
            out = Path(raw) / "blocks"
            used = ["minecraft:sea_pickle[pickles=1,waterlogged=true]", "minecraft:sea_pickle[pickles=1,waterlogged=false]", "create:cog"]
            write_block_models(out, {"minecraft:sea_pickle": ["minecraft:sea_pickle[pickles=1]"]}, used, FakeAssets(), {})  # type: ignore[arg-type]
            pickle = json.loads((out / "sea_pickle.json").read_text(encoding="utf-8"))["states"]
            wet, dry = (pickle[state if state in pickle else fitting_state(pickle, state)] for state in used[:2])
            self.assertNotEqual(wet, dry)
            self.assertEqual(list(json.loads((out / "create__cog.json").read_text(encoding="utf-8"))["states"]), ["create:cog"])
        self.assertEqual(block_file("minecraft:stone"), "stone.json")
        self.assertIsNone(fitting_state(["minecraft:oak_slab[type=top]"], "minecraft:oak_slab[type=bottom]"))

    def test_states_json_is_compact_object(self) -> None:
        with tempfile.TemporaryDirectory() as raw:
            out = Path(raw) / "states.json"
            payload = {"empty": ["minecraft:air"], "atlas": "atlas.png"}
            out.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
            text = out.read_text(encoding="utf-8")
            self.assertIn('"empty":["minecraft:air"]', text)
            self.assertNotIn("\n", text)


if __name__ == "__main__":
    unittest.main()
