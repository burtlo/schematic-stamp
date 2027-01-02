"""Unit tests for game_copy."""
from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

import nbtlib
import numpy as np

from game_copy import NAMES, anchor, component_file, copy_to_games, put_in_games, spoken
from litematic_to_schem import build_schem


class GameCopyTests(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.stamp = self.root / "library" / "rings" / "portal--stone"
        self.stamp.mkdir(parents=True)
        cells = np.zeros((3, 3, 9), dtype=np.int64)  # y, z, x
        cells[1:, 1, 2:7] = 1
        build_schem(cells, ["minecraft:air", "minecraft:stone"], nbtlib.List[nbtlib.Compound]([]), data_version=4556,
                    name="t", author="", created_by="test").save(self.stamp / "schematic.schem", gzipped=True)
        self.picture = self.root / "preview.png"
        self.picture.write_bytes(b"png")
        self.games = [self.root / "one", self.root / "two"]
        for game in self.games:
            (game / "schematics").mkdir(parents=True)

    def rows(self, game: Path) -> list[str]:
        return (game / NAMES).read_text(encoding="utf-8").splitlines()

    def test_numbers_in_a_name_are_what_the_mod_hears(self) -> None:
        for name, said in {"Two-way Door 04": "2 way door 4", "3x2 piston door (four-sided)": "3 by 2 piston door 4 sided",
                           "Twenty One Steps": "21 steps", "Twenty Ten": "20 10", "Lamp X7": "lamp x7", "Stone Ring": "stone ring"}.items():
            self.assertEqual(spoken(name), said)

    def test_anchor_is_the_middle_of_the_lowest_blocks(self) -> None:
        self.assertEqual(anchor(self.stamp / "schematic.schem"), (4, 1, 1))

    def test_copies_the_build_its_picture_and_its_name_to_every_game(self) -> None:
        self.assertEqual(copy_to_games(self.stamp, self.picture, "Portal Ring (Stone)", self.games), "portal ring stone")
        for game in self.games:
            self.assertEqual((game / "schematics/rings/portal--stone.schem").read_bytes(), (self.stamp / "schematic.schem").read_bytes())
            self.assertEqual((game / "schematic-stamp/rings/portal--stone/preview_0.png").read_bytes(), b"png")
            self.assertEqual(self.rows(game), ["rings/portal--stone.schem\trings\tportal ring stone\t4\t1\t1"])

    def test_leaves_what_is_there_and_numbers_a_name_already_used_in_any_game(self) -> None:
        old = self.games[1] / NAMES
        old.parent.mkdir()
        old.write_bytes(b"# names\nrings/a.schem\trings\tportal ring\t1\t0\t1")
        theirs = self.games[0] / "schematics/rings/portal--stone.schem"
        theirs.parent.mkdir()
        theirs.write_bytes(b"theirs")
        self.assertEqual(copy_to_games(self.stamp, self.picture, "Portal ring", self.games), "portal ring 2")
        self.assertEqual(theirs.read_bytes(), b"theirs")
        self.assertEqual(self.rows(self.games[1]), ["# names", "rings/a.schem\trings\tportal ring\t1\t0\t1",
                                                  "rings/portal--stone-2.schem\trings\tportal ring 2\t4\t1\t1"])
        self.assertEqual(copy_to_games(self.stamp, self.picture, "Rings", self.games), "rings 2")

    def test_putting_a_stamp_back_keeps_its_file_and_spoken_name(self) -> None:
        name = "Portal Ring"
        self.assertEqual(put_in_games(self.stamp, self.picture, name, self.games), {"say": "portal ring", "added": 2})
        self.assertEqual(put_in_games(self.stamp, self.picture, name, self.games), {"say": "portal ring", "added": 0})
        build = self.games[1] / "schematics/rings/portal--stone.schem"
        build.unlink()
        self.assertEqual(put_in_games(self.stamp, self.picture, name, self.games), {"say": "portal ring", "added": 1})
        self.assertTrue(build.is_file())
        self.assertEqual(self.rows(self.games[1]), ["rings/portal--stone.schem\trings\tportal ring\t4\t1\t1"])

    def test_a_stamp_a_game_has_under_another_file_name_is_not_put_there_twice(self) -> None:
        (self.root / "library/game_files.json").write_text('{"rings/portal--stone": "rings/old-ring.schem"}', encoding="utf-8")
        for game in self.games:
            (game / "schematics/rings").mkdir()
            (game / "schematics/rings/old-ring.schem").write_bytes(b"ring")
            (game / NAMES).parent.mkdir()
            (game / NAMES).write_text("rings/old-ring.schem\trings\tblue ring\t4\t1\t1\n", encoding="utf-8")
        self.assertEqual(put_in_games(self.stamp, self.picture, "Portal Ring", self.games), {"say": "blue ring", "added": 0})
        self.assertEqual([path.name for path in (self.games[0] / "schematics/rings").iterdir()], ["old-ring.schem"])

    def test_wiring_notes_are_found_under_the_new_name_or_the_older_one(self) -> None:
        self.assertEqual(component_file(self.root, "bubble-elevator", "blue-lift").name, "blue-lift.component.json")
        (self.root / "bubble-elevator.component.json").write_text("{}", encoding="utf-8")
        self.assertEqual(component_file(self.root, "bubble-elevator", "blue-lift").name, "bubble-elevator.component.json")

    def test_a_missing_game_folder_changes_nothing(self) -> None:
        with self.assertRaises(ValueError):
            copy_to_games(self.stamp, self.picture, "Portal ring", [self.games[0], self.root / "gone"])
        self.assertFalse((self.games[0] / NAMES).exists())


if __name__ == "__main__":
    unittest.main()
