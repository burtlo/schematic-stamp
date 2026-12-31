#!/usr/bin/env python3
"""Tests for adding schematics to the library: every version, and good files beside bad ones."""
from __future__ import annotations

import contextlib
import io
import json
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest import mock

import nbtlib
import numpy as np

import add_stamps
from litematic_to_schem import build_schem
from schem_io import load_schem

STATES = ["minecraft:stone", "minecraft:chest[facing=north]", "minecraft:air"]


def version(number: int, top: str = STATES[0]) -> nbtlib.File:
    """A row of stone, a chest with a stick in it and an item frame, as each version of the format saves them."""
    stick = nbtlib.List[nbtlib.Compound]([nbtlib.Compound({"Slot": nbtlib.Byte(0), "id": nbtlib.String("minecraft:stick"), "count": nbtlib.Int(1)})])
    where = {"Id": nbtlib.String("minecraft:chest"), "Pos": nbtlib.IntArray([1, 0, 0])}
    chest = nbtlib.Compound({**where, "Items": stick})
    root = build_schem(np.array([[[0, 1, 2]]], dtype=np.int64), [top, *STATES[1:]], nbtlib.List[nbtlib.Compound]([chest]),
                       data_version=4556, name="t", author="", created_by="test")
    pos = nbtlib.List[nbtlib.Double]([nbtlib.Double(v) for v in (2.5, 0.5, 0.5)])
    frame = {"Facing": nbtlib.Byte(1)}
    named = {"Id": nbtlib.String("minecraft:item_frame"), "Pos": pos}
    root["Entities"] = nbtlib.List[nbtlib.Compound]([nbtlib.Compound({**named, **frame})])
    if number == 2:
        return root
    parts = {key: value for key, value in root.items() if key not in ("Palette", "PaletteMax", "BlockData", "BlockEntities", "Entities")}
    parts["Version"] = nbtlib.Int(number)
    if number == 1:
        return nbtlib.File({**parts, "Palette": root["Palette"], "BlockData": root["BlockData"], "TileEntities": root["BlockEntities"]}, root_name="Schematic")
    parts["Blocks"] = nbtlib.Compound({"Palette": root["Palette"], "Data": root["BlockData"], "BlockEntities": nbtlib.List[nbtlib.Compound](
        [nbtlib.Compound({**where, "Data": nbtlib.Compound({"id": nbtlib.String("minecraft:chest"), "Items": stick})})])})
    parts["Entities"] = nbtlib.List[nbtlib.Compound]([nbtlib.Compound({**named, "Data": nbtlib.Compound({**frame, "id": nbtlib.String("minecraft:item_frame")})})])
    return nbtlib.File({"Schematic": nbtlib.Compound(parts)}, root_name="")


class AddStampsTests(unittest.TestCase):
    def setUp(self) -> None:
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        (self.root / "library" / "boats").mkdir(parents=True)
        self.catalog = self.root / "web/public/catalog.json"
        self.catalog.parent.mkdir(parents=True)
        self.built: list[str] = []
        for name, value in (("ROOT", self.root), ("LIB", self.root / "library"), ("build", lambda category, added: self.built.append(category)),
                            ("write_stamp_files", self.write)):
            patch = mock.patch.object(add_stamps, name, value)
            patch.start()
            self.addCleanup(patch.stop)

    @staticmethod
    def write(dest: Path, key: str, category: str, jar: Path, name: str) -> None:
        (dest / "stamp.json").write_text(json.dumps({"id": key, "name": name}), encoding="utf-8")

    def file(self, name: str, root: nbtlib.File | None) -> str:
        path = self.root / name
        root.save(path, gzipped=True) if root else path.write_bytes(b"not a schematic")
        return str(path)

    def run_import(self, *paths: str) -> dict:
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            return add_stamps.import_paths(list(paths), "boats")

    def test_every_version_is_kept_as_version_2(self) -> None:
        for number in (1, 2, 3):
            result = self.run_import(self.file(f"v{number}.schem", version(number)))
            self.assertEqual((result["added"], result["failed"]), (1, []), number)
            path = self.root / "library/boats" / result["id"] / "schematic.schem"
            root = nbtlib.load(path)
            self.assertEqual(int(root["Version"]), 2)
            self.assertEqual(str(root["BlockEntities"][0]["Items"][0]["id"]), "minecraft:stick")
            width, height, length, cells, names = load_schem(path)
            self.assertEqual((width, height, length), (3, 1, 1))
            # The first version has no entities, so no frame.
            self.assertEqual([names[cell] for cell in cells], [*STATES[:2], STATES[2] if number == 1 else "minecraft:item_frame[facing=up]"])

    def test_a_later_version_is_named(self) -> None:
        root = version(3)
        root["Schematic"]["Version"] = nbtlib.Int(4)
        with self.assertRaisesRegex(ValueError, "v4.schem: This is a Sponge schematic of version 4"):
            self.run_import(self.file("v4.schem", root))

    def test_a_bad_file_does_not_keep_the_others_out(self) -> None:
        bad, good = self.file("bad.schem", None), self.file("good.schem", version(2))
        packed = self.root / "both.zip"
        with zipfile.ZipFile(packed, "w") as z:
            z.write(bad, "worse.schem")
            z.write(self.file("other.schem", version(2, "minecraft:dirt")), "other.schem")
        broken = self.root / "broken.zip"
        broken.write_bytes(b"no")
        result = self.run_import(bad, good, str(packed), str(broken))
        self.assertEqual(result["added"], 2)
        self.assertEqual([row["name"] for row in result["failed"]], ["bad.schem", "worse.schem", "broken.zip"])
        self.assertEqual(self.built, ["boats"])
        self.assertEqual(len(list((self.root / "library/boats").iterdir())), 2, "nothing is left of the bad ones")

    def test_a_stamp_the_viewer_does_not_show_is_built_on_the_next_try(self) -> None:
        path = self.file("good.schem", version(2))
        first = self.run_import(path)
        self.catalog.write_text(json.dumps({"stamps": []}), encoding="utf-8")
        self.assertEqual(self.run_import(path)["skipped"], 1)
        self.assertEqual(self.built, ["boats", "boats"])
        self.catalog.write_text(json.dumps({"stamps": [{"category": "boats", "id": first["id"]}]}), encoding="utf-8")
        self.run_import(path)
        self.assertEqual(self.built, ["boats", "boats"])


if __name__ == "__main__":
    unittest.main()
