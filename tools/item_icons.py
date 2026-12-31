"""
Render Minecraft inventory-style item icons from the client jar.

Generated items (doors, buckets, tripwire hooks) use their layer0 sprite.
Block items are drawn with the GUI isometric transform used in the inventory.
"""
from __future__ import annotations

import json
import math
from pathlib import Path

import numpy as np
from PIL import Image

from mc_block_models import (
    PLAINS_FOLIAGE,
    PLAINS_GRASS,
    MinecraftAssets,
    missing_texture,
)
import stamp_config
from schem_io import generated_dir, to_item_id

ICON_SIZE = 32
GUI_PITCH = 30.0
GUI_YAW = 225.0
DEFAULT_GUI_ROTATION = (30.0, 225.0, 0.0)


def unpack_color(value: object) -> tuple[float, float, float]:
    raw = int(value) & 0xFFFFFFFF
    return ((raw >> 16) & 255) / 255.0, ((raw >> 8) & 255) / 255.0, (raw & 255) / 255.0


def tint_from_entry(entry: dict) -> tuple[float, float, float]:
    typ = str(entry.get("type", ""))
    if typ.endswith("constant"):
        return unpack_color(entry.get("value", 0xFFFFFF))
    if "foliage" in typ or "birch" in typ or "spruce" in typ:
        return PLAINS_FOLIAGE
    if "grass" in typ:
        return PLAINS_GRASS
    return (1.0, 1.0, 1.0)


def extract_item_model(node: object) -> tuple[str | None, list[tuple[float, float, float]]]:
    """Return (model id, tints) from a 26.2 items/*.json payload."""
    if not isinstance(node, dict):
        return None, []
    inner = node.get("model")
    if isinstance(inner, dict) and "type" in inner and "type" not in node:
        return extract_item_model(inner)
    typ = str(node.get("type", ""))
    tints = [tint_from_entry(entry) for entry in node.get("tints") or [] if isinstance(entry, dict)]
    if typ.endswith(":model") or typ == "minecraft:model":
        model = node.get("model")
        if isinstance(model, str):
            return model, tints
        if isinstance(model, dict):
            return extract_item_model(model)
    if typ.endswith(":select") or typ.endswith(":condition") or typ.endswith(":range_dispatch"):
        for key in ("fallback", "on_false", "on_true"):
            found, nested = extract_item_model(node.get(key))
            if found:
                return found, nested or tints
        entries = node.get("entries") or []
        if entries:  # A compass has no fallback: its first entry points north.
            return extract_item_model(entries[0])
    if typ.endswith(":composite"):
        models = node.get("models") or []
        if models:
            return extract_item_model(models[0])
    if typ.endswith(":special"):
        base = node.get("base")
        if isinstance(base, str):
            return base, tints
        return extract_item_model(node.get("model"))
    if isinstance(inner, str):
        return inner, tints
    return None, tints


def adjust_gui_rotation(_model_id: str, rotation: tuple[float, float, float]) -> tuple[float, float, float]:
    return rotation


def read_gui_rotation(assets: MinecraftAssets, model_id: str) -> tuple[float, float, float]:
    current = model_id.replace("minecraft:", "")
    if current and "/" not in current and not current.startswith("builtin/"):
        current = f"block/{current}"
    found: tuple[float, float, float] | None = None
    seen: set[str] = set()
    while current and current not in seen and not current.startswith("builtin/"):
        seen.add(current)
        data = assets._read_json(f"models/{current}.json")  # noqa: SLF001
        if data is None:
            break
        gui = (data.get("display") or {}).get("gui") or {}
        rot = gui.get("rotation")
        if found is None and isinstance(rot, list) and len(rot) >= 2:
            found = (float(rot[0]), float(rot[1]), float(rot[2]) if len(rot) > 2 else 0.0)
        parent = data.get("parent")
        current = str(parent).replace("minecraft:", "") if parent else ""
        if current and "/" not in current and not current.startswith("builtin/"):
            current = f"block/{current}"
    return found or DEFAULT_GUI_ROTATION


def _rot_gui(
    x: float,
    y: float,
    z: float,
    pitch: float = GUI_PITCH,
    yaw: float = GUI_YAW,
    roll: float = 0.0,
) -> tuple[float, float, float]:
    """Minecraft ItemTransform / JOML rotationXYZ (degrees)."""
    # GUI looks down at the top; JOML +X here would show the underside.
    sx, cx = math.sin(math.radians(-pitch)), math.cos(math.radians(-pitch))
    sy, cy = math.sin(math.radians(yaw)), math.cos(math.radians(yaw))
    sz, cz = math.sin(math.radians(roll)), math.cos(math.radians(roll))
    # Column-major rotationXYZ from JOML, applied as M * (x, y, z).
    x2 = cy * cz * x + cy * sz * y + sy * z
    y2 = (sx * sy * cz + cx * sz) * x + (sx * sy * sz + cx * cz) * y + (-sx * cy) * z
    z2 = (-cx * sy * cz + sx * sz) * x + (-cx * sy * sz + sx * cz) * y + (cx * cy) * z
    return x2, y2, z2


