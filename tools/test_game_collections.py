import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from game_collections import LISTED, send_collections


class GameCollectionsTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.repo, self.game = Path(temp.name, "repo"), Path(temp.name, "game")
        (self.game / "schematics").mkdir(parents=True)
        stamps = [dict(id="oak", category="others", name="Oak Bench", tags=["Furniture"]),
                  dict(id="birch", category="details", name="Birch Bench", tags=["furniture", "lemon bridge", "7"])]
        self.write("web/public/catalog.json", {"stamps": stamps})
        self.write("library/collections.json", {"favorites": ["birch", "gone"],
                                               "collections": [{"id": "benches", "name": "Benches", "ids": ["oak", "birch", "gone"]}]})

    def write(self, name, data):
        path = self.repo / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(data), encoding="utf-8")

    def test_lists_and_missing_stamps_reach_the_game(self):
        with mock.patch("game_collections.put_in_games", return_value={"say": "x", "added": 1}) as put:
            self.assertEqual(send_collections(self.repo, [self.game]), {"lists": 1, "added": 2, "problems": []})
        self.assertEqual({call.args[0].name for call in put.call_args_list}, {"oak", "birch"})
        listed = json.loads((self.game / LISTED).read_text(encoding="utf-8"))
        self.assertEqual(listed["favorites"], ["details/birch.schem"])
        self.assertEqual(listed["collections"], [{"name": "Benches", "files": ["others/oak.schem", "details/birch.schem"]}])
        self.assertEqual(listed["tags"], [{"name": "furniture", "files": ["others/oak.schem", "details/birch.schem"]}])

    def test_a_stamp_the_game_has_under_another_name_is_listed_by_that_file(self):
        self.write("library/game_files.json", {"others/oak": "others/old-bench.schem"})
        with mock.patch("game_collections.put_in_games", return_value={"say": "x", "added": 0}):
            send_collections(self.repo, [self.game])
        listed = json.loads((self.game / LISTED).read_text(encoding="utf-8"))
        self.assertEqual(listed["tags"], [{"name": "furniture", "files": ["others/old-bench.schem", "details/birch.schem"]}])

    def test_one_bad_stamp_does_not_stop_the_rest(self):
        with mock.patch("game_collections.put_in_games", side_effect=ValueError("no blocks")):
            sent = send_collections(self.repo, [self.game])
        self.assertEqual(len(sent["problems"]), 2)
        self.assertTrue((self.game / LISTED).is_file())


if __name__ == "__main__":
    unittest.main()
