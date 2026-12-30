"""Renaming a stamp from the viewer: python -m unittest discover -s tools -p "test_*.py"."""
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import add_stamps
from extract_library import write_stamp_files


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


if __name__ == "__main__":
    unittest.main()