def tint_image(im: Image.Image, tint: tuple[float, float, float]) -> Image.Image:
    arr = np.asarray(im.convert("RGBA"), dtype=np.float32)
    arr[..., 0] *= tint[0]
    arr[..., 1] *= tint[1]
    arr[..., 2] *= tint[2]
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), "RGBA")


def render_generated(assets: MinecraftAssets, textures: dict[str, str], tints: list[tuple[float, float, float]], size: int = ICON_SIZE) -> Image.Image:
    layers: list[Image.Image] = []
    for index in range(5):
        key = f"layer{index}"
        if key not in textures:
            break
        layer = assets.load_texture(textures[key]).copy().convert("RGBA")
        if index < len(tints) and tints[index] != (1.0, 1.0, 1.0):
            layer = tint_image(layer, tints[index])
        layers.append(layer)
    if not layers:
        return missing_texture().resize((size, size), Image.Resampling.NEAREST)
    out = Image.new("RGBA", layers[0].size, (0, 0, 0, 0))
    for layer in layers:
        if layer.size != out.size:
            layer = layer.resize(out.size, Image.Resampling.NEAREST)
        out = Image.alpha_composite(out, layer)
    return out.resize((size, size), Image.Resampling.NEAREST)


def _fill_triangle(
    color: np.ndarray,
    zbuf: np.ndarray,
    pts: list[tuple[float, float, float]],
    uvs: list[tuple[float, float]],
    texture: np.ndarray,
    shade: float,
    tint: tuple[float, float, float],
) -> None:
    (ax, ay, az), (bx, by, bz), (cx, cy, cz) = pts
    den = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay)
    if abs(den) < 1e-8:
        return
    size = color.shape[0]
    minx = max(0, int(math.floor(min(ax, bx, cx))))
    maxx = min(size - 1, int(math.ceil(max(ax, bx, cx))))
    miny = max(0, int(math.floor(min(ay, by, cy))))
    maxy = min(size - 1, int(math.ceil(max(ay, by, cy))))
    if minx > maxx or miny > maxy:
        return
    th, tw = texture.shape[0], texture.shape[1]
    for py in range(miny, maxy + 1):
        for px in range(minx, maxx + 1):
            v = ((px + 0.5 - ax) * (cy - ay) - (cx - ax) * (py + 0.5 - ay)) / den
            w = ((bx - ax) * (py + 0.5 - ay) - (px + 0.5 - ax) * (by - ay)) / den
            u = 1.0 - v - w
            if u < -1e-4 or v < -1e-4 or w < -1e-4:
                continue
            depth = -(u * az + v * bz + w * cz)
            if depth < zbuf[py, px]:
                continue
            uu = u * uvs[0][0] + v * uvs[1][0] + w * uvs[2][0]
            vv = u * uvs[0][1] + v * uvs[1][1] + w * uvs[2][1]
            tx = int(np.clip(math.floor((uu / 16.0) * tw), 0, tw - 1))
            ty = int(np.clip(math.floor((vv / 16.0) * th), 0, th - 1))
            pixel = texture[ty, tx]
            if pixel[3] < 16:
                continue
            zbuf[py, px] = depth
            color[py, px, 0] = pixel[0] * shade * tint[0]
            color[py, px, 1] = pixel[1] * shade * tint[1]
            color[py, px, 2] = pixel[2] * shade * tint[2]
            color[py, px, 3] = pixel[3]


def gui_projection_frame(
    rotation: tuple[float, float, float],
    pad_ratio: float = 0.08,
) -> tuple[float, float, float, float]:
    """Orthographic bounds of a unit cube after the inventory GUI transform.

    Minecraft keeps every block item at this scale. Tight-fitting the mesh
    zooms stairs and flattens trapdoors into a plate.
    """
    pitch, yaw, roll = rotation
    corners = [(x, y, z) for x in (-0.5, 0.5) for y in (-0.5, 0.5) for z in (-0.5, 0.5)]
    pts = [_rot_gui(x, y, z, pitch, yaw, roll) for x, y, z in corners]
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    minx, maxx = min(xs), max(xs)
    miny, maxy = min(ys), max(ys)
    span = max(maxx - minx, maxy - miny, 1e-6)
    pad = span * pad_ratio
    minx -= pad
    maxx += pad
    miny -= pad
    maxy += pad
    span = max(maxx - minx, maxy - miny)
    mid_x = (minx + maxx) / 2
    mid_y = (miny + maxy) / 2
    half = span / 2
    return mid_x - half, mid_y - half, mid_y + half, span


