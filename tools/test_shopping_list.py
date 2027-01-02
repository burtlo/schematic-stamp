#!/usr/bin/env python3
"""Tests for library-backed shopping guide paths."""
from __future__ import annotations

import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from shopping_list import (
    preview_href,
    stamp_name,
    stamp_rows,
    web_stamp_record,
    write_missing_materials,
    write_catalog_js,
    write_lists_html,
)


class ShoppingListTests(unittest.TestCase):
    def test_preview_href_is_relative_to_guides(self) -> None:
        with tempfile.TemporaryDirectory() as raw:
            root = Path(raw)
            guides = root / "guides"
            stamp = root / "library" / "boats" / "boats-bold-harvest-x254-z44"
            guides.mkdir()
            stamp.mkdir(parents=True)
            href = preview_href(guides, stamp)
            self.assertEqual(
                href,
                "../library/boats/boats-bold-harvest-x254-z44/preview_0.png",
            )
            self.assertEqual(
                preview_href(guides, stamp, 3),
                "../library/boats/boats-bold-harvest-x254-z44/preview_3.png",
            )

    def test_stamp_name_prefers_json(self) -> None:
        with tempfile.TemporaryDirectory() as raw:
            stamp = Path(raw) / "boats-bold-harvest-x254-z44"
            stamp.mkdir()
            (stamp / "stamp.json").write_text(
                json.dumps({"id": "boats-bold-harvest-x254-z44", "name": "Harvest Boat"}),
                encoding="utf-8",
            )
            self.assertEqual(stamp_name(stamp), "Harvest Boat")

    def test_stamp_rows_accepts_bare_list(self) -> None:
        with tempfile.TemporaryDirectory() as raw:
            stamp = Path(raw)
            (stamp / "materials.json").write_text(
                json.dumps([{"id": "minecraft:oak_planks", "count": 11, "name": "Oak Planks"}]),
                encoding="utf-8",
            )
            self.assertEqual(stamp_rows(stamp, Path("missing.jar")), [("Oak Planks", 11)])

    def test_missing_materials_are_written_and_existing_ones_kept(self) -> None:
        rows = [{"id": "minecraft:stone", "count": 3, "name": "Stone", "role": "any"}]
        with tempfile.TemporaryDirectory() as raw, \
                mock.patch("shopping_list.materials_for_schem", return_value=rows) as count:
            stamp = Path(raw)
            jar = Path("missing.jar")
            (stamp / "schematic.schem").touch()
            self.assertTrue(write_missing_materials(stamp, "redstone", jar))
            self.assertEqual(json.loads((stamp / "materials.json").read_text(encoding="utf-8")), {"items": rows})
            count.assert_called_once_with(stamp / "schematic.schem", jar, roles=True)
            (stamp / "materials.json").write_text('{"items": []}', encoding="utf-8")
            self.assertFalse(write_missing_materials(stamp, "redstone", jar))
            self.assertEqual((stamp / "materials.json").read_text(encoding="utf-8"), '{"items": []}')
            # The build was changed after its list was written.
            later = (stamp / "materials.json").stat().st_mtime + 5
            os.utime(stamp / "schematic.schem", (later, later))
            self.assertTrue(write_missing_materials(stamp, "redstone", jar))
            self.assertEqual(json.loads((stamp / "materials.json").read_text(encoding="utf-8")), {"items": rows})

    def test_lists_html_lists_categories(self) -> None:
        with tempfile.TemporaryDirectory() as raw:
            out = Path(raw) / "lists.html"
            write_lists_html(out, [("boats", 64), ("loads", 110)])
            text = out.read_text(encoding="utf-8")
            self.assertIn("href='boats.html'", text)
            self.assertIn("Loads", text)
            self.assertIn("(110)", text)
            self.assertIn("index.html", text)

    def test_catalog_js_splits_index_and_material_packs(self) -> None:
        with tempfile.TemporaryDirectory() as raw:
            out = Path(raw) / "catalog.js"
            write_catalog_js(
                out,
                ["boats"],
                [
                    {
                        "id": "boats-bold-harvest-x254-z44",
                        "category": "boats",
                        "name": "Harvest Boat",
                        "tags": ["boats"],
                        "size": "19×18×19",
                        "previews": [
                            "../library/boats/boats-bold-harvest-x254-z44/preview_0.png",
                            "../library/boats/boats-bold-harvest-x254-z44/preview_1.png",
                            "../library/boats/boats-bold-harvest-x254-z44/preview_2.png",
                            "../library/boats/boats-bold-harvest-x254-z44/preview_3.png",
                        ],
                        "schem": "../library/boats/boats-bold-harvest-x254-z44/schematic.schem",
                        "materials": [{"id": "minecraft:oak_planks", "name": "Oak Planks", "count": 11}],
                    }
                ],
            )
            text = out.read_text(encoding="utf-8")
            self.assertTrue(text.startswith("window.STAMP_CATALOG = "))
            self.assertIn("Harvest Boat", text)
            self.assertNotIn("Oak Planks", text)  # materials moved to the category pack
            self.assertNotIn("preview_3.png", text)  # derived from libraryBase in the page
            pack = (Path(raw) / "catalog" / "boats.js").read_text(encoding="utf-8")
            self.assertIn('["boats"]', pack)
            self.assertIn('"minecraft:oak_planks":"Oak Planks"', pack)
            self.assertIn('"boats-bold-harvest-x254-z44":[["minecraft:oak_planks",11]]', pack)

    def test_web_stamp_record_uses_library_urls(self) -> None:
        record = web_stamp_record(
            {
                "id": "boats-bold-harvest-x254-z44",
                "category": "boats",
                "name": "Harvest Boat",
                "previews": ["../library/boats/boats-bold-harvest-x254-z44/preview_0.png"],
                "schem": "../library/boats/boats-bold-harvest-x254-z44/schematic.schem",
            }
        )
        self.assertEqual(record["schem"], "/library/boats/boats-bold-harvest-x254-z44/schematic.schem")
        self.assertEqual(
            record["previews"][0],
            "/library/boats/boats-bold-harvest-x254-z44/preview_0.png",
        )



