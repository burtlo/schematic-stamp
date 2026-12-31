#!/usr/bin/env python3
"""
Render a Sponge v2 .schem with vanilla Minecraft block models and textures.

Uses the installed 26.2 client jar so newer blocks match the in-game look.
Exports four separate preview PNGs (preview_0.png … preview_3.png).

Usage:
  py -3.13 render_ingame_preview.py --schem library/boats/foo/schematic.schem
  py -3.13 render_ingame_preview.py --library --category boats
  py -3.13 render_ingame_preview.py --library
"""
from __future__ import annotations

import argparse
import math
import os
import time
from array import array
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import glm
import moderngl
import numpy as np
from PIL import Image

import stamp_config
from mc_block_models import DEFAULT_JAR, MinecraftAssets, load_assets, missing_texture
from picture_angle import LENS, VERSION, front_side, looks_from
from picture_shade import LIFT, shade
from schem_io import EMPTY_BLOCKS, library_categories, generated_dir, idx_xyz, load_schem, load_stands
from armor_stand import Stand

# Drawing several stamps at once pays for starting the workers from about this many on.
WORTH_WORKERS = 60
MOST_WORKERS = 6
SMOOTH = 2
SKY = (0.47, 0.65, 1.0, 1.0)

CULL_DELTA = {
    "east": (1, 0, 0),
    "west": (-1, 0, 0),
    "up": (0, 1, 0),
    "down": (0, -1, 0),
    "south": (0, 0, 1),
    "north": (0, 0, -1),
}


def cameras(size: tuple[int, int, int], side: int) -> list[tuple[glm.vec3, glm.vec3, float]]:
    return [(glm.vec3(*eye), glm.vec3(0.0, 1.0, 0.0), LENS) for eye in looks_from(size, side)]


def base_name(state: str) -> str:
    return state.split("[", 1)[0]


def pack_atlas(
    tex_ids: list[str],
    assets: MinecraftAssets,
    *,
    mips: bool = False,
) -> tuple[Image.Image, dict[str, tuple[float, float, float, float]]]:
    """All sprites on one sheet, and where each is. With `mips`, spaced so that `atlas_mips` can halve the sheet."""
    unique = list(dict.fromkeys(tex_ids))
    n = max(1, len(unique))
    cols = max(1, int(math.ceil(math.sqrt(n))))
    rows = int(math.ceil(n / cols))
    tiles = [missing_texture() if key == "__missing__" else assets.load_texture(key) for key in unique]
    # Each sprite gets a border copying its own edge, so a face's edge never samples the next sprite.
    size = max((im.width for im in tiles), default=16)
    border = size // 4 if mips else 1
    cell = size + 2 * border
    atlas = Image.new("RGBA", (cols * cell, rows * cell), (0, 0, 0, 0))
    uv_map: dict[str, tuple[float, float, float, float]] = {}
    tw, th = atlas.size
    for i, tex_id in enumerate(unique):
        row, col = divmod(i, cols)
        x0, y0 = col * cell + border, row * cell + border
        im = tiles[i]
        if im.size != (size, size):
            im = im.resize((size, size), Image.Resampling.NEAREST)
        atlas.paste(_with_border(im, border), (x0 - border, y0 - border))
        uv_map[tex_id] = (x0 / tw, y0 / th, (x0 + size) / tw, (y0 + size) / th)
    return atlas, uv_map


def _with_border(im: Image.Image, border: int = 1) -> Image.Image:
    """The sprite with its outermost pixels repeated further out on every side."""
    return Image.fromarray(np.pad(np.asarray(im), ((border, border), (border, border), (0, 0)), mode="edge"))


