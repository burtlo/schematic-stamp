"""The library's pictures: from the side of the front door, cut close around the build."""
from __future__ import annotations

import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from PIL import Image, ImageDraw

import make_thumbs

SKY = (120, 166, 255)


def house(door: tuple[int, int] | None, facing: str = "north", size: int = 5):
    """A flat 5x5 floor plan with a door at (x, z)."""
    states = {0: "minecraft:stone", 1: f"minecraft:oak_door[facing={facing},half=lower]", 2: "minecraft:oak_door[facing=east,half=upper]"}
    blocks = [0] * (size * size)
    if door:
        blocks[door[1] * size + door[0]] = 1
    return size, 1, size, blocks, states


class FrontView(unittest.TestCase):
    def view(self, *plan) -> int:
        with mock.patch.object(make_thumbs, "load_schem", return_value=house(*plan)):
            return make_thumbs.front_view(Path("schematic.schem"))

    def test_shows_the_side_the_door_is_on(self) -> None:
        self.assertEqual(self.view((2, 0), "south"), 2)  # north wall
        self.assertEqual(self.view((2, 4), "north"), 0)  # south wall
        self.assertEqual(self.view((0, 2), "east"), 1)  # west wall
        self.assertEqual(self.view((4, 2), "west"), 3)  # east wall

    def test_a_door_opened_from_inside_faces_the_same_way(self) -> None:
        self.assertEqual(self.view((2, 0), "north"), self.view((2, 0), "south"))

    def test_without_a_door_it_is_the_first_view(self) -> None:
        self.assertEqual(self.view(None), 0)


class CloseUp(unittest.TestCase):
    def picture(self, box: tuple[int, int, int, int]) -> Image.Image:
        im = Image.new("RGB", (512, 512), SKY)
        ImageDraw.Draw(im).rectangle(box, fill=(90, 60, 30))
        return im

    def test_cuts_to_a_square_with_the_whole_build_in_it(self) -> None:
        near = make_thumbs.close_up(self.picture((60, 150, 380, 300)))
        self.assertEqual(near.width, near.height)
        self.assertLess(near.width, 400)
        self.assertEqual(sum(p == (90, 60, 30) for p in near.getdata()), 321 * 151)

    def test_never_leaves_the_picture_or_blows_up_a_tiny_build(self) -> None:
        corner = make_thumbs.close_up(self.picture((2, 2, 20, 20)))
        self.assertEqual(corner.size, (round(512 * make_thumbs.CLOSEST),) * 2)
        self.assertEqual(make_thumbs.close_up(Image.new("RGB", (512, 512), SKY)).size, (512, 512))


class WriteThumb(unittest.TestCase):
    def test_writes_both_once_and_drops_the_cover_of_another_side(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            stamp = Path(tmp)
            for n in range(4):
                Image.new("RGB", (512, 512), SKY).save(stamp / f"preview_{n}.png")
            (stamp / "schematic.schem").write_bytes(b"")
            with mock.patch.object(make_thumbs, "load_schem", return_value=house((2, 0))):
                self.assertTrue(make_thumbs.write_thumb(stamp))
                self.assertEqual(make_thumbs.cover_of(stamp), 2)
                self.assertFalse(make_thumbs.write_thumb(stamp))
            later = (stamp / "thumb.webp").stat().st_mtime + 10
            os.utime(stamp / "preview_0.png", (later, later))
            with mock.patch.object(make_thumbs, "load_schem", return_value=house(None)):
                self.assertTrue(make_thumbs.write_thumb(stamp))
            self.assertEqual([path.name for path in stamp.glob("cover_*")], ["cover_0.webp"])


if __name__ == "__main__":
    unittest.main()
