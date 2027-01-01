"""Tests for stamp_config and the stamp command's source handling."""
from __future__ import annotations

import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import stamp
import stamp_config


class StampConfigTests(unittest.TestCase):
    def test_environment_overrides_config(self) -> None:
        with mock.patch.dict(os.environ, {"STAMP_MC_JAR": "/games/client.jar", "STAMP_GAME_PROFILE": "/games/profile"}):
            self.assertEqual(stamp_config.minecraft_jar(), Path("/games/client.jar"))
            self.assertEqual(stamp_config.profile_dir("mods"), Path("/games/profile/mods"))

    def test_no_profile_means_no_profile_dir(self) -> None:
        with mock.patch.dict(os.environ, {}, clear=False), mock.patch.object(stamp_config, "load", return_value={}):
            os.environ.pop("STAMP_GAME_PROFILE", None)
            self.assertIsNone(stamp_config.profile_dir("mods"))


class ResourcePackLookupTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.packs = Path(self.tmp.name) / "resourcepacks"
        self.packs.mkdir()
        env = mock.patch.dict(os.environ, {"STAMP_GAME_PROFILE": self.tmp.name})
        env.start()
        self.addCleanup(env.stop)
        os.environ.pop("STAMP_RESOURCE_PACK", None)

    def lookup(self, config: dict) -> Path | None:
        with mock.patch.object(stamp_config, "load", return_value=config):
            return stamp_config.resource_pack()

    def test_file_name_is_read_from_the_profile(self) -> None:
        pack = self.packs / "Redstone Tweaks 2.5.6.zip"
        self.assertEqual(self.lookup({"resourcePack": "Redstone Tweaks 2.5.6.zip"}), pack)

    def test_unset_or_empty_means_vanilla(self) -> None:
        (self.packs / "Redstone Tweaks 2.5.6.zip").write_bytes(b"")
        self.assertIsNone(self.lookup({}))
        self.assertIsNone(self.lookup({"resourcePack": ""}))
        with mock.patch.object(stamp_config, "load", return_value={}):
            self.assertEqual(stamp_config.pack_signature(), "vanilla")

    def test_full_path_is_used_as_given(self) -> None:
        self.assertEqual(self.lookup({"resourcePack": "/packs/mine.zip"}), Path("/packs/mine.zip"))


