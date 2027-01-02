"""Changing what a stamp says from the viewer: python -m unittest discover -s tools -p "test_*.py"."""
import contextlib
import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import add_stamps
from extract_library import write_stamp_files
from litematic_to_schem import save_stamp


class GameFoldersTests(unittest.TestCase):
    """Whether the viewer offers to put stamps in the game."""

    def test_ready_only_with_a_schematics_folder(self) -> None:
        def ready(profiles: list[Path]) -> bool:
            said = io.StringIO()
            with mock.patch.object(add_stamps, "voice_profiles", return_value=profiles), \
                    mock.patch("sys.argv", ["add_stamps.py", "--game"]), contextlib.redirect_stdout(said):
                self.assertEqual(add_stamps.main(), 0)
            return json.loads(said.getvalue())["ready"]

        with tempfile.TemporaryDirectory() as tmp:
            game = Path(tmp)
            self.assertFalse(ready([]))
            self.assertFalse(ready([game]))
            (game / "schematics").mkdir()
            self.assertTrue(ready([game]))


class RenameTests(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.stamp = root / "library/houses/paper-1"
        self.stamp.mkdir(parents=True)
        (self.stamp / "schematic.schem").write_bytes(b"as built")
        self.info = {"id": "paper-1", "category": "houses", "name": "Paper Rocket 1", "description": "Tall", "nickname": "paper rocket", "variant": 1}
        (self.stamp / "stamp.json").write_text(json.dumps(self.info), encoding="utf-8")
        self.catalog = root / "web/public/catalog.json"
        self.catalog.parent.mkdir(parents=True)
        rows = [{"id": "paper-1", "category": "houses", "name": "Paper Rocket 1"}, {"id": "paper-1", "category": "boats", "name": "A boat"}]
        self.catalog.write_text(json.dumps({"categories": ["houses", "boats"], "stamps": rows}), encoding="utf-8")
        for name, value in dict(ROOT=root, LIB=root / "library", DIST=root / "web/dist").items():
            patch = mock.patch.object(add_stamps, name, value)
            patch.start()
            self.addCleanup(patch.stop)

    def rename(self, name: str, stamp: str = "paper-1") -> dict:
        return add_stamps.rename({"category": "houses", "id": stamp, "name": name})

    def read(self) -> dict:
        return json.loads((self.stamp / "stamp.json").read_text(encoding="utf-8"))

    def test_only_the_name_changes(self) -> None:
        self.assertEqual(self.rename("  Baker's \n house – é ")["name"], "Baker's house – é")
        self.assertEqual(self.read(), {**self.info, "name": "Baker's house – é", "renamed": True})
        self.assertEqual((self.stamp / "schematic.schem").read_bytes(), b"as built")
        self.assertEqual([row["name"] for row in json.loads(self.catalog.read_text(encoding="utf-8"))["stamps"]], ["Baker's house – é", "A boat"])
        self.assertEqual(sorted(p.name for p in self.stamp.iterdir()), ["schematic.schem", "stamp.json"])

    def test_refuses_bad_names_and_unknown_stamps(self) -> None:
        for name, stamp in (("", "paper-1"), ("  ", "paper-1"), ("x" * 121, "paper-1"), ("a\x07b", "paper-1"), ("Fine", "nope"), ("Fine", "../houses/paper-1")):
            with self.subTest(name=name, stamp=stamp), self.assertRaises(ValueError):
                self.rename(name, stamp)
        self.assertEqual(self.read(), self.info)

    def test_a_failed_save_leaves_the_old_name(self) -> None:
        self.catalog.write_text("{", encoding="utf-8")
        with self.assertRaises(ValueError):
            self.rename("Bakery")
        self.assertEqual(self.read(), self.info)

    def test_importing_again_keeps_the_new_name(self) -> None:
        self.rename("Bakery")
        with mock.patch("extract_library.materials_for_schem", return_value=[]), mock.patch("extract_library.generated", return_value=self.stamp / "materials.json"):
            write_stamp_files(self.stamp, "paper-1", "houses", Path("none.jar"), name="Paper Rocket 1")
        self.assertEqual((self.read()["name"], self.read()["renamed"]), ("Bakery", True))

    def describe(self, field: str, was: object, value: object) -> dict:
        return add_stamps.describe({"category": "houses", "id": "paper-1", "field": field, "was": was, "value": value})

    def test_the_description_changes_in_the_file_and_the_lists(self) -> None:
        said = self.describe("description", "Tall", "  A  bakery. With an oven.\r\n\n\n\nFaces south. ")
        self.assertEqual((said["value"], said["summary"]), ("A bakery. With an oven.\n\nFaces south.", "A bakery."))
        self.assertEqual(self.read(), {**self.info, "description": said["value"], "edited": ["description"]})
        row = json.loads(self.catalog.read_text(encoding="utf-8"))["stamps"][0]
        self.assertEqual(row, {"id": "paper-1", "category": "houses", "name": "Paper Rocket 1", "summary": "A bakery."})
        self.describe("description", said["value"], "")
        self.assertNotIn("summary", json.loads(self.catalog.read_text(encoding="utf-8"))["stamps"][0])

    def test_setup_notes_are_a_list_and_empty_ones_go(self) -> None:
        self.assertEqual(self.describe("setup", [], ["Fill the hopper\nwith paper", " ", "Flip it"])["value"], ["Fill the hopper with paper", "Flip it"])
        self.assertEqual(self.describe("setup", ["Fill the hopper with paper", "Flip it"], ["Flip it"])["value"], ["Flip it"])
        self.assertEqual((self.read()["setup"], self.read()["edited"]), (["Flip it"], ["setup"]))

    def test_never_writes_over_a_newer_text(self) -> None:
        with self.assertRaisesRegex(ValueError, "somewhere else"):
            self.describe("description", "What it said before", "Mine")
        for field, value in (("description", "x" * 5001), ("description", "a\x07b"), ("setup", "text"), ("setup", ["x"] * 51), ("name", "x")):
            with self.subTest(field=field), self.assertRaises(ValueError):
                self.describe(field, "Tall" if field == "description" else [], value)
        self.assertEqual(self.read(), self.info)

    def test_importing_again_keeps_the_new_texts(self) -> None:
        self.describe("description", "Tall", "A bakery")
        self.describe("setup", [], ["Flip it"])
        with mock.patch("extract_library.materials_for_schem", return_value=[]), mock.patch("extract_library.generated", return_value=self.stamp / "materials.json"):
            save_stamp(mock.MagicMock(), self.stamp, "paper-1", "houses", Path("none.jar"), name="Paper Rocket 1", description="Tall")
        self.assertEqual((self.read()["description"], self.read()["setup"], self.read()["name"]), ("A bakery", ["Flip it"], "Paper Rocket 1"))

    def retag(self, add: list[str] = [], remove: list[str] = [], stamps: tuple[str, ...] = ("paper-1",)) -> dict:
        return add_stamps.retag({"stamps": [{"category": "houses", "id": stamp} for stamp in stamps], "add": add, "remove": remove})["tags"]

    def test_tags_go_on_and_off_every_palette_and_each_keeps_its_own(self) -> None:
        other = self.stamp.parent / "paper-2"
        other.mkdir()
        (other / "schematic.schem").write_bytes(b"as built")
        (other / "stamp.json").write_text(json.dumps({"tags": ["houses", "tower", "overgrown"]}), encoding="utf-8")
        both = ("paper-1", "paper-2")
        self.assertEqual(self.retag(["  Market_Stall! "], stamps=both), {"paper-1": ["market stall"], "paper-2": ["tower", "overgrown", "market stall"]})
        self.assertEqual(self.read(), {**self.info, "tags": ["market stall"], "edited": ["tags"]})
        rows = json.loads(self.catalog.read_text(encoding="utf-8"))["stamps"]
        self.assertEqual([row.get("tags") for row in rows], [["market stall"], None])
        self.assertEqual(self.retag(["tower"], ["market stall", "nothing"], stamps=both), {"paper-1": ["tower"], "paper-2": ["tower", "overgrown"]})
        self.retag(remove=["tower"])
        self.assertEqual(self.read()["tags"], [])
        self.assertNotIn("tags", json.loads(self.catalog.read_text(encoding="utf-8"))["stamps"][0])

    def test_a_folder_name_chosen_as_a_tag_stays_in_the_catalog(self) -> None:
        from shopping_list import slim_record, stamp_tags

        self.assertEqual(self.retag(["houses"]), {"paper-1": ["houses"]})
        record = {"id": "paper-1", "category": "houses", "name": "P", "size": "1×1×1", "tags": stamp_tags(self.stamp), "tagsEdited": "tags" in self.read()["edited"]}
        self.assertEqual(slim_record(record)["tags"], ["houses"])

    def test_refuses_bad_tags_and_changes_nothing_when_saving_fails(self) -> None:
        for add, stamps in (([" - "], ("paper-1",)), (["x" * 41], ("paper-1",)), (["Favorites"], ("paper-1",)), ([f"t{n}" for n in range(31)], ("paper-1",)), (["fine"], ()), (["fine"], ("paper-1", "nope"))):
            with self.subTest(add=add[0], stamps=stamps), self.assertRaises(ValueError):
                self.retag(add, stamps=stamps)
        self.catalog.write_text("{", encoding="utf-8")
        with self.assertRaises(ValueError):
            self.retag(["tower"])
        self.assertEqual(self.read(), self.info)

    def test_importing_again_keeps_the_tags(self) -> None:
        self.retag(["bakery"])
        with mock.patch("extract_library.materials_for_schem", return_value=[]), mock.patch("extract_library.generated", return_value=self.stamp / "materials.json"):
            write_stamp_files(self.stamp, "paper-1", "houses", Path("none.jar"), name="Paper Rocket 1")
        self.assertEqual(self.read()["tags"], ["bakery"])


if __name__ == "__main__":
    unittest.main()
