import argparse
import re
from array import array
from pathlib import Path
import sys

from litemapy import Schematic
from PIL import Image, ImageChops


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--renderer", type=Path, required=True)
    parser.add_argument("--jar", type=Path, required=True)
    parser.add_argument("--start", type=int, default=0)
    parser.add_argument("--stop", type=int)
    parser.add_argument("--skip-existing", action="store_true")
    args = parser.parse_args()
    sys.path.insert(0, str(args.renderer))
    import render_ingame_preview as render

    args.output.mkdir(parents=True, exist_ok=True)
    class RedstoneAssets(render.MinecraftAssets):
        wire_quads = {}

        def bake_quads(self, state):
            if state in self.wire_quads:
                return self.wire_quads[state]
            quads = super().bake_quads(state)
            if render.base_name(state) != "minecraft:redstone_wire":
                return quads
            match = re.search(r"(?:\[|,)power=([0-9]+)", state)
            power = int(match[1]) if match else 0
            f = power / 15
            tint = (f * .6 + (.4 if power else .3), max(0.0, f*f*.7-.5), max(0.0, f*f*.6-.7))
            tinted = [dict(quad, tint=tint) for quad in quads]
            self.wire_quads[state] = tinted
            return tinted

    assets = RedstoneAssets(args.jar)
    viewer = render.ViewRenderer(512)
    try:
        for file in sorted(args.source.glob("*.litematic"))[args.start:args.stop]:
            output = args.output / (file.stem + ".png")
            if args.skip_existing and output.is_file():
                continue
            schematic = Schematic.load(file)
            if len(schematic.regions) != 1:
                raise ValueError(f"Expected a single component region: {file.name}")
            region = next(iter(schematic.regions.values()))
            width, height, length = region.width, region.height, region.length
            if min(width, height, length) <= 0:
                raise ValueError(f"Expected positive region dimensions: {file.name}")
            source_dimensions = (width, height, length)
            if width*height*length > 220000:
                width, height, length = (min(size, 40) for size in source_dimensions)
            dx, dy, dz = ((original-clipped)//2 for original, clipped in zip(source_dimensions, (width,height,length)))
            palette = {}
            states = {}
            cached = {}
            blocks = array("H")
            for y in range(height):
                for z in range(length):
                    for x in range(width):
                        block = region[x+dx, y+dy, z+dz]
                        if block in cached:
                            blocks.append(cached[block])
                            continue
                        state = block.to_block_state_identifier()
                        if state not in palette:
                            palette[state] = len(palette)
                            states[palette[state]] = state
                        cached[block] = palette[state]
                        blocks.append(palette[state])
            textures = [quad["tex"] for state in palette if render.base_name(state) not in render.EMPTY_BLOCKS
                        for quad in assets.bake_quads(state)]
            atlas, uv_map = render.pack_atlas(textures, assets)
            positions, uv, colors = render.build_ingame_mesh(width, height, length, blocks, states, assets, uv_map)
            views = viewer.render(positions, uv, colors, atlas, render.cameras((width, height, length), 0))
            image = views[0].convert("RGB")
            background = Image.new("RGB", image.size, image.getpixel((0, 0)))
            box = ImageChops.difference(image, background).getbbox()
            if box is None:
                raise ValueError(f"Empty preview image: {file.name}")
            crop = image.crop(box)
            crop.thumbnail((430, 430), Image.Resampling.LANCZOS)
            background.paste(crop, ((512-crop.width)//2, (512-crop.height)//2))
            background.save(output)
            print(file.stem)
    finally:
        assets.close()


if __name__ == "__main__":
    main()
