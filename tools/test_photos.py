import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import photos


class PhotosTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.stamp = self.root / "library" / "rings" / "ring-a"
        self.stamp.mkdir(parents=True)
        (self.stamp / "schematic.schem").write_bytes(b"x")

    def picture(self, *names, age=0):
        for name in names:
            path = self.stamp / name
            path.write_bytes(b"x")
            now = (self.stamp / "schematic.schem").stat().st_mtime
            os.utime(path, (now - age, now - age))

    def test_a_stamp_has_photos_only_with_a_full_set_newer_than_its_blocks(self):
        self.picture("photo_0.webp", "photo_1.webp", "photo_thumb.webp")
        self.assertIsNone(photos.photos_of(self.stamp))
        self.picture("photo_2.webp")
        self.assertEqual(photos.photos_of(self.stamp)[0], 3)
        self.picture("photo_2.webp", age=60)
        self.assertIsNone(photos.photos_of(self.stamp))

    def test_places(self):
        self.assertEqual(photos.place_for("rings", "ring-tide", {"minecraft:prismarine": 1}), "meadow-air")
        self.assertEqual(photos.place_for("rings", "ring-canyon", {"minecraft:red_terracotta": 1}), "badlands-air")
        self.assertEqual(photos.place_for("rings", "ring-cave-oak", {"minecraft:oak_log": 1}), "meadow")
        self.assertEqual(photos.place_for("boats", "boat", {}), "water")

    def test_flat_builds_are_seen_from_the_front_and_lit_ones_at_night(self):
        self.assertTrue(photos.angles(20, 3, True)[0].startswith("22:"))
        self.assertTrue(photos.angles(3, 20, True)[0].startswith("68:"))
        self.assertTrue(photos.angles(9, 9, True)[2].endswith(str(photos.DUSK)))
        self.assertTrue(photos.angles(9, 9, False)[2].endswith(str(photos.NOON)))
        self.assertTrue(photos.angles(9, 9, False, outlined=True)[0].startswith("8:"))

    def test_photos_reach_the_catalog_even_while_the_viewer_has_it_open(self):
        catalog = self.root / "web/public/catalog.json"
        catalog.parent.mkdir(parents=True)
        catalog.write_text(json.dumps({"stamps": [{"id": "ring-a", "category": "rings"}, {"id": "b", "category": "rings"}]}), encoding="utf8")
        self.picture("photo_0.webp", "photo_1.webp", "photo_2.webp", "photo_thumb.webp")
        with mock.patch.multiple(photos, ROOT=self.root, DIST=self.root / "dist"), catalog.open("rb"):
            photos.update_catalog([self.stamp])
        rows = json.loads(catalog.read_text(encoding="utf8"))["stamps"]
        self.assertEqual(rows[0]["photos"][0], 3)
        self.assertNotIn("photos", rows[1])
        self.assertFalse(catalog.with_suffix(".tmp").exists())

    def test_the_photo_game_gets_the_look_but_not_the_season(self):
        profile, run = self.root / "profile", self.root / "run"
        for name in ("mods", "config", "shaderpacks", "resourcepacks"):
            (profile / name).mkdir(parents=True)
        (profile / "mods/sodium-fabric-1.jar").write_bytes(b"s")
        (profile / "mods/other-1.jar").write_bytes(b"o")
        (profile / "config/iris.properties").write_text("shaderPack=Pack\n", encoding="utf8")
        (profile / "shaderpacks/Pack").mkdir()
        (profile / "shaderpacks/Pack.txt").write_text("SEASONS=4\nBLOOM=1\n", encoding="utf8")
        (profile / "resourcepacks/A.zip").write_bytes(b"a")
        (profile / "options.txt").write_text('resourcePacks:["vanilla","file/A.zip","file/gone.zip","punchy:punchy"]\nfov:0.0\nkey_a:b\n', encoding="utf8")
        with mock.patch.object(photos, "RUN", run):
            photos.prepare(profile)
        self.assertEqual([jar.name for jar in (run / "mods").iterdir()], ["sodium-fabric-1.jar"])
        self.assertEqual((run / "shaderpacks/Pack.txt").read_text(encoding="utf8").split(), ["BLOOM=1", "SEASONS=2"])
        options = (run / "options.txt").read_text(encoding="utf8")
        self.assertIn('resourcePacks:["vanilla", "file/A.zip"]', options)
        self.assertNotIn("key_a", options)

    def test_the_viewer_hears_when_a_run_died(self):
        state = self.root / "state"
        state.mkdir()
        (state / "status.json").write_text(json.dumps({"state": "running", "done": 1, "total": 5, "time": 0}), encoding="utf8")
        with mock.patch.multiple(photos, STATE=state, STATUS=state / "status.json"), mock.patch.object(photos.stamp_config, "photo_profile", return_value=None):
            answer = photos.web({})
        self.assertEqual((answer["state"], answer["ready"]), ("stopped", False))


if __name__ == "__main__":
    unittest.main()