def atlas_mips(atlas: Image.Image, size: int) -> list[Image.Image]:
    """Smaller copies of a sheet packed with `mips`, each half the last, until its `size` pixel sprites are 4 across.

    Colors are averaged as light, leaving out see-through pixels. A sprite that is only ever solid or see-through stays
    so and keeps about as many solid pixels, or leaves and flowers would turn to solid blocks or vanish from afar.
    """
    cell = size + 2 * (size // 4)
    full = np.asarray(atlas, dtype="f4") / 255
    cols, rows = atlas.width // cell, atlas.height // cell
    # Every sprite by itself, without its border: row, column, y, x, channel.
    border = size // 4
    sprites = full.reshape(rows, cell, cols, cell, 4).swapaxes(1, 2)[:, :, border:border + size, border:border + size]
    inner = sprites[..., 3]
    cutout = ((inner == 0) | (inner == 1)).all(axis=(2, 3))
    covered = inner.mean(axis=(2, 3))
    out = []
    step = 2
    while size // step >= 4:
        n, b, c = size // step, border // step, cell // step
        blocks = sprites.reshape(rows, cols, n, step, n, step, 4)
        alpha = blocks[..., 3].mean(axis=(3, 5))
        light = (blocks[..., :3] ** 2.2 * blocks[..., 3:]).mean(axis=(3, 5))
        color = (light / np.maximum(alpha, 1e-6)[..., None]) ** (1 / 2.2)
        for row, col in np.argwhere(cutout):
            sprite = alpha[row, col]
            keep = max(1, round(float(covered[row, col]) * n * n)) if covered[row, col] else 0
            solid = np.zeros(n * n, dtype="f4")
            solid[np.argsort(-sprite, axis=None, kind="stable")[:keep]] = 1
            alpha[row, col] = solid.reshape(n, n)
        level = np.concatenate([color, alpha[..., None]], axis=-1)
        level = np.pad(level, ((0, 0), (0, 0), (b, b), (b, b), (0, 0)), mode="edge").swapaxes(1, 2).reshape(rows * c, cols * c, 4)
        out.append(Image.fromarray((level * 255).round().clip(0, 255).astype("u1")))
        step *= 2
    return out


def _cull_neighbor_ok(
    face: str | None,
    x: int,
    y: int,
    z: int,
    width: int,
    height: int,
    length: int,
    arr: array,
    idx_to_name: dict[int, str],
    assets: MinecraftAssets,
) -> bool:
    if not face or face not in CULL_DELTA:
        return True
    dx, dy, dz = CULL_DELTA[face]
    nx, ny, nz = x + dx, y + dy, z + dz
    if nx < 0 or ny < 0 or nz < 0 or nx >= width or ny >= height or nz >= length:
        return True
    nstate = idx_to_name[arr[idx_xyz(nx, ny, nz, width, length)]]
    if base_name(nstate) in EMPTY_BLOCKS:
        return True
    return not assets.is_opaque(nstate)


def build_ingame_mesh(
    width: int,
    height: int,
    length: int,
    arr: array,
    idx_to_name: dict[int, str],
    assets: MinecraftAssets,
    uv_map: dict[str, tuple[float, float, float, float]],
    stands: list[Stand] = [],
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    verts: list[tuple[float, float, float]] = []
    uvs: list[tuple[float, float]] = []
    cols: list[tuple[float, float, float]] = []
    tris = ((0, 1, 2), (0, 2, 3))

    def add(quad: dict, x: float, y: float, z: float) -> None:
        u0, v0, u1, v1 = uv_map[quad["tex"]]
        ru, rv = u1 - u0, v1 - v0
        color = tuple(channel * quad["shade"] for channel in quad["tint"])
        for corners in tris:
            for k in corners:
                px, py, pz = quad["verts"][k]
                uu, vv = quad["uvs"][k]
                verts.append((px + x, py + y, pz + z))
                uvs.append((u0 + (uu / 16.0) * ru, v0 + (vv / 16.0) * rv))
                cols.append(color)

    for z in range(length):
        for y in range(height):
            for x in range(width):
                state = idx_to_name[arr[idx_xyz(x, y, z, width, length)]]
                if base_name(state) in EMPTY_BLOCKS:
                    continue
                for quad in assets.bake_quads(state):
                    if quad.get("cull") and not _cull_neighbor_ok(
                        quad["cull"],
                        x,
                        y,
                        z,
                        width,
                        height,
                        length,
                        arr,
                        idx_to_name,
                        assets,
                    ):
                        continue
                    add(quad, x, y, z)
    for stand in stands:
        for quad in assets.bake_quads(stand.state):
            add(quad, stand.x - 0.5, stand.y, stand.z - 0.5)

    if not verts:
        raise ValueError("No geometry (empty schematic?)")
    at = np.array(verts, dtype="f4")
    corners = at.reshape(-1, 3, 3)
    normals = np.cross(corners[:, 1] - corners[:, 0], corners[:, 2] - corners[:, 0])
    normals /= np.maximum(np.linalg.norm(normals, axis=1, keepdims=True), 1e-6)
    opaque = np.zeros(max(idx_to_name) + 1, dtype=bool)
    for number, state in idx_to_name.items():
        opaque[number] = base_name(state) not in EMPTY_BLOCKS and assets.is_opaque(state)
    # Blocks are stored by height, then length, then width.
    solid = opaque[np.asarray(arr)].reshape(height, length, width).transpose(2, 0, 1)
    light = shade(solid, at, np.repeat(normals, 3, axis=0)) * LIFT
    return at, np.array(uvs, dtype="f4"), np.array(cols, dtype="f4") * light[:, None]


class ViewRenderer:
    """Reuse one standalone GL context across a batch of schematics."""

    def __init__(self, size: int) -> None:
        self.shown = size
        # Drawn larger and scaled down, which smooths the edges and keeps far off textures from turning into speckle.
        self.size = size = size * SMOOTH
        self.ctx = moderngl.create_context(standalone=True)
        depth = self.ctx.depth_texture((size, size))
        color = self.ctx.texture((size, size), 4)
        self.fbo = self.ctx.framebuffer(color_attachments=[color], depth_attachment=depth)
        self.prog = self.ctx.program(
            vertex_shader="""
                #version 330
                in vec3 in_pos;
                in vec2 in_uv;
                in vec3 in_col;
                uniform mat4 u_mvp;
                out vec2 v_uv;
                out vec3 v_col;
                void main() {
                    v_uv = in_uv;
                    v_col = in_col;
                    gl_Position = u_mvp * vec4(in_pos, 1.0);
                }
            """,
            fragment_shader="""
                #version 330
                uniform sampler2D u_tex;
                in vec2 v_uv;
                in vec3 v_col;
                out vec4 f_color;
                void main() {
                    vec4 c = texture(u_tex, v_uv);
                    if (c.a < 0.08) discard;
                    f_color = vec4(c.rgb * v_col, c.a);
                }
            """,
        )

    def render(
        self,
        positions: np.ndarray,
        texcoords: np.ndarray,
        colors: np.ndarray,
        atlas: Image.Image,
        eyes: list[tuple[glm.vec3, glm.vec3, float]],
    ) -> list[Image.Image]:
        ctx = self.ctx
        tex = ctx.texture(atlas.size, 4, atlas.tobytes("raw", "RGBA", 0, 1))
        tex.filter = (moderngl.NEAREST, moderngl.NEAREST)
        tex.repeat_x = False
        tex.repeat_y = False
        vbo = ctx.buffer(np.hstack([positions, texcoords, colors]).astype("f4").tobytes())
        vao = ctx.vertex_array(self.prog, [(vbo, "3f 2f 3f", "in_pos", "in_uv", "in_col")])

        mn = positions.min(axis=0)
        mx = positions.max(axis=0)
        center = (mn + mx) * 0.5
        model = glm.translate(
            glm.mat4(1.0),
            glm.vec3(-float(center[0]), -float(center[1]), -float(center[2])),
        )
        extent = float(np.linalg.norm(mx - mn)) + 1e-3
        scale = extent * 1.2
        span = [float(n) for n in mx - mn]

        images: list[Image.Image] = []
        for eye, up, fovy in eyes:
            view = glm.lookAt(glm.normalize(eye) * scale, glm.vec3(0.0, 0.0, 0.0), up)
            # Long, thin builds reach out of the picture at their near end: step back until all of it is in.
            away, corners = scale, [glm.vec3(x, y, z) * 0.5 for x in (-span[0], span[0]) for y in (-span[1], span[1]) for z in (-span[2], span[2])]
            lens = 0.92 * math.tan(math.radians(fovy) / 2)
            while not all(max(abs(p.x), abs(p.y)) <= -p.z * lens for p in (glm.vec3(view * glm.vec4(c, 1.0)) for c in corners)):
                away *= 1.03
                view = glm.lookAt(glm.normalize(eye) * away, glm.vec3(0.0, 0.0, 0.0), up)
            proj = glm.perspective(glm.radians(fovy), 1.0, max(0.04, extent * 0.02), extent * 50.0)
            mvp = proj * view * model
            mvp_flat = np.ctypeslib.as_array(glm.value_ptr(mvp), shape=(16,))
            self.prog["u_mvp"].write(mvp_flat.tobytes())
            self.prog["u_tex"].value = 0
            tex.use(location=0)
            self.fbo.use()
            ctx.enable(moderngl.DEPTH_TEST)
            ctx.enable(moderngl.BLEND)
            ctx.blend_func = moderngl.SRC_ALPHA, moderngl.ONE_MINUS_SRC_ALPHA
            ctx.disable(moderngl.CULL_FACE)
            ctx.clear(*SKY, depth=1.0)
            vao.render()
            img = Image.frombytes("RGBA", (self.size, self.size), self.fbo.read(components=4))
            images.append(img.transpose(Image.FLIP_TOP_BOTTOM).resize((self.shown, self.shown), Image.BOX))
        vao.release()
        vbo.release()
        tex.release()
        return images


def render_schematic_ingame(
    schem_path: Path,
    out_dir: Path,
    assets: MinecraftAssets,
    viewer: ViewRenderer,
) -> None:
    width, height, length, arr, idx_to_name = load_schem(schem_path)
    used: list[str] = []
    for z in range(length):
        for y in range(height):
            for x in range(width):
                state = idx_to_name[arr[idx_xyz(x, y, z, width, length)]]
                if base_name(state) in EMPTY_BLOCKS:
                    continue
                for quad in assets.bake_quads(state):
                    used.append(quad["tex"])
    stands = load_stands(schem_path)
    used += [quad["tex"] for stand in stands for quad in assets.bake_quads(stand.state)]
    atlas, uv_map = pack_atlas(used, assets)
    pos, uv, col = build_ingame_mesh(width, height, length, arr, idx_to_name, assets, uv_map, stands)
    side = front_side(width, length, arr, idx_to_name)
    eyes = cameras((width, height, length), side)
    imgs = viewer.render(pos, uv, col, atlas, eyes)
    out_dir = generated_dir(out_dir, create=True)
    for i, img in enumerate(imgs):
        img.save(out_dir / f"preview_{i}.png", "PNG")
    from make_thumbs import write_thumb  # grid thumbnail alongside the previews

    write_thumb(out_dir, force=True, side=side)


def iter_library_schems(library: Path, category: str | None) -> list[Path]:
    cats = [category] if category else library_categories(library)
    paths: list[Path] = []
    for cat in cats:
        cat_dir = library / cat
        if not cat_dir.is_dir():
            continue
        for stamp_dir in sorted(cat_dir.iterdir()):
            if not stamp_dir.is_dir():
                continue
            schem = stamp_dir / "schematic.schem"
            if schem.is_file():
                paths.append(schem)
    return paths


def look_changed_at(folder: Path) -> float:
    """When this category's previews last changed resource pack or angle; previews older than that are stale.

    The time is kept in folder/.render-pack, so an interrupted re-render picks up where it stopped.
    """
    marker = folder / ".render-pack"
    signature = f"{stamp_config.pack_signature()} angle {VERSION}"
    try:
        saved, since = marker.read_text(encoding="utf-8").split("\n")[:2]
        if saved == signature:
            return float(since)
    except (OSError, ValueError):
        pass
    folder.mkdir(parents=True, exist_ok=True)
    now = time.time()
    marker.write_text(f"{signature}\n{now}\n", encoding="utf-8")
    return now


def resolve_schem_arg(schem: Path, library: Path) -> tuple[Path, Path]:
    if schem.is_file() and schem.suffix.lower() == ".schem":
        return schem, schem.parent
    if schem.is_dir():
        direct = schem / "schematic.schem"
        if direct.is_file():
            return direct, schem
    candidate = library / schem / "schematic.schem"
    if candidate.is_file():
        return candidate, candidate.parent
    raise FileNotFoundError(f"Missing schematic: {schem}")


def try_render(path: Path, assets: MinecraftAssets, viewer: ViewRenderer) -> tuple[Path, str | None]:
    """Draw one stamp; returns what went wrong, or None."""
    try:
        render_schematic_ingame(path, path.parent, assets, viewer)
        return path, None
    except Exception as exc:
        return path, str(exc) or type(exc).__name__


_worker: tuple[MinecraftAssets, ViewRenderer] | None = None


def _start_worker(jar: Path, size: int) -> None:
    global _worker
    _worker = load_assets(jar), ViewRenderer(size)


def _render_in_worker(path: Path) -> tuple[Path, str | None]:
    return try_render(path, *_worker)


def render_all(paths: list[Path], args: argparse.Namespace, assets: MinecraftAssets, viewer: ViewRenderer):
    """Draw the stamps as they come, several at once when there are many."""
    workers = min(MOST_WORKERS, (os.cpu_count() or 1) // 2)
    if len(paths) < WORTH_WORKERS or workers < 2:
        yield from (try_render(path, assets, viewer) for path in paths)
        return
    with ProcessPoolExecutor(workers, initializer=_start_worker, initargs=(args.jar, args.size)) as pool:
        yield from pool.map(_render_in_worker, paths, chunksize=8)


def main() -> None:
    repo = Path(__file__).resolve().parent.parent
    parser = argparse.ArgumentParser(description="In-game-look schematic previews.")
    parser.add_argument("--schem", type=Path, help="Package dir or schematic.schem file")
    parser.add_argument("--library", action="store_true", help="Batch-render library stamps")
    parser.add_argument("--category", help="With --library, only this folder (e.g. boats)")
    parser.add_argument("--size", type=int, default=512, help="Pixels per camera view")
    parser.add_argument("--jar", type=Path, default=DEFAULT_JAR)
    parser.add_argument(
        "--library-root",
        type=Path,
        default=repo / "library",
        help="Library root for --library batch mode",
    )
    parser.add_argument("--only-stale", action="store_true",
                        help="With --library, skip stamps whose previews are newer than their schematic")
    args = parser.parse_args()
    assets = load_assets(args.jar)
    if stamp_config.resource_pack():
        print(f"Resource pack: {stamp_config.resource_pack().name}")
    viewer = ViewRenderer(args.size)

    if args.library:
        paths = iter_library_schems(args.library_root, args.category)
        if args.only_stale:
            switched: dict[Path, float] = {}

            def stale(path: Path) -> bool:
                last = generated_dir(path.parent) / "preview_3.png"
                folder = last.parent.parent
                if folder not in switched:
                    switched[folder] = look_changed_at(folder)
                return not last.is_file() or last.stat().st_mtime < max(path.stat().st_mtime, switched[folder])
            total = len(paths)
            paths = [path for path in paths if stale(path)]
            print(f"{total - len(paths)} of {total} stamps have up-to-date previews")
            if not paths:
                assets.close()
                return
        if not paths:
            raise SystemExit("No library schematics found")
        ok = 0
        failed: list[str] = []
        for i, (path, problem) in enumerate(render_all(paths, args, assets, viewer)):
            if problem is None:
                print(f"[{i + 1}/{len(paths)}] {path.parent.name} -> preview_0..3.png")
                ok += 1
            else:
                failed.append(f"{path}: {problem}")
                print(f"[{i + 1}/{len(paths)}] FAIL {path.parent.name}: {problem}")
        print(f"\nDone: {ok}/{len(paths)}")
        if failed:
            print("Failed:", *failed[:15], sep="\n  ")
        assets.close()
        return

    if not args.schem:
        raise SystemExit("Pass --schem PATH or --library")
    schem_path, out_dir = resolve_schem_arg(args.schem, args.library_root)
    render_schematic_ingame(schem_path, out_dir, assets, viewer)
    print(f"Render: {generated_dir(out_dir) / 'preview_0.png'} … preview_3.png")
    assets.close()


if __name__ == "__main__":
    main()