def render_gui_icon(
    quads: list[dict],
    assets: MinecraftAssets,
    size: int = ICON_SIZE,
    rotation: tuple[float, float, float] = DEFAULT_GUI_ROTATION,
) -> Image.Image:
    if not quads:
        return missing_texture().resize((size, size), Image.Resampling.NEAREST)
    pitch, yaw, roll = rotation
    rotated: list[tuple[dict, list[tuple[float, float, float]]]] = []
    for quad in quads:
        pts = [_rot_gui(v[0] - 0.5, v[1] - 0.5, v[2] - 0.5, pitch, yaw, roll) for v in quad["verts"]]
        rotated.append((quad, pts))
    minx, _miny, maxy, span = gui_projection_frame(rotation)
    ox, oy = _center_mesh_in_frame(rotated, minx, maxy, span)
    color = np.zeros((size, size, 4), dtype=np.float32)
    zbuf = np.full((size, size), -1e9, dtype=np.float32)
    tex_cache: dict[str, np.ndarray] = {}
    for quad, pts in rotated:
        mapped = [
            (
                (p[0] + ox - minx) / span * (size - 1),
                (maxy - (p[1] + oy)) / span * (size - 1),
                p[2],
            )
            for p in pts
        ]
        tex_id = str(quad.get("tex") or "__missing__")
        if tex_id not in tex_cache:
            im = missing_texture() if tex_id == "__missing__" else assets.load_texture(tex_id)
            tex_cache[tex_id] = np.asarray(im.convert("RGBA"), dtype=np.float32)
        texture = tex_cache[tex_id]
        shade = float(quad.get("shade", 1.0))
        tint = tuple(quad.get("tint") or (1.0, 1.0, 1.0))
        uvs = list(quad["uvs"])
        _fill_triangle(color, zbuf, [mapped[0], mapped[1], mapped[2]], [uvs[0], uvs[1], uvs[2]], texture, shade, tint)
        _fill_triangle(color, zbuf, [mapped[0], mapped[2], mapped[3]], [uvs[0], uvs[2], uvs[3]], texture, shade, tint)
    return Image.fromarray(np.clip(color, 0, 255).astype(np.uint8))


def _center_mesh_in_frame(
    rotated: list[tuple[dict, list[tuple[float, float, float]]]],
    minx: float,
    maxy: float,
    span: float,
) -> tuple[float, float]:
    """Keep cube scale, but sit the item in the middle of the square slot."""
    xs = [p[0] for _quad, pts in rotated for p in pts]
    ys = [p[1] for _quad, pts in rotated for p in pts]
    if not xs:
        return 0.0, 0.0
    mesh_cx = (min(xs) + max(xs)) / 2
    mesh_cy = (min(ys) + max(ys)) / 2
    return (minx + span / 2) - mesh_cx, (maxy - span / 2) - mesh_cy


# Blocks with no item of their own show the item you place them with: carrots are planted from a carrot.
PLACED_FROM = {
    "carrots": "carrot",
    "potatoes": "potato",
    "beetroots": "beetroot_seeds",
    "cocoa": "cocoa_beans",
    "sweet_berry_bush": "sweet_berries",
    "pitcher_crop": "pitcher_pod",
    "torchflower_crop": "torchflower_seeds",
    "melon_stem": "melon_seeds",
    "attached_melon_stem": "melon_seeds",
    "pumpkin_stem": "pumpkin_seeds",
    "attached_pumpkin_stem": "pumpkin_seeds",
    "cave_vines": "glow_berries",
    "cave_vines_plant": "glow_berries",
    "big_dripleaf_stem": "big_dripleaf",
    "redstone_wire": "redstone",
    "tripwire": "string",
    "water_cauldron": "cauldron",
    "lava_cauldron": "cauldron",
    "powder_snow_cauldron": "cauldron",
    "chain": "iron_chain",
}


# Blocks with no item at all whose shape makes no readable icon: show the texture flat.
FLAT_ICONS = {"fire": "block/fire_0", "soul_fire": "block/soul_fire_0"}


def _item_path(item_id: str) -> str:
    _ns, _, path = item_id.partition(":")
    path = path or item_id.replace("minecraft:", "")
    return PLACED_FROM.get(path, path)


