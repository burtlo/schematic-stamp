"""Unit tests for shapes and slim_games."""
from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import nbtlib
import numpy as np

from litematic_to_schem import build_schem
from shapes import group, outline, shape_with
from shopping_list import add_saved_stamp, replace_json
from slim_games import extras, move


class ShapeTests(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)

    def stamp(self, stamp_id: str, blocks: list[str], filled: int = 3, **info) -> Path:
        folder = self.root / "library/houses" / stamp_id
        folder.mkdir(parents=True)
        cells = np.zeros((2, 2, 4), dtype=np.int64)
        cells[0, 0, :filled] = [1, 2, 1, 2][:filled]
        build_schem(cells, ["minecraft:air", *blocks], nbtlib.List[nbtlib.Compound]([]), data_version=4556,
                    name="t", author="", created_by="test").save(folder / "schematic.schem", gzipped=True)
        (folder / "stamp.json").write_text(json.dumps({"id": stamp_id, **info}), encoding="utf-8")
        return folder

    def test_other_blocks_in_the_same_places_are_one_shape(self) -> None:
        oak = outline(self.stamp("a", ["minecraft:oak_planks", "minecraft:stone"], variant=1))
        birch = outline(self.stamp("b", ["minecraft:birch_planks", "minecraft:oak_stairs[facing=east]"], variant=2))
        longer = outline(self.stamp("c", ["minecraft:oak_planks", "minecraft:stone"], filled=4, variant=3))
        self.assertEqual(oak, birch)
        self.assertNotEqual(oak, longer)
        self.assertIsNone(outline(self.stamp("d", ["minecraft:oak_planks", "minecraft:stone"])))

    def test_groups_are_named_after_their_first_stamp_and_need_a_pack(self) -> None:
        self.assertEqual(group({
            ("houses", "h1"): ["x", True], ("houses", "h2"): ["x", True], ("houses", "h1--birch"): ["x", False],
            ("houses", "alone"): ["y", True], ("rings", "r1"): ["x", True],
            ("rings", "r--a"): ["z", False], ("rings", "r--b"): ["z", False], ("houses", "none"): None,
        }), {"h1": "h1", "h2": "h1", "h1--birch": "h1"})

    def test_a_saved_palette_joins_the_catalog_beside_its_build(self) -> None:
        planks = ["minecraft:oak_planks", "minecraft:stone"]
        first, last = self.stamp("a", planks, variant=1), self.stamp("b", planks, variant=2)
        saved = self.stamp("a--birch", ["minecraft:birch_planks", "minecraft:stone"], madeFrom="a", name="Birch")
        cut = self.stamp("a--cut", planks, filled=2, madeFrom="a")
        self.assertEqual(shape_with(saved, first, "a"), "a")
        self.assertEqual(shape_with(saved, first, None), "a")
        self.assertIsNone(shape_with(cut, first, "a"))
        self.assertIsNone(shape_with(saved, self.stamp("own", planks), None))
        for folder, wood in ((first, "oak"), (last, "oak"), (saved, "birch")):
            rows = [{"id": f"minecraft:{wood}_planks", "name": f"{wood.title()} Planks", "count": 2}]
            (folder / "materials.json").write_text(json.dumps({"items": rows}), encoding="utf-8")
        catalog = self.root / "catalog.json"
        catalog.write_text(json.dumps({"categories": ["houses"], "stamps": [{"id": i, "category": "houses"} for i in "ab"]}), encoding="utf-8")
        self.assertFalse(add_saved_stamp(saved, first, catalog))
        search = self.root / "blocks.json"
        search.write_text(json.dumps({"blocks": [["minecraft:oak_planks", "Oak Planks"]], "uses": [[0], [0]]}), encoding="utf-8")
        self.assertTrue(add_saved_stamp(saved, first, catalog))
        rows = json.loads(catalog.read_text(encoding="utf-8"))["stamps"]
        self.assertEqual([(row["id"], row.get("shape")) for row in rows], [("a", "a"), ("a--birch", "a"), ("b", None)])
        self.assertEqual(rows[1]["name"], "Birch")
        self.assertEqual(json.loads(search.read_text(encoding="utf-8")),
                         {"blocks": [["minecraft:oak_planks", "Oak Planks"], ["minecraft:birch_planks", "Birch Planks"]], "uses": [[0], [1], [0]]})
        self.assertFalse(add_saved_stamp(saved, first, catalog))

    def test_a_file_the_viewer_holds_open_is_written_all_the_same(self) -> None:
        path = self.root / "catalog.json"
        path.write_text("{}", encoding="utf-8")
        with mock.patch.object(Path, "replace", side_effect=PermissionError):
            replace_json(path, {"stamps": [1]})
        self.assertEqual(json.loads(path.read_text(encoding="utf-8")), {"stamps": [1]})
        self.assertFalse(path.with_suffix(".tmp").exists())

    def test_setting_aside_keeps_one_of_each_whatever_is_in_use_and_whatever_differs(self) -> None:
        game = self.root / "game"
        (game / "schematics/houses").mkdir(parents=True)
        (game / "config/buildprint/placements").mkdir(parents=True)
        for stamp_id in ("a", "b", "used", "edited"):
            folder = self.stamp(stamp_id, ["minecraft:oak_planks", "minecraft:stone"], variant=1)
            data = (folder / "schematic.schem").read_bytes() + (b"!" if stamp_id == "edited" else b"")
            (game / f"schematics/houses/{stamp_id}.schem").write_bytes(data)
        (game / "config/buildprint/placements/world.json").write_text('{"file": "C:\\\\x\\\\houses\\\\Used.schem"}', encoding="utf-8")
        stamps = [{"id": i, "category": "houses", "shape": "a"} for i in ("a", "b", "used", "edited")]
        files = extras(game, self.root / "library", stamps)
        self.assertEqual(files, [Path("houses/b.schem")])
        self.assertEqual(move(files, game / "schematics", game / "aside"), 1)
        self.assertEqual(sorted(p.stem for p in (game / "schematics/houses").iterdir()), ["a", "edited", "used"])
        self.assertEqual(move(files, game / "aside", game / "schematics"), 1)
        self.assertTrue((game / "schematics/houses/b.schem").is_file())


if __name__ == "__main__":
    unittest.main()
