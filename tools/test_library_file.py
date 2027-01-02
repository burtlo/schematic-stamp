import json
import tempfile
import unittest
import zipfile
from pathlib import Path

from library_file import ABOUT, FORMAT, Places, bring, check, save


class LibraryFile(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.file = self.root / "all.stampbook"
        self.a, self.b = (Places(self.root / n / "library", self.root / n / "built", self.root / n / "state", self.root / n / "aside") for n in "ab")
        self.stamp(self.a, "houses", "abbey", tags=["church"], photo=True)
        self.stamp(self.a, "others", "bench")
        self.kept(self.a, ["abbey"], [("c1", "Village", ["bench"])])

    def stamp(self, places, folder, name, schem=b"blocks", photo=False, **info):
        at = places.library / folder / name
        at.mkdir(parents=True, exist_ok=True)
        (at / "schematic.schem").write_bytes(schem)
        (at / "stamp.json").write_text(json.dumps({"id": name, **info}), "utf-8")
        built = places.built / folder / name
        built.mkdir(parents=True, exist_ok=True)
        for picture in ("preview_0.png", "thumb.webp", "cover_1.webp", *(["photo_day.webp"] if photo else [])):
            (built / picture).write_bytes(f"{name} {picture}".encode())
        return at

    def kept(self, places, favorites, collections):
        places.library.mkdir(parents=True, exist_ok=True)
        (places.library / "collections.json").write_text(json.dumps({"favorites": favorites, "collections": [dict(id=i, name=n, ids=s) for i, n, s in collections]}), "utf-8")

    def all(self, folder):
        return {path.relative_to(folder).as_posix(): path.read_bytes() for path in folder.rglob("*") if path.is_file()}

    def read_kept(self, places):
        return json.loads((places.library / "collections.json").read_text("utf-8"))

    def test_an_empty_library_becomes_the_same(self):
        (self.a.library / "others/bench/steps").mkdir()
        (self.a.library / "others/bench/steps/01.schem").write_bytes(b"step")
        (self.a.library / "others/bench/materials.json").write_text("{}")
        made = save(self.file, False, {"stamp-book:palettes": "[]"}, self.a)
        self.assertEqual((made["stamps"], self.file.is_file()), (2, True))
        found = check(self.file, self.b)
        self.assertEqual((found["missing"], found["changed"], found["onlyHere"], found["pictures"]), (2, 0, 0, False))
        result = bring(self.file, False, self.b)
        self.assertEqual((result["added"], result["backup"], result["mine"]), (2, "", {"stamp-book:palettes": "[]"}))
        want = self.all(self.a.library)
        del want["others/bench/materials.json"]
        got = self.all(self.b.library)
        self.assertEqual(json.loads(got.pop("collections.json")), json.loads(want.pop("collections.json")))
        self.assertEqual(got, want)
        self.assertEqual(list(self.all(self.b.built)), ["houses/abbey/photo_day.webp"], "photos always go along")
        again = check(self.file, self.b)
        self.assertEqual((again["missing"], again["changed"], again["keptDiffers"]), (0, 0, False))

    def test_pictures_go_along_when_asked(self):
        save(self.file, True, {}, self.a)
        bring(self.file, False, self.b)
        self.assertEqual(set(self.all(self.b.built)), {"houses/abbey/photo_day.webp", *(f"{at}/{name}" for at in ("houses/abbey", "others/bench") for name in ("thumb.webp", "cover_1.webp"))})

    def test_adding_leaves_what_is_there(self):
        save(self.file, False, {}, self.a)
        mine = self.stamp(self.b, "medieval", "abbey", tags=["mine"])
        self.stamp(self.b, "others", "only-here")
        self.kept(self.b, ["only-here"], [("c1", "Other", []), ("c2", "village", ["only-here"])])
        before = (mine / "stamp.json").read_bytes()
        self.assertEqual(check(self.file, self.b)["missing"], 1)
        result = bring(self.file, False, self.b)
        self.assertEqual((result["added"], result["changed"], result["removed"]), (1, 0, 0))
        self.assertEqual((mine / "stamp.json").read_bytes(), before)
        self.assertFalse((self.b.library / "houses").exists(), "the same stamp in another folder is not added twice")
        kept = self.read_kept(self.b)
        self.assertEqual(kept["favorites"], ["only-here", "abbey"])
        self.assertEqual([(item["name"], item["ids"]) for item in kept["collections"]], [("Other", []), ("village", ["only-here", "bench"])])

    def test_the_same_puts_aside_what_it_replaces(self):
        save(self.file, True, {}, self.a)
        self.stamp(self.b, "houses", "abbey", tags=["old"])
        (self.b.library / "houses/abbey/steps").mkdir()
        (self.b.library / "houses/abbey/steps/07.schem").write_bytes(b"an old step")
        self.stamp(self.b, "others", "bench", schem=b"other blocks")
        (self.b.built / "others/bench/cover_1.webp").rename(self.b.built / "others/bench/cover_3.webp")
        self.stamp(self.b, "others", "only-here")
        self.kept(self.b, ["only-here"], [])
        before = self.all(self.b.library)
        found = check(self.file, self.b)
        self.assertEqual((found["new"], found["changed"], found["onlyHere"]), (0, 2, 1))
        result = bring(self.file, True, self.b)
        self.assertEqual((result["added"], result["changed"], result["removed"]), (0, 2, 1))
        kept = self.read_kept(self.b)
        self.assertEqual(kept["favorites"], ["abbey"])
        want, got = self.all(self.a.library), self.all(self.b.library)
        for each in (want, got):
            del each["collections.json"]
        self.assertEqual(got, want)
        aside = self.all(Path(result["backup"]))
        self.assertEqual({name: before[name] for name in aside}, aside)
        self.assertEqual(set(before) - {name for name in before if before[name] == want.get(name)}, set(aside))
        self.assertEqual([path.name for path in (self.b.built / "others/bench").glob("cover_*")], ["cover_1.webp"])

    def test_only_library_files_are_taken(self):
        def made(names, about=None):
            with zipfile.ZipFile(self.file, "w") as book:
                book.writestr(ABOUT, json.dumps(about or {"format": FORMAT, "version": 1, "stamps": 1}))
                for name in names:
                    book.writestr(name, b"{}")
        good = ["library/others/x/schematic.schem", "library/others/x/stamp.json"]
        made(good)
        self.assertEqual(check(self.file, self.b)["missing"], 1)
        for bad in ("../x.json", "library/others/../../x.json", "library/others/..", "library/others/x/run.exe", "library/others/con/stamp.json",
                    "library/others/x/a/b/c.json", "library/others/x/../b.json", "library/others/x/nul/b.json", "C:/x.json", "library\\others\\x\\..\\y.json", "pictures/others/x/page.html", "library/others/x/.hidden.json"):
            made([*good, bad])
            with self.assertRaises(ValueError, msg=bad):
                bring(self.file, True, self.b)
        made(good[:1])
        with self.assertRaisesRegex(ValueError, "missing"):
            check(self.file, self.b)
        made(good, {"format": FORMAT, "version": 2})
        with self.assertRaisesRegex(ValueError, "newer"):
            check(self.file, self.b)
        made(good, {"hello": 1})
        with self.assertRaisesRegex(ValueError, "not a library file"):
            check(self.file, self.b)
        self.assertFalse(self.b.library.exists() and any(self.b.library.iterdir()))

    def test_a_damaged_file_changes_nothing_it_cannot_read(self):
        save(self.file, False, {}, self.a)
        data = bytearray(self.file.read_bytes())
        at = data.index(b"blocks")
        data[at] ^= 1
        self.file.write_bytes(data)
        with self.assertRaises(zipfile.BadZipFile):
            bring(self.file, False, self.b)
        self.assertEqual([path for path in self.b.library.glob("*/*/schematic.schem") if path.read_bytes() != b"blocks"], [])


if __name__ == "__main__":
    unittest.main()