class BuildDueTests(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        for name, folder in {"LIBRARY": "library", "BUILT": "built", "WEB_PUBLIC": "public", "TOOLS": "tools"}.items():
            patch = mock.patch.object(stamp, name, self.root / folder)
            patch.start()
            self.addCleanup(patch.stop)
        patch = mock.patch.object(stamp, "REPO", self.root)
        patch.start()
        self.addCleanup(patch.stop)

    def write(self, path: str, when: int) -> None:
        file = self.root / path
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_bytes(b"")
        os.utime(file, (when, when))

    def test_empty_library_needs_no_build(self) -> None:
        self.assertEqual(stamp.build_due(), [])

    def test_says_what_a_pull_left_to_build(self) -> None:
        for name in ("shopping_list.py", "mc_block_models.py", "export_web_assets.py"):
            self.write(f"tools/{name}", 10)
        for name in ("schematic.schem", "stamp.json"):
            self.write(f"library/redstone/a/{name}", 10)
        for name in ("preview_3.png", "thumb.webp", "materials.json"):
            self.write(f"built/redstone/a/{name}", 20)
        self.write("public/catalog.json", 20)
        self.write("public/mc-assets/states.json", 20)
        self.write("guides/catalog.js", 20)
        self.assertEqual(stamp.build_due(), [])

        self.write("tools/mc_block_models.py", 30)
        self.assertEqual(len(stamp.build_due()), 1)
        self.assertIn("block models", stamp.build_due()[0])

        self.write("library/redstone/b/schematic.schem", 30)
        due = stamp.build_due()
        self.assertEqual(len(due), 4)
        self.assertIn("1 of 2 stamps", due[0])
        self.assertIn("catalog", due[1])
        self.assertIn("guides", due[2])


class SourceTests(unittest.TestCase):
    def test_manifest_entries_are_complete(self) -> None:
        formats = {"schem-folders", "world", "litematic", "legacy-schematic", "structure-nbt", "cubiq", "layout", "voice-pack", "own"}
        ids = set()
        for source in stamp.load_sources():
            self.assertNotIn(source["id"], ids)
            ids.add(source["id"])
            self.assertIn(source["format"], formats, source["id"])
            self.assertTrue(source.get("folder"), source["id"])
            self.assertTrue(source.get("fetch") or source.get("included"), f"{source['id']} says how to get it")
            if source["format"] in {"litematic", "legacy-schematic", "structure-nbt"}:
                self.assertTrue(source.get("items"), f"{source['id']} lists its files under items")

    def test_imported_by_items_or_category(self) -> None:
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(stamp, "LIBRARY", Path(tmp)):
            lib = Path(tmp)
            items = {"id": "x", "category": "redstone", "items": [{"id": "redstone-a"}, {"id": "redstone-b"}]}
            world = {"id": "y", "category": "boats"}
            self.assertFalse(stamp.imported(items))
            self.assertFalse(stamp.imported(world))
            for stamp_id in ("redstone-a", "redstone-b"):
                (lib / "redstone" / stamp_id).mkdir(parents=True)
                (lib / "redstone" / stamp_id / "schematic.schem").write_bytes(b"")
            (lib / "boats" / "boats-1").mkdir(parents=True)
            (lib / "boats" / "boats-1" / "schematic.schem").write_bytes(b"")
            self.assertTrue(stamp.imported(items))
            self.assertTrue(stamp.imported(world))
            self.assertFalse(stamp.imported({"id": "z", "category": "redstone", "marker": "redstone/redstone-c"}))

    def test_fetch_downloads_cubiq_exports(self) -> None:
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(stamp, "source_folder", return_value=Path(tmp) / "cubiq"), \
                mock.patch("urllib.request.urlopen") as urlopen:
            urlopen.return_value.__enter__.return_value.read.return_value = b"data"
            ok = stamp.fetch_source({"id": "cubiq", "name": "Cubiq", "folder": "cubiq", "fetch": {"kind": "cubiq", "ids": ["and_gate"]}}, False)
            self.assertTrue(ok)
            self.assertEqual(sorted(p.name for p in (Path(tmp) / "cubiq").iterdir()), ["and_gate.json", "and_gate.nbt"])
            self.assertIn("and_gate/export?format=nbt", urlopen.call_args_list[0].args[0])

    def test_fetch_without_ids_only_lists(self) -> None:
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(stamp, "source_folder", return_value=Path(tmp) / "cubiq"), \
                mock.patch("urllib.request.urlopen") as urlopen, mock.patch("subprocess.run") as run:
            source = {"id": "cubiq", "name": "Cubiq", "folder": "cubiq", "fetch": {"kind": "cubiq", "ids": ["and_gate"]}}
            self.assertTrue(stamp.fetch_source(source, False, dry_run=True))
            script = {"id": "s", "name": "S", "folder": "s", "fetch": {"kind": "script", "script": "x.py"}}
            self.assertTrue(stamp.fetch_source(script, False, dry_run=True))
            urlopen.assert_not_called()
            run.assert_not_called()
            self.assertFalse((Path(tmp) / "cubiq").exists())

    def test_config_can_point_a_source_elsewhere(self) -> None:
        with mock.patch.object(stamp_config, "load", return_value={"sources": {"pack": "/elsewhere/pack"}}):
            self.assertEqual(stamp.source_folder({"id": "pack", "folder": "pack"}), Path("/elsewhere/pack"))
            self.assertEqual(stamp.source_folder({"id": "other", "folder": "other"}), stamp.IMPORT / "other")


if __name__ == "__main__":
    unittest.main()
