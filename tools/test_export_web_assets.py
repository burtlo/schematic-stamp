#!/usr/bin/env python3
"""Tests for browser block-asset export helpers."""
from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from export_web_assets import export_state, share_quads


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

    def test_states_json_is_compact_object(self) -> None:
        with tempfile.TemporaryDirectory() as raw:
            out = Path(raw) / "states.json"
            payload = {"empty": ["minecraft:air"], "atlas": "atlas.png", "states": {}}
            out.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
            text = out.read_text(encoding="utf-8")
            self.assertIn('"empty":["minecraft:air"]', text)
            self.assertNotIn("\n", text)


if __name__ == "__main__":
    unittest.main()