def render_item_icon(assets: MinecraftAssets, item_id: str, size: int = ICON_SIZE) -> Image.Image:
    path = _item_path(item_id)
    if path in FLAT_ICONS:
        return render_generated(assets, {"layer0": FLAT_ICONS[path]}, [], size)
    spec = assets._read_json(f"items/{path}.json")  # noqa: SLF001 — jar item definitions
    model_id, tints = extract_item_model(spec or {})
    rotation = adjust_gui_rotation(model_id, read_gui_rotation(assets, model_id)) if model_id else adjust_gui_rotation("", DEFAULT_GUI_ROTATION)
    if model_id:
        resolved = assets.resolve_model(model_id)
        if resolved["elements"]:
            quads: list[dict] = []
            for elem in resolved["elements"]:
                quads.extend(assets._element_quads(elem, resolved["textures"], 0, 0, False))  # noqa: SLF001
            if quads:
                return render_gui_icon(quads, assets, size, rotation)
        if any(key.startswith("layer") for key in resolved["textures"]):
            return render_generated(assets, resolved["textures"], tints, size)
    state = "minecraft:shield[facing=south]" if path == "shield" else item_id
    return render_gui_icon(assets.bake_quads(state), assets, size, rotation)


def pack_item_icons(icons: dict[str, Image.Image], cell: int = ICON_SIZE) -> tuple[Image.Image, dict[str, list[int]]]:
    ids = sorted(icons)
    n = max(1, len(ids))
    cols = max(1, int(math.ceil(math.sqrt(n))))
    rows = int(math.ceil(n / cols))
    atlas = Image.new("RGBA", (cols * cell, rows * cell), (0, 0, 0, 0))
    positions: dict[str, list[int]] = {}
    for i, item_id in enumerate(ids):
        row, col = divmod(i, cols)
        x, y = col * cell, row * cell
        im = icons[item_id]
        if im.size != (cell, cell):
            im = im.resize((cell, cell), Image.Resampling.NEAREST)
        atlas.paste(im, (x, y))
        positions[item_id] = [x, y]
    return atlas, positions


def collect_item_ids_from_catalog(catalog_path: Path) -> list[str]:
    if not catalog_path.is_file():
        return []
    data = json.loads(catalog_path.read_text(encoding="utf-8"))
    ids: set[str] = set()
    for stamp in data.get("stamps") or []:
        for row in stamp.get("materials") or []:
            item_id = str(row.get("id") or "")
            if item_id:
                ids.add(item_id)
    return sorted(ids)


def collect_item_ids_from_library(library: Path) -> list[str]:
    """Every item id in the generated build/library/*/*/materials.json (the catalog no longer embeds materials)."""
    ids: set[str] = set()
    for path in generated_dir(library).glob("*/*/materials.json"):
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        rows = data.get("items") if isinstance(data, dict) else data  # older stamps: bare list
        for row in rows or []:
            item_id = str(row.get("id") or "") if isinstance(row, dict) else ""
            if item_id:
                ids.add(item_id)
    return sorted(ids)


def collect_item_ids_from_states(states: list[str], empty: set[str]) -> list[str]:
    ids: set[str] = set()
    for state in states:
        base = state.split("[", 1)[0]
        if base in empty:
            continue
        ids.add(to_item_id(base))
    return sorted(ids)


DEFAULT_INGAME_ICON_DIR = stamp_config.profile_dir("schematic-stamp-icons")


def load_ingame_icons(dump_dir: Path) -> dict[str, Image.Image]:
    """Load PNGs written by the in-game /stampicons command."""
    manifest_path = dump_dir / "manifest.json"
    if not manifest_path.is_file():
        return {}
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    icons: dict[str, Image.Image] = {}
    for item_id, rel in (manifest.get("icons") or {}).items():
        path = dump_dir / str(rel)
        if path.is_file():
            icons[str(item_id)] = Image.open(path).convert("RGBA")
    return icons


def export_item_icons(
    assets: MinecraftAssets,
    item_ids: list[str],
    out_dir: Path,
    size: int = ICON_SIZE,
    ingame_dir: Path | None = DEFAULT_INGAME_ICON_DIR,
) -> dict:
    dumped = load_ingame_icons(ingame_dir) if ingame_dir else {}
    icons: dict[str, Image.Image] = {}
    missing = 0
    for i, item_id in enumerate(item_ids, start=1):
        icon = dumped.get(item_id)
        if icon is None:
            icon = render_item_icon(assets, item_id, size)
            missing += 1
        icons[item_id] = icon
        if i % 50 == 0:
            print(f"item icons {i}/{len(item_ids)}")
    atlas, positions = pack_item_icons(icons, size)
    payload = {
        "cell": size,
        "atlas": "items.png",
        "width": atlas.size[0],
        "height": atlas.size[1],
        "icons": positions,
    }
    out_dir.mkdir(parents=True, exist_ok=True)
    atlas.save(out_dir / "items.png", "PNG")
    (out_dir / "items.json").write_text(
        json.dumps(payload, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    print(
        f"Wrote {out_dir / 'items.png'} ({atlas.size[0]}x{atlas.size[1]}, {len(positions)} icons, "
        f"{len(item_ids) - missing} in-game, {missing} generated)"
    )
    return payload