class ListViewDetailTests(unittest.TestCase):
    def test_summary_names_ports_then_first_sentence(self) -> None:
        import json, tempfile
        from shopping_list import stamp_summary
        with tempfile.TemporaryDirectory() as tmp:
            stamp = Path(tmp)
            (stamp / "stamp.json").write_text(json.dumps({
                "description": "Both inputs on lights the lamp. Second sentence is dropped.",
                "circuit": {"ports": [{"name": "A", "kind": "input"}, {"name": "B", "kind": "input"}, {"name": "Q", "kind": "output"}]},
            }), encoding="utf-8")
            self.assertEqual(stamp_summary(stamp), "A, B → Q · Both inputs on lights the lamp.")

    def test_details_only_in_the_web_index(self) -> None:
        from shopping_list import slim_record
        record = {"id": "x", "category": "boats", "name": "X", "size": "1×1×1", "summary": "s",
                  "materials": [{"name": "Oak Planks", "count": 9}, {"name": "Glass", "count": 2}]}
        self.assertNotIn("blocks", slim_record(record))
        detailed = slim_record(record, details=True)
        self.assertEqual((detailed["blocks"], detailed["main"], detailed["summary"]), (11, ["Oak Planks", "Glass"], "s"))
        self.assertEqual(detailed["kinds"], 2)

    def test_sort_facts_only_in_the_web_index(self) -> None:
        from shopping_list import slim_record
        record = {"id": "x", "category": "boats", "name": "X", "size": "9×9×9", "fit": [2, 1, 3], "added": 1700000000,
                  "materials": [{"name": "Oak Planks", "count": 6}]}
        self.assertNotIn("fit", slim_record(record))
        detailed = slim_record(record, details=True)
        self.assertEqual((detailed["fit"], detailed["added"]), ([2, 1, 3], 1700000000))

    def test_footprint_ignores_air_and_the_display_floor(self) -> None:
        from array import array
        from shopping_list import build_footprint
        palette = {0: "minecraft:air", 1: "minecraft:oak_planks", 2: "minecraft:gray_wool"}
        width, height, length = 5, 3, 4
        cells = array("i", [0] * (width * height * length))
        cells[0 + 0 * width + 0 * width * length] = 2
        for x, y, z in ((1, 1, 1), (3, 2, 1), (2, 1, 2)):
            cells[x + z * width + y * width * length] = 1
        self.assertEqual(build_footprint(width, height, length, cells, palette), (3, 2, 2))
        row = {0: "minecraft:yellow_wool", 1: "minecraft:stone", 2: "minecraft:gray_concrete", 3: "minecraft:air"}
        self.assertEqual(build_footprint(4, 1, 1, [0, 1, 2, 3], row), (1, 1, 1))
        self.assertEqual(build_footprint(4, 1, 1, [0, 1, 2, 3], row, every_block=True), (3, 1, 1))

    def test_facts_only_in_the_web_index(self) -> None:
        from shopping_list import slim_record, stamp_facts
        with tempfile.TemporaryDirectory() as raw:
            stamp = Path(raw)
            (stamp / "stamp.json").write_text(json.dumps({"facts": [["Speed", "Fast"], ["bad"], ["Noise", "Silent"]]}), encoding="utf-8")
            facts = stamp_facts(stamp)
        self.assertEqual(facts, [["Speed", "Fast"], ["Noise", "Silent"]])
        record = {"id": "x", "category": "redstone", "name": "X", "size": "1×1×1", "facts": facts}
        self.assertNotIn("facts", slim_record(record))
        self.assertEqual(slim_record(record, details=True)["facts"], facts)

    def test_search_words_are_apart_from_the_tags(self) -> None:
        from shopping_list import slim_record, stamp_tags

        with tempfile.TemporaryDirectory() as raw:
            (Path(raw) / "stamp.json").write_text(json.dumps({"tags": ["details", "sofa"], "words": ["couch"]}), encoding="utf-8")
            self.assertEqual(stamp_tags(Path(raw)), ["details", "sofa"])
            record = {"id": "a", "category": "details", "name": "A", "size": "1×1×1", "tags": stamp_tags(Path(raw)), "words": stamp_tags(Path(raw), "words")}
        row = slim_record(record, details=True)
        self.assertEqual((row["tags"], row["words"]), (["sofa"], ["couch"]))
        self.assertNotIn("words", slim_record(record))

    def test_a_folder_name_is_a_tag_only_when_it_says_what_the_stamp_is(self) -> None:
        from shopping_list import slim_record

        circuit = {"id": "a", "category": "redstone", "name": "A", "size": "1×1×1", "tags": ["redstone", "clock"]}
        self.assertEqual(slim_record(circuit)["tags"], ["redstone", "clock"])
        self.assertEqual(slim_record({**circuit, "category": "others", "tags": ["others", "clock"]})["tags"], ["clock"])

    def test_blocks_index_follows_catalog_order(self) -> None:
        from shopping_list import write_blocks_json
        stamps = [
            {"id": "a", "materials": [{"id": "minecraft:glass", "name": "Glass", "count": 2},
                                      {"id": "minecraft:oak_planks", "name": "Oak Planks", "count": 9}]},
            {"id": "b", "materials": []},
            {"id": "c", "materials": [{"id": "minecraft:oak_planks", "name": "Oak Planks", "count": 1}]},
        ]
        with tempfile.TemporaryDirectory() as raw:
            out = Path(raw) / "blocks.json"
            write_blocks_json(out, stamps)
            data = json.loads(out.read_text(encoding="utf-8"))
        self.assertEqual(data["blocks"], [["minecraft:oak_planks", "Oak Planks"], ["minecraft:glass", "Glass"]])
        self.assertEqual(data["uses"], [[0, 1], [], [0]])

if __name__ == "__main__":
    unittest.main()
