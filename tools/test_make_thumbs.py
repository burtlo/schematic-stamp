"""The library's pictures, cut close around the build."""
from __future__ import annotations

import os
import tempfile
import unittest
from pathlib import Path

from PIL import Image, ImageDraw

import make_thumbs

SKY = (120, 166, 255)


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
            Image.new("RGB", (512, 512), SKY).save(stamp / "preview_0.png")
            self.assertTrue(make_thumbs.write_thumb(stamp, side=180))
            self.assertEqual(make_thumbs.cover_of(stamp), 2)
            self.assertFalse(make_thumbs.write_thumb(stamp))
            later = (stamp / "thumb.webp").stat().st_mtime + 10
            os.utime(stamp / "preview_0.png", (later, later))
            self.assertTrue(make_thumbs.write_thumb(stamp, side=0))
            self.assertEqual([path.name for path in stamp.glob("cover_*")], ["cover_0.webp"])


if __name__ == "__main__":
    unittest.main()
