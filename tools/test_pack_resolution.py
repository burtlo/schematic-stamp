import io
import tempfile
import unittest
import zipfile
from pathlib import Path

import numpy as np
from PIL import Image

from mc_block_models import MinecraftAssets
from render_ingame_preview import atlas_mips, pack_atlas


class PackResolutionTests(unittest.TestCase):
    def test_one_pixel_detail_and_vanilla_fallback(self):
        with tempfile.TemporaryDirectory() as tmp:
            jar, pack = Path(tmp) / "client.jar", Path(tmp) / "pack.zip"
            for file, name, size in [(jar, "base", 16), (pack, "detail", 32)]:
                tile = Image.new("RGBA", (size, size), "black")
                tile.putpixel((0, 0), (255, 0, 0, 255))
                buf = io.BytesIO()
                tile.save(buf, "PNG")
                with zipfile.ZipFile(file, "w") as z:
                    z.writestr(f"assets/minecraft/textures/block/{name}.png", buf.getvalue())
            assets = MinecraftAssets(jar, pack)
            try:
                atlas, uv = pack_atlas(["block/base", "block/detail"], assets)
                # Two 32px sprites, each inside a 1px border that repeats its edge.
                self.assertEqual(atlas.size, (68, 34))
                self.assertEqual(uv["block/detail"], (35 / 68, 1 / 34, 67 / 68, 33 / 34))
                # The 16px vanilla red pixel doubles; the pack's stays one pixel; borders copy the edge.
                self.assertEqual([atlas.getpixel((x, 1))[0] for x in (0, 1, 2, 3, 34, 35, 36)], [255, 255, 255, 0, 255, 255, 0])
                self.check_mips(assets)
            finally:
                assets.close()

    def check_mips(self, assets):
        """Halving never brings a sprite's neighbour into it."""
        atlas, uv = pack_atlas(["block/base", "block/detail"], assets, mips=True)
        self.assertEqual(atlas.size, (96, 48))
        self.assertEqual(uv["block/detail"], (56 / 96, 8 / 48, 88 / 96, 40 / 48))
        self.assertEqual([image.size for image in atlas_mips(atlas, 32)], [(48, 24), (24, 12), (12, 6)])


class AtlasMipsTests(unittest.TestCase):
    def test_neighbours_and_cutouts_stay_clean(self):
        # A red sprite beside one with every other column see-through, as leaves are.
        red = np.zeros((16, 16, 4), "u1") + np.array([255, 0, 0, 255], "u1")
        leaf = np.zeros((16, 16, 4), "u1")
        leaf[:, ::2] = (0, 255, 0, 255)
        sheet = Image.fromarray(np.concatenate([np.pad(each, ((4, 4), (4, 4), (0, 0)), mode="edge") for each in (red, leaf)], axis=1))
        for image in atlas_mips(sheet, 16):
            half = np.asarray(image)
            cell = half.shape[1] // 2
            self.assertTrue((half[:, :cell] == (255, 0, 0, 255)).all())
            alpha = half[cell // 6:-(cell // 6), cell + cell // 6:-(cell // 6), 3]
            self.assertEqual(set(np.unique(alpha)), {0, 255})
            self.assertAlmostEqual((alpha > 0).mean(), 0.5)
            solid = half[:, cell:][half[:, cell:, 3] > 0]
            self.assertTrue((solid[:, 0] == 0).all() and (solid[:, 1] == 255).all())
