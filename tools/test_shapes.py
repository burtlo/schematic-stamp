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
from shapes import almost, group, one_build, outline, packed, shape_with, shapes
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

    def build(self, category: str, stamp_id: str, cells: np.ndarray, blocks: list[str], **info) -> Path:
        folder = self.root / "library" / category / stamp_id
        folder.mkdir(parents=True)
        build_schem(cells, ["minecraft:air", *blocks], nbtlib.List[nbtlib.Compound]([]), data_version=4556,
                    name="t", author="", created_by="test").save(folder / "schematic.schem", gzipped=True)
        (folder / "stamp.json").write_text(json.dumps({"id": stamp_id, **info}), encoding="utf-8")
        return folder

    def test_stamps_named_after_their_plot_are_a_pack_wherever_they_stand_in_it(self) -> None:
        here, there = np.zeros((4, 6, 6), dtype=np.int64), np.zeros((4, 6, 6), dtype=np.int64)
        here[:2, 1:3, 1:4], there[:2, 3:5, 2:5] = 1, 1
        oak = outline(self.build("chests", "chests-mild-pebble-x296-z44", here, ["minecraft:oak_planks"]))
        birch = outline(self.build("chests", "chests-fuzzy-pebble-x296-z86", there, ["minecraft:birch_planks"]))
        self.assertEqual(oak, birch)
        self.assertTrue(oak[1])
        self.assertIsNone(outline(self.build("rings", "ring-one", here, ["minecraft:oak_planks"])))
        here[:] = 0
        here[0, 0, :2] = 1
        self.assertIsNone(outline(self.build("others", "a-x1-z1", here, ["minecraft:poppy"])))

    def test_loads_with_other_cargo_stay_apart(self) -> None:
        cells = np.ones((2, 3, 3), dtype=np.int64)
        cells[1] = 2
        one, wood, cargo = (outline(self.build("loads", f"loads-a-x1-z{i}", cells, blocks)) for i, blocks in enumerate((
            ["minecraft:oak_planks", "minecraft:pumpkin"], ["minecraft:birch_planks", "minecraft:pumpkin"],
            ["minecraft:oak_planks", "minecraft:diamond_ore"])))
        self.assertEqual(one, wood)
        self.assertNotEqual(one, cargo)

    def test_vines_do_not_make_a_house_another_build(self) -> None:
        bare = np.zeros((4, 6, 6), dtype=np.int64)
        bare[:, 1:5, 1:5] = 1
        grown = bare.copy()
        grown[2, 0, 2:4] = 2
        blocks = ["minecraft:stone", "minecraft:vine"]
        self.assertEqual(outline(self.build("some_houses", "h1", bare, blocks, variant=1)),
                         outline(self.build("some_houses", "h2", grown, blocks, variant=2)))
        self.assertNotEqual(outline(self.build("boats", "b-x1-z1", bare, blocks)), outline(self.build("boats", "b-x1-z2", grown, blocks)))

    def test_a_block_of_difference_joins_the_first_build_and_never_adds_up(self) -> None:
        whole = np.ones((10, 10, 10), dtype=np.int64)
        builds = {}
        for name, gone in (("a", 0), ("b", 2), ("c", 4), ("d", 40)):
            cells = whole.copy()
            cells[5, 5, 1:1 + min(gone, 8)] = 0
            if gone > 8:
                cells[5, 1:5, 1:9] = 0
            builds[name] = packed(self.build("chests", f"{name}-x1-z1", cells, ["minecraft:stone"]))
        self.assertEqual(almost(builds, (0.99, 2)), {"b": "a"})
        self.assertEqual(almost(builds, (0.9, 20)), {"b": "a", "c": "a"})

    def test_the_catalog_gets_one_group_for_builds_almost_alike(self) -> None:
        cells = np.ones((10, 10, 10), dtype=np.int64)
        self.build("chests", "c-x1-z1", cells, ["minecraft:stone"])
        cells[9, 9, 9] = 0
        self.build("chests", "d-x1-z2", cells, ["minecraft:dirt"])
        records = [{"category": "chests", "id": i} for i in ("c-x1-z1", "d-x1-z2")]
        with mock.patch("stamp_cache.CACHE_DIR", self.root / "cache"):
            for _ in range(2):
                self.assertEqual(shapes(self.root / "library", records), {"c-x1-z1": "c-x1-z1", "d-x1-z2": "c-x1-z1"})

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
        empty = [{**stamp, "version": "Empty"} if stamp["id"] == "b" else stamp for stamp in stamps]
        self.assertEqual(extras(game, self.root / "library", empty), [])
        self.assertEqual(move(files, game / "schematics", game / "aside"), 1)
        self.assertEqual(sorted(p.stem for p in (game / "schematics/houses").iterdir()), ["a", "edited", "used"])
        self.assertEqual(move(files, game / "aside", game / "schematics"), 1)
        self.assertTrue((game / "schematics/houses/b.schem").is_file())

    def test_versions_of_a_named_build_are_one(self):
        rows = [
            {"id": "a", "category": "houses", "build": "Porch House", "shape": "a"},
            {"id": "b", "category": "houses", "build": "Porch House", "shape": "b"},
            {"id": "saved", "category": "houses", "shape": "b"},
            {"id": "alone", "category": "houses", "build": "Porch House"},
            {"id": "c", "category": "huts", "build": "Porch House", "shape": "c"},
            {"id": "other", "category": "houses"},
        ]
        one_build(rows)
        self.assertEqual([row.get("shape") for row in rows], ["a", "a", "a", "a", "c", None])


if __name__ == "__main__":
    unittest.main()
