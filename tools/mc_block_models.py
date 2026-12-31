#!/usr/bin/env python3
"""
Load vanilla blockstates, block models, and textures from a Minecraft client jar.

Used by render_ingame_preview.py so schematic previews use real in-game geometry
(stairs, slabs, trapdoors, fences, shelves) instead of solid cubes.
"""
from __future__ import annotations

import io
import json
import math
import zipfile
from functools import lru_cache
from pathlib import Path

from PIL import Image

import stamp_config
from armor_stand import ARMOR_STAND, BEE, CART, CUSHION, FACING_STEP, FISH, SHEEP, is_boat, stand_quads

DEFAULT_JAR = stamp_config.minecraft_jar()

# Minecraft face shading (smooth lighting off) — the distinctive in-game look.
# Blocks older schematics name by an id the game has since renamed.
RENAMED_BLOCKS = {"chain": "iron_chain"}

# Dye colours as the game tints banner cloth with them (DyeColor texture diffuse colours).
DYE_COLORS = {
    name: (int(hexv[0:2], 16) / 255, int(hexv[2:4], 16) / 255, int(hexv[4:6], 16) / 255)
    for name, hexv in {
        "white": "F9FFFE", "orange": "F9801D", "magenta": "C74EBD", "light_blue": "3AB3DA",
        "yellow": "FED83D", "lime": "80C71F", "pink": "F38BAA", "gray": "474F52",
        "light_gray": "9D9D97", "cyan": "169C9C", "purple": "8932B8", "blue": "3C44AA",
        "brown": "835432", "green": "5E7C16", "red": "B02E26", "black": "1D1D21",
    }.items()
}

PATTERN_STEP = 0.05
"""How much thicker each banner pattern is than the one under it, in sixteenths of a block."""


def banner_patterns(props: dict[str, str]) -> list[tuple[str, str]]:
    """`patterns=stripe_left:black+border:white` in a banner's state, which schem_io.load_schem adds from its block entity."""
    pairs = [tuple(part.split(":", 1)) for part in props.get("patterns", "").split("+") if ":" in part]
    return [(pattern, dye) for pattern, dye in pairs if dye in DYE_COLORS]


FACE_SHADE = {
    "up": 1.0,
    "down": 0.5,
    "north": 0.8,
    "south": 0.8,
    "west": 0.6,
    "east": 0.6,
}

FACE_NORMALS = {
    "east": (1.0, 0.0, 0.0),
    "west": (-1.0, 0.0, 0.0),
    "up": (0.0, 1.0, 0.0),
    "down": (0.0, -1.0, 0.0),
    "south": (0.0, 0.0, 1.0),
    "north": (0.0, 0.0, -1.0),
}

# Local 0/1 corners of an element, matching vanilla FaceBakery winding.
FACE_CORNERS = {
    "east": ((1, 0, 1), (1, 0, 0), (1, 1, 0), (1, 1, 1)),
    "west": ((0, 0, 0), (0, 0, 1), (0, 1, 1), (0, 1, 0)),
    "up": ((0, 1, 1), (1, 1, 1), (1, 1, 0), (0, 1, 0)),
    "down": ((0, 0, 0), (1, 0, 0), (1, 0, 1), (0, 0, 1)),
    "south": ((0, 0, 1), (1, 0, 1), (1, 1, 1), (0, 1, 1)),
    "north": ((1, 0, 0), (0, 0, 0), (0, 1, 0), (1, 1, 0)),
}

SEE_THROUGH_HINTS = (
    "glass",
    "leaves",
    "ice",
    "slime",
    "honey",
    "chest",
    "shulker",
    "spawner",
    "beacon",
)

PLAINS_GRASS = (0.57, 0.74, 0.35)
PLAINS_FOLIAGE = (0.47, 0.67, 0.18)
# What the game tints each kind of leaf with. Any other keeps the colors of its texture, even in a pack whose models
# ask for a tint.
LEAF_COLORS = {
    **{f"minecraft:{tree}_leaves": PLAINS_FOLIAGE for tree in ("oak", "jungle", "acacia", "dark_oak")},
    "minecraft:spruce_leaves": (0x61 / 255, 0x99 / 255, 0x61 / 255),
    "minecraft:birch_leaves": (0x80 / 255, 0xA7 / 255, 0x55 / 255),
    "minecraft:mangrove_leaves": (0x92 / 255, 0xC6 / 255, 0x48 / 255),
}
WATER_TINT = (0.25, 0.46, 0.89)


def redstone_wire_color(state: str) -> tuple[float, float, float]:
    """Dust colour for its power level, as the game computes it: dark red when off, bright when on."""
    power = 0
    if "power=" in state:
        power = int(state.split("power=", 1)[1].split(",", 1)[0].rstrip("]"))
    f = power / 15.0
    red = f * 0.6 + (0.4 if power > 0 else 0.3)
    green = min(max(f * f * 0.7 - 0.5, 0.0), 1.0)
    blue = min(max(f * f * 0.6 - 0.7, 0.0), 1.0)
    return (red, green, blue)


def chest_sheet_for(base: str) -> str | None:
    """Entity sheet for a chest block (plain, trapped, ender, or copper at any age, waxed or not)."""
    fixed = {
        "minecraft:chest": "entity/chest/normal",
        "minecraft:trapped_chest": "entity/chest/trapped",
        "minecraft:ender_chest": "entity/chest/ender",
    }
    if base in fixed:
        return fixed[base]
    name = base.removeprefix("minecraft:").removeprefix("waxed_")
    if name.endswith("copper_chest"):
        age = name.removesuffix("copper_chest").rstrip("_")
        return f"entity/chest/copper_{age}" if age else "entity/chest/copper"
    return None


# Some schematic exporters omit properties that were left at their defaults.
# Supply those values before matching either vanilla or resource-pack models.
MODEL_STATE_DEFAULTS = {
    "barrel": {"facing": "north", "open": "false"},
    "comparator": {"facing": "north", "mode": "compare", "powered": "false"},
    "dropper": {"facing": "north", "triggered": "false"},
    "hopper": {"facing": "down", "enabled": "true"},
    "redstone_lamp": {"lit": "false"},
    "redstone_torch": {"lit": "true"},
    "redstone_wall_torch": {"facing": "north", "lit": "true"},
    "redstone_wire": dict.fromkeys(("north", "east", "south", "west"), "none") | {"power": "0"},
    "repeater": {"facing": "north", "delay": "1", "locked": "false", "powered": "false"},
    "target": {"power": "0"},
}

RENAMED_BLOCKS = {"chain": "iron_chain"}
"""Blocks the game renamed: older schematics still use the old name."""


def parse_state(state: str) -> tuple[str, dict[str, str]]:
    base, _, rest = state.partition("[")
    props = MODEL_STATE_DEFAULTS.get(base.removeprefix("minecraft:"), {}).copy()
    for part in rest.rstrip("]").split(","):
        key, sep, value = part.partition("=")
        if sep:
            props[key.strip()] = value.strip()
    return base, props


def missing_texture() -> Image.Image:
    im = Image.new("RGBA", (16, 16))
    magenta = (246, 0, 246, 255)
    black = (0, 0, 0, 255)
    for y in range(16):
        for x in range(16):
            im.putpixel((x, y), magenta if (x < 8) == (y < 8) else black)
    return im


def _norm_model_id(model_id: str) -> str:
    mid = model_id.replace("minecraft:", "")
    if mid.startswith("block/") or mid.startswith("item/"):
        return mid
    if "/" not in mid:
        return f"block/{mid}"
    return mid


def _norm_tex_id(tex_id: str) -> str:
    tid = tex_id.replace("minecraft:", "")
    if tid.startswith("block/") or tid.startswith("item/") or tid.startswith("entity/"):
        return tid
    if "/" not in tid:
        return f"block/{tid}"
    return tid


def texture_sprite(value: object) -> str:
    """Resolve a 26.2 model texture value to a sprite path string."""
    if isinstance(value, dict):
        sprite = value.get("sprite") or value.get("texture")
        return str(sprite) if sprite else ""
    if isinstance(value, str):
        return value
    return ""


def _turned(vert: tuple, out: tuple[int, int, int], turn: int) -> tuple:
    """A point in a block turned about its middle, `turn` eighths clockwise as seen by someone `out` points at."""
    angle = -math.radians(45 * turn)
    x, y, z = (v - 0.5 for v in vert)
    a, b, c = out
    along = (x * a + y * b + z * c) * (1 - math.cos(angle))
    across = (b * z - c * y, c * x - a * z, a * y - b * x)
    return tuple(v * math.cos(angle) + w * math.sin(angle) + n * along + 0.5 for v, w, n in zip((x, y, z), across, out))


class MinecraftAssets:
    def __init__(self, jar_path: Path, resource_pack: Path | None = None) -> None:
        if not jar_path.is_file():
            raise FileNotFoundError(f"Minecraft jar not found: {jar_path}")
        self.jar_path = jar_path
        self._zip = zipfile.ZipFile(jar_path)
        self._pack = zipfile.ZipFile(resource_pack) if resource_pack else None
        self._json_cache: dict[str, dict] = {}
        self._tex_cache: dict[str, Image.Image] = {}
        self._resolved_models: dict[str, dict] = {}
        self._baked_states: dict[str, list[dict]] = {}
        self._opaque: dict[str, bool] = {}
        self._quad_cache: dict[str, list[dict]] = {}

    def close(self) -> None:
        if self._pack:
            self._pack.close()
        self._zip.close()

    def _read_asset(self, name: str) -> bytes:
        # Resolve every parent, model and texture separately, just like a pack overlay.
        if self._pack and name in self._pack.NameToInfo:
            return self._pack.read(name)
        return self._zip.read(name)

    def _read_json(self, asset_path: str) -> dict | None:
        hit = self._json_cache.get(asset_path)
        if hit is not None:
            return hit
        name = f"assets/minecraft/{asset_path}"
        try:
            data = json.loads(self._read_asset(name))
        except KeyError:
            return None
        self._json_cache[asset_path] = data
        return data

    def load_texture(self, tex_id: str) -> Image.Image:
        """A square tile, retaining pack detail up to 64px; `path@x,y,w,h` cuts that pixel region out of an entity sheet first."""
        path = _norm_tex_id(tex_id)
        hit = self._tex_cache.get(path)
        if hit is not None:
            return hit
        file_path, _, region = path.partition("@")
        zip_name = f"assets/minecraft/textures/{file_path}.png"
        try:
            im = Image.open(io.BytesIO(self._read_asset(zip_name))).convert("RGBA")
        except KeyError:
            im = missing_texture()
            self._tex_cache[path] = im
            return im
        width, height = im.size
        if region:
            x, y, w, h = (int(v) for v in region.split(","))
            im = im.crop((x, y, x + w, y + h))
        elif height > width:
            im = im.crop((0, 0, width, width))
        size = min(64, max(16, im.width)) if self._pack and not region else 16
        if im.size != (size, size):
            im = im.resize((size, size), Image.Resampling.NEAREST)
        self._tex_cache[path] = im
        return im

    def resolve_model(self, model_id: str) -> dict:
        mid = _norm_model_id(model_id)
        hit = self._resolved_models.get(mid)
        if hit is not None:
            return hit
        chain: list[dict] = []
        broken = False
        current = mid
        seen: set[str] = set()
        while current and current not in seen and not current.startswith("builtin/"):
            seen.add(current)
            data = self._read_json(f"models/{current}.json")
            if data is None:
                broken = True
                break
            chain.append(data)
            parent = data.get("parent")
            current = _norm_model_id(parent) if parent else ""
        textures: dict[str, str] = {}
        elements: list | None = None
        ao = True
        for data in reversed(chain):
            for key, value in data.get("textures", {}).items():
                sprite = texture_sprite(value)
                if sprite:
                    textures[str(key)] = sprite
            if "elements" in data:
                elements = data["elements"]
            if "ambientocclusion" in data:
                ao = bool(data["ambientocclusion"])
        resolved = {"textures": textures, "elements": elements or [], "ao": ao, "broken": broken}
        self._resolved_models[mid] = resolved
        return resolved

    def _deref_texture(self, textures: dict[str, str], ref: object) -> str | None:
        current = texture_sprite(ref)
        if not current:
            return None
        for _ in range(12):
            current = texture_sprite(current)
            if not current:
                return None
            if current.startswith("#"):
                current = textures.get(current[1:], "")
                continue
            if "/" not in current and ":" not in current and current in textures:
                current = textures[current]
                continue
            return current
        return None

    def models_for_state(self, state: str) -> list[dict]:
        cached = self._baked_states.get(state)
        if cached is not None:
            return cached
        base, props = parse_state(state)
        ns, _, name = base.partition(":")
        name = RENAMED_BLOCKS.get(name, name)
        if ns and ns != "minecraft":
            self._baked_states[state] = []
            return []
        name = RENAMED_BLOCKS.get(name, name)
        applies = self._applies(name, self._read_json(f"blockstates/{name}.json"), props)
        if self._pack and any(self.resolve_model(apply["model"])["broken"] for apply in applies):
            applies = self._applies(name, self._game_blockstate(name), props)
        self._baked_states[state] = applies
        return applies

    def _applies(self, name: str, blockstate: dict | None, props: dict[str, str]) -> list[dict]:
        if blockstate is None:
            return [{"model": f"block/{name}", "x": 0, "y": 0, "uvlock": False}]
        if "variants" in blockstate:
            return self._match_variants(blockstate["variants"], props)
        if "multipart" in blockstate:
            return self._match_multipart(blockstate["multipart"], props)
        return []

    def _game_blockstate(self, name: str) -> dict | None:
        """The game's own, for a pack made for an older version whose models build on one the game no longer has."""
        try:
            return json.loads(self._zip.read(f"assets/minecraft/blockstates/{name}.json"))
        except KeyError:
            return None

    def _match_variants(self, variants: dict, props: dict[str, str]) -> list[dict]:
        best_key = None
        best_n = -1
        for key in variants:
            needed = _parse_variant_key(key)
            if not all(props.get(k) == v for k, v in needed.items()):
                continue
            if len(needed) > best_n:
                best_n = len(needed)
                best_key = key
        if best_key is None:
            best_key = next((key for key in variants if all(
                props.get(k, v) == v for k, v in _parse_variant_key(key).items())), None)
        if best_key is None:
            if "" in variants:
                best_key = ""
            elif "normal" in variants:
                best_key = "normal"
            else:
                return []
        spec = variants[best_key]
        if isinstance(spec, list):
            spec = spec[0] if spec else {}
        return [_apply_from_spec(spec)]

    def _match_multipart(self, parts: list, props: dict[str, str]) -> list[dict]:
        out: list[dict] = []
        for part in parts:
            when = part.get("when")
            if when is not None and not _when_matches(when, props):
                continue
            apply = part.get("apply", {})
            if isinstance(apply, list):
                if apply:
                    out.append(_apply_from_spec(apply[0]))
            else:
                out.append(_apply_from_spec(apply))
        return out

    def is_opaque(self, state: str) -> bool:
        hit = self._opaque.get(state)
        if hit is not None:
            return hit
        base, _ = parse_state(state)
        if any(hint in base for hint in SEE_THROUGH_HINTS):
            self._opaque[state] = False
            return False
        applies = self.models_for_state(state)
        if len(applies) != 1:
            self._opaque[state] = False
            return False
        model = self.resolve_model(applies[0]["model"])
        elems = model["elements"]
        if len(elems) != 1:
            self._opaque[state] = False
            return False
        elem = elems[0]
        fr, to = elem.get("from", [0, 0, 0]), elem.get("to", [16, 16, 16])
        faces = elem.get("faces", {})
        full = (
            fr == [0, 0, 0]
            and to == [16, 16, 16]
            and all(side in faces for side in FACE_CORNERS)
            and "rotation" not in elem
        )
        self._opaque[state] = bool(full)
        return bool(full)

    def bake_quads(self, state: str) -> list[dict]:
        """Return quads in block-local meters (0..1), each with tex id, verts, uvs, shade, tint."""
        hit = self._quad_cache.get(state)
        if hit is not None:
            return hit
        special = self._special_bake_quads(state)
        if special is not None:
            self._quad_cache[state] = special
            return special
        quads: list[dict] = []
        for apply in self.models_for_state(state):
            model = self.resolve_model(apply["model"])
            if not model["elements"]:
                continue
            for elem in model["elements"]:
                quads.extend(
                    self._element_quads(
                        elem,
                        model["textures"],
                        apply["x"],
                        apply["y"],
                        apply["uvlock"],
                        model["ao"],
                    )
                )
        # Both renderers draw both sides. Vanilla rails have two coincident
        # faces with different lighting, so keep only the upper surface.
        if (state.partition("[")[0] in {"minecraft:rail", "minecraft:powered_rail",
                                        "minecraft:detector_rail", "minecraft:activator_rail"}
                and len(quads) == 2 and quads[0]["tex"] == quads[1]["tex"]
                and sorted(quads[0]["verts"]) == sorted(quads[1]["verts"])
                and sorted(q["shade"] for q in quads) == [FACE_SHADE["down"], FACE_SHADE["up"]]):
            quads = [q for q in quads if q["shade"] == FACE_SHADE["up"]]
        base = state.partition("[")[0]
        if base in ("minecraft:redstone_wire", "minecraft:water_cauldron") or base.endswith("_leaves"):
            if base.endswith("_leaves"):
                color = LEAF_COLORS.get(base, (1.0, 1.0, 1.0))
            else:
                color = redstone_wire_color(state) if base == "minecraft:redstone_wire" else WATER_TINT
            for quad in quads:
                if quad["tint"] != (1.0, 1.0, 1.0):
                    quad["tint"] = color
        if not quads:
            quads = self._entity_block_quads(state)
        if not quads:
            quads = self._missing_cube_quads()
        self._quad_cache[state] = quads
        return quads

    def _cube_quads(
        self,
        fr: tuple[float, float, float],
        to: tuple[float, float, float],
        tex_id: str,
        tint: tuple[float, float, float] = (1.0, 1.0, 1.0),
        *,
        cull: bool = True,
    ) -> list[dict]:
        elem = {
            "from": list(fr),
            "to": list(to),
            "faces": {
                side: {"texture": "#tex", "cullface": side if cull else None}
                for side in FACE_CORNERS
            },
        }
        quads = self._element_quads(elem, {"tex": tex_id}, 0, 0, False)
        if tint != (1.0, 1.0, 1.0):
            for quad in quads:
                quad["tint"] = tint
        return quads

    def _banner_color(self, base: str) -> str | None:
        dye_colors = (
            "white",
            "orange",
            "magenta",
            "light_blue",
            "yellow",
            "lime",
            "pink",
            "gray",
            "light_gray",
            "cyan",
            "purple",
            "blue",
            "brown",
            "green",
            "red",
            "black",
        )
        for suffix in ("_wall_banner", "_standing_banner", "_banner"):
            if base.endswith(suffix):
                prefix = base[: -len(suffix)]
                if prefix.endswith(":"):
                    color = prefix.split(":", 1)[1]
                else:
                    color = prefix.rsplit(":", 1)[-1]
                if color in dye_colors:
                    return color
        return None

    def _special_bake_quads(self, state: str) -> list[dict] | None:
        base, props = parse_state(state)

        if base in ("minecraft:water", "minecraft:bubble_column"):
            return self._cube_quads((0.0, 0.0, 0.0), (16.0, 16.0, 16.0), "block/water_still", WATER_TINT)

        banner_color = self._banner_color(base)
        if banner_color is not None:
            return self._banner_quads(banner_color, wall="_wall_banner" in base, props=props)

        if base == "minecraft:decorated_pot":
            return self._decorated_pot_quads(props)

        chest_sheet = chest_sheet_for(base)
        if chest_sheet:
            return self._chest_quads(chest_sheet, props.get("facing", "north"), props.get("type", "single"))

        if base.endswith("_shulker_box") or base == "minecraft:shulker_box":
            return self._shulker_quads(base)

        if base == "minecraft:shield":
            return self._shield_quads(props.get("facing", "north"))

        if base in ("minecraft:item_frame", "minecraft:glow_item_frame"):
            return self._item_frame_quads(base, props)

        if base in (ARMOR_STAND, BEE, CUSHION, FISH, SHEEP) or is_boat(base) or CART.match(base):
            return stand_quads(state, self.bake_quads, lambda normal: FACE_SHADE[_shade_from_normal(normal)], DYE_COLORS)

        # A piston head has a block model of its own; mob heads and skulls do not.
        if base.endswith(("_head", "_skull")) and base != "minecraft:piston_head":
            return self._cube_quads((4.0, 4.0, 4.0), (12.0, 12.0, 12.0), "block/bone_block_side")

        return None

    def _banner_quads(self, color: str, *, wall: bool, props: dict[str, str]) -> list[dict]:
        """Flag, crossbar and (standing only) pole cut from the 64x64 banner sheet, at the game's 2/3 scale.

        Laid out facing south, then turned: a standing banner by `rotation` in 22.5 degree steps, a wall
        banner to `facing`, hanging from the top of the wall behind it and down into the block below.
        The flag is the sheet's white cloth tinted with the dye colour. Patterns are
        layers of their own over it, each a hair thicker.
        """
        sheet = "entity/banner/banner_base"
        px = 16.0 / 24.0  # one banner-sheet pixel, in block-model units

        def box(x0: float, y0: float, z0: float, w: int, h: int, d: int, u: int, v: int, sheet: str = sheet, grow: float = 0) -> list[dict]:
            """A box `w` x `h` x `d` sheet pixels from (x0, y0, z0) model units, unwrapped from (u, v) as entity models are."""
            region = lambda ru, rv, rw, rh: f"{sheet}@{ru},{rv},{rw},{rh}"
            full = [0.0, 0.0, 16.0, 16.0]
            faces = {
                "up": region(u + d, v, w, d),
                "down": region(u + d + w, v, w, d),
                "east": region(u, v + d, d, h),
                "south": region(u + d, v + d, w, h),
                "west": region(u + d + w, v + d, d, h),
                "north": region(u + d + w + d, v + d, w, h),
            }
            elem = {
                "from": [x0 - grow, y0 - grow, z0 - grow],
                "to": [x0 + w * px + grow, y0 + h * px + grow, z0 + d * px + grow],
                "faces": {side: {"texture": f"#{side}", "uv": full} for side in faces},
            }
            return self._element_quads(elem, faces, 0, 0, False)

        if wall:
            top = 16.0 * (-0.1666667 - 0.3125 + 32 / 24)
            back = 16.0 * (0.5 - 0.4375)
            quads = box(8 - 10 * px, top - 2 * px, back - 1 * px, 20, 2, 2, 0, 42)
            corner = (8 - 10 * px, top - 40 * px, back + 1 * px)
        else:
            quads = box(8 - 1 * px, 0.0, 8 - 1 * px, 2, 42, 2, 44, 0)
            quads += box(8 - 10 * px, 42 * px, 8 - 1 * px, 20, 2, 2, 0, 42)
            corner = (8 - 10 * px, 4 * px, 8 + 1 * px)
        flag = box(*corner, 20, 40, 1, 0, 0)
        tint = DYE_COLORS[color]
        for quad in flag:
            quad["tint"] = tint
        quads += flag
        for number, (pattern, dye) in enumerate(banner_patterns(props), start=1):
            layer = box(*corner, 20, 40, 1, 0, 0, f"entity/banner/{pattern}", number * PATTERN_STEP)
            for quad in layer:
                quad["tint"] = DYE_COLORS[dye]
            quads += layer

        if wall:
            angle = {"south": 0.0, "west": 90.0, "north": 180.0, "east": 270.0}.get(props.get("facing", "north"), 180.0)
        else:
            angle = 22.5 * (int(props.get("rotation", "0")) % 16)
        rad = math.radians(angle)
        c, s = math.cos(rad), math.sin(rad)

        def turn(x: float, z: float) -> tuple[float, float]:
            # Clockwise seen from above, as `rotation` counts: south, then west, north, east.
            dx, dz = x - 0.5, z - 0.5
            return dx * c - dz * s + 0.5, dx * s + dz * c + 0.5

        for quad in quads:
            turned = []
            for x, y, z in quad["verts"]:
                tx, tz = turn(x, z)
                turned.append((tx, y, tz))
            quad["verts"] = turned
            nx, ny, nz = quad["normal"]
            normal = (nx * c - nz * s, ny, nx * s + nz * c)
            quad["normal"] = normal
            quad["face"] = _shade_from_normal(normal)
            quad["shade"] = FACE_SHADE[quad["face"]]
            quad["cull"] = None
        return quads

    def _box_quads(
        self,
        fr: tuple[float, float, float],
        to: tuple[float, float, float],
        face_textures: dict[str, str],
        *,
        rot_y: int = 0,
        cull: bool = False,
    ) -> list[dict]:
        elem = {
            "from": list(fr),
            "to": list(to),
            "faces": {
                side: {"texture": f"#{side}", "cullface": side if cull else None}
                for side in face_textures
            },
        }
        return self._element_quads(elem, dict(face_textures), 0, rot_y, False)

    def _decorated_pot_quads(self, props: dict[str, str]) -> list[dict]:
        """Body, narrow ring and wider lip as the game draws the pot, 20 pixels tall, cut from its sheets.

        The 32x32 base sheet holds the lip's top with its opening, the lip and ring sides, and the body's
        top and bottom; each side of the body shows the middle 14 pixels of the side sheet.
        """
        facing = props.get("facing", "north")
        rot_y = {"north": 0, "east": 90, "south": 180, "west": 270}.get(facing, 0)
        sheet = "entity/decorated_pot/decorated_pot_base"
        side = "entity/decorated_pot/decorated_pot_side@1,0,14,16"
        full = [0.0, 0.0, 16.0, 16.0]

        def region(x: int, y: int, w: int, h: int) -> str:
            return f"{sheet}@{x},{y},{w},{h}"

        def box(fr, to, faces: dict[str, str]) -> list[dict]:
            elem = {
                "from": list(fr),
                "to": list(to),
                "faces": {name: {"texture": f"#{name}", "uv": full} for name in faces},
            }
            return self._element_quads(elem, dict(faces), 0, rot_y, False)

        def ring_sides(y: int, w: int, h: int) -> dict[str, str]:
            return {name: region(i * w, y, w, h) for i, name in enumerate(("east", "north", "west", "south"))}

        quads = box(
            (1.0, 0.0, 1.0),
            (15.0, 16.0, 15.0),
            {"north": side, "south": side, "east": side, "west": side, "up": region(0, 13, 14, 14), "down": region(14, 13, 14, 14)},
        )
        quads += box((5.0, 16.0, 5.0), (11.0, 17.0, 11.0), ring_sides(11, 6, 1))
        quads += box((4.0, 17.0, 4.0), (12.0, 20.0, 12.0), {"up": region(16, 0, 8, 8), "down": region(8, 0, 8, 8), **ring_sides(8, 8, 3)})
        return quads

    def _chest_quads(self, sheet: str, facing: str, half: str = "single") -> list[dict]:
        """Base, lid and latch cut from the 64x64 chest sheet, built facing north then turned.

        A large chest's halves reach across the seam to meet, with one latch over the seam: facing
        north, the left half joins its partner to the east and the right half to the west.
        Each half of a large chest has its own sheet (`<sheet>_left`, `<sheet>_right`), 15 pixels wide
        with the seam side left blank, so the pair reads as one chest without a border down the middle.
        The sheets are drawn for a mirrored model, so a sheet's west strip is the block's east face.
        """
        rot_y = {"north": 0, "east": 90, "south": 180, "west": 270}.get(facing, 0)
        x0, x1 = {"left": (1.0, 16.0), "right": (0.0, 15.0)}.get(half, (1.0, 15.0))
        double = half in ("left", "right") and not sheet.endswith("/ender")
        if double:
            sheet = f"{sheet}_{half}"
        w = 15 if double else 14
        latch_x = {"left": (15.0, 16.0), "right": (0.0, 1.0)}.get(half, (7.0, 9.0))

        def region(x: int, y: int, w: int, h: int) -> str:
            return f"{sheet}@{x},{y},{w},{h}"

        def box(fr, to, faces: dict[str, tuple[str, list[float]]]) -> list[dict]:
            elem = {
                "from": list(fr),
                "to": list(to),
                "faces": {side: {"texture": f"#{side}", "uv": uv} for side, (_, uv) in faces.items()},
            }
            textures = {side: tex for side, (tex, _) in faces.items()}
            return self._element_quads(elem, textures, 0, rot_y, False)

        # Mirrored along x like the sheets: front, back, top and bottom read right to left.
        flipped = [16.0, 16.0, 0.0, 0.0]
        plain = [16.0, 0.0, 0.0, 16.0]
        side_flipped = [0.0, 16.0, 16.0, 0.0]
        def sides(v: int, h: int) -> dict[str, tuple[str, list[float]]]:
            faces = {
                "north": (region(14 + 14 + w, v, w, h), flipped),
                "south": (region(14, v, w, h), flipped),
                "east": (region(0, v, 14, h), side_flipped),
                "west": (region(14 + w, v, 14, h), side_flipped),
            }
            seam = {"left": "east", "right": "west"}.get(half) if double else None
            if seam:
                del faces[seam]
            return faces

        quads = box((x0, 0.0, 1.0), (x1, 10.0, 15.0), {"down": (region(14, 19, w, 14), plain), **sides(33, 10)})
        quads += box((x0, 10.0, 1.0), (x1, 14.0, 15.0), {"up": (region(14 + w, 0, w, 14), plain), **sides(14, 4)})
        latch = region(1, 1, 2, 4)
        quads += box(
            (latch_x[0], 7.0, 0.0),
            (latch_x[1], 11.0, 1.0),
            {side: (latch, flipped) for side in ("north", "east", "west", "up", "down")},
        )
        return quads

    def _shield_quads(self, facing: str) -> list[dict]:
        """The game draws a shield in code: a plate of 12 by 22 pixels, here in two halves to keep its texture sharp."""
        sheet = "entity/shield/shield_base_nopattern"
        quads: list[dict] = []
        for top, y in ((1, 8.0), (12, -3.0)):
            regions = {
                "north": (1, top, 12, 11),
                "south": (14, top, 12, 11),
                "east": (0, top, 1, 11),
                "west": (13, top, 1, 11),
                **({"up": (1, 0, 12, 1)} if top == 1 else {"down": (13, 0, 12, 1)}),
            }
            plate = {
                "from": [2.0, y, 7.0],
                "to": [14.0, y + 11.0, 8.0],
                "faces": {side: {"texture": f"#{side}", "uv": [0.0, 0.0, 16.0, 16.0]} for side in regions},
            }
            textures = {side: f"{sheet}@{','.join(map(str, region))}" for side, region in regions.items()}
            quads += self._element_quads(plate, textures, 0, 180 if facing == "south" else 0, False)
        return quads

    def _item_frame_quads(self, base: str, props: dict[str, str]) -> list[dict]:
        """Frame entity drawn as a pseudo-block: `item_frame[facing=up,item=nether_wart]`.

        The vanilla frame model hangs on the south face looking north; it is turned to
        `facing`, with the framed item in it: a flat icon whose face is 1.25 pixels off the
        wall, so it shows through a pressure plate laid over the frame, or a small block.
        """
        rot_x, rot_y = {
            "north": (0, 0),
            "east": (0, 90),
            "south": (0, 180),
            "west": (0, 270),
            "up": (270, 0),
            "down": (90, 0),
        }.get(props.get("facing", "north"), (0, 0))
        model = self.resolve_model(base.replace("minecraft:", "minecraft:block/"))
        textures = model.get("textures", {})
        quads: list[dict] = []
        for elem in model.get("elements") or []:
            quads.extend(self._element_quads(elem, textures, rot_x, rot_y, False))
        # A hair into the wall: a pressure plate laid over a frame is exactly as thick, and the two would flicker.
        step = FACING_STEP.get(props.get("facing", "north"), FACING_STEP["north"])
        for quad in quads:
            quad["verts"] = [tuple(v - 0.0015 * s for v, s in zip(vert, step)) for vert in quad["verts"]]
        bare = len(quads)
        item = props.get("item")
        item = {"clock": "clock_00", "compass": "compass_16"}.get(item, item)  # Theirs turn: noon, and north.
        if item and f"assets/minecraft/textures/item/{item}.png" not in self._zip.NameToInfo:
            turned = {
                "north": lambda x, y, z: (x, y, z),
                "south": lambda x, y, z: (1 - x, y, 1 - z),
                "east": lambda x, y, z: (1 - z, y, x),
                "west": lambda x, y, z: (z, y, 1 - x),
                "up": lambda x, y, z: (x, 1 - z, y),
                "down": lambda x, y, z: (x, z, 1 - y),
            }[props.get("facing", "north")]
            for quad in self.bake_quads(f"minecraft:{item}"):
                verts = [turned((x - 0.5) / 4 + 0.5, (y - 0.5) / 4 + 0.5, (z - 0.5) / 4 + 15 / 16) for x, y, z in quad["verts"]]
                quads.append({**quad, "verts": verts, "cull": None})
        elif item:
            icon = {
                "from": [4.0, 4.0, 14.75],
                "to": [12.0, 12.0, 14.75],
                "faces": {"north": {"texture": "#item", "uv": [0.0, 0.0, 16.0, 16.0]}},
            }
            quads.extend(self._element_quads(icon, {"item": f"item/{item}"}, rot_x, rot_y, False))
        for quad in quads[bare:]:
            quad["verts"] = [_turned(vert, step, int(props.get("turn", 0))) for vert in quad["verts"]]
        return quads

    def _shulker_quads(self, base: str) -> list[dict]:
        """Plain cube with the block particle texture; the entity sheet is a UV atlas."""
        tex = "block/" + base.removeprefix("minecraft:")
        return self._cube_quads((0.0, 0.0, 0.0), (16.0, 16.0, 16.0), tex, cull=False)

    def _entity_block_quads(self, state: str) -> list[dict]:
        """Stand-in mesh for block-entity models that have no JSON elements."""
        applies = self.models_for_state(state)
        for apply in applies:
            model = self.resolve_model(apply["model"])
            particle = model["textures"].get("particle")
            if not particle:
                continue
            tex_id = _norm_tex_id(particle)
            return self._cube_quads((1.0, 0.0, 1.0), (15.0, 16.0, 15.0), tex_id, cull=False)
        return []

    def _missing_cube_quads(self) -> list[dict]:
        elem = {
            "from": [0, 0, 0],
            "to": [16, 16, 16],
            "faces": {
                side: {"texture": "#missing", "cullface": side} for side in FACE_CORNERS
            },
        }
        return self._element_quads(elem, {"missing": "block/missing"}, 0, 0, False)

    def _element_quads(
        self,
        elem: dict,
        textures: dict[str, str],
        rot_x: int,
        rot_y: int,
        uvlock: bool,
        ao: bool = True,
    ) -> list[dict]:
        fr = [float(v) for v in elem.get("from", [0, 0, 0])]
        to = [float(v) for v in elem.get("to", [16, 16, 16])]
        rotation = elem.get("rotation")
        # Flowers, torches and the like are shaded as if every face looked up. Packs made for older versions say "shade": false.
        shaded_as = elem.get("shade_direction_override") or ("up" if elem.get("shade") is False else None)
        out: list[dict] = []
        for face_name, face in elem.get("faces", {}).items():
            if face_name not in FACE_CORNERS:
                continue
            tex_ref = face.get("texture", "#particle")
            tex_id = self._deref_texture(textures, tex_ref)
            if tex_id is None:
                tex_id = "__missing__"
            uv = face.get("uv")
            if uv is None:
                uv = _default_uv(face_name, fr, to)
            uv = [float(v) for v in uv]
            uv_rot = int(face.get("rotation", 0))
            uv_corners = _uv_corners(uv, uv_rot)
            if uvlock and (rot_x or rot_y):
                uv_corners = _lock_uvs(uv_corners, face_name, rot_x, rot_y)
            corners = FACE_CORNERS[face_name]
            verts = []
            for sx, sy, sz in corners:
                px = (fr[0] + (to[0] - fr[0]) * sx)
                py = (fr[1] + (to[1] - fr[1]) * sy)
                pz = (fr[2] + (to[2] - fr[2]) * sz)
                if rotation:
                    px, py, pz = _rotate_element((px, py, pz), rotation)
                px, py, pz = _rotate_model((px, py, pz), rot_x, rot_y)
                verts.append((px / 16.0, py / 16.0, pz / 16.0))
            nx, ny, nz = FACE_NORMALS[face_name]
            if rotation:
                nx, ny, nz = _turn_element((nx, ny, nz), rotation)
            nx, ny, nz = _rotate_normal((nx, ny, nz), rot_x, rot_y)
            shade_key = _shade_from_normal((nx, ny, nz))
            shade = FACE_SHADE[shaded_as if shaded_as in FACE_SHADE else shade_key]
            # Cull against the world neighbour on the rotated side of the model.
            # uvlock pins the texture, not the block: the face is still hidden by its neighbour.
            cull = face.get("cullface")
            if cull in FACE_NORMALS and (rot_x or rot_y):
                cull = _shade_from_normal(_rotate_normal(FACE_NORMALS[cull], rot_x, rot_y))
            tintindex = face.get("tintindex")
            tint = (1.0, 1.0, 1.0)
            if tintindex is not None:
                tint = PLAINS_GRASS if int(tintindex) == 0 else PLAINS_FOLIAGE
            out.append(
                {
                    "tex": tex_id if tex_id != "__missing__" else "__missing__",
                    "verts": verts,
                    "uvs": uv_corners,
                    "shade": shade,
                    "tint": tint,
                    "cull": cull,
                    "normal": (nx, ny, nz),
                    "face": shade_key,
                    "flat": not ao,
                    "glow": int(elem.get("light_emission", 0)),
                }
            )
        return out


def _parse_variant_key(key: str) -> dict[str, str]:
    if not key or key == "normal":
        return {}
    props: dict[str, str] = {}
    for part in key.split(","):
        if "=" not in part:
            continue
        k, v = part.split("=", 1)
        props[k.strip()] = v.strip()
    return props


def _when_matches(when: dict, props: dict[str, str]) -> bool:
    if "AND" in when:
        return all(_when_matches(part, props) for part in when["AND"])
    if "OR" in when:
        return any(_when_matches(part, props) for part in when["OR"])
    for key, raw in when.items():
        actual = props.get(key, "")
        options = str(raw).split("|")
        if actual not in options:
            return False
    return True


def _apply_from_spec(spec: dict) -> dict:
    return {
        "model": str(spec.get("model", "block/cube_all")),
        "x": int(spec.get("x", 0) or 0),
        "y": int(spec.get("y", 0) or 0),
        "uvlock": bool(spec.get("uvlock", False)),
    }


def _default_uv(face: str, fr: list[float], to: list[float]) -> list[float]:
    if face == "up":
        return [fr[0], fr[2], to[0], to[2]]
    if face == "down":
        return [fr[0], 16.0 - to[2], to[0], 16.0 - fr[2]]
    left, right = {
        "north": (16.0 - to[0], 16.0 - fr[0]),
        "south": (fr[0], to[0]),
        "west": (fr[2], to[2]),
        "east": (16.0 - to[2], 16.0 - fr[2]),
    }[face]
    return [left, 16.0 - to[1], right, 16.0 - fr[1]]


def _uv_corners(uv: list[float], rotation: int) -> list[tuple[float, float]]:
    """Texture corners in FACE_CORNERS order, the texture turned clockwise by `rotation` degrees."""
    u1, v1, u2, v2 = uv
    corners = [(u1, v2), (u2, v2), (u2, v1), (u1, v1)]
    steps = (rotation // 90) % 4
    if steps:
        corners = corners[steps:] + corners[:steps]
    return corners


def _turn_element(p: tuple[float, float, float], rotation: dict) -> tuple[float, float, float]:
    """Turn a point about (0, 0, 0) by an element's rotation: one axis and angle, or x, y and z angles in that order."""
    x, y, z = p
    if "axis" in rotation:
        angles = {str(rotation["axis"]): float(rotation.get("angle", 0))}
    else:
        angles = {axis: float(rotation.get(axis, 0)) for axis in "xyz"}
    for axis, angle in angles.items():
        c, s = math.cos(math.radians(angle)), math.sin(math.radians(angle))
        if axis == "x":
            y, z = y * c - z * s, y * s + z * c
        elif axis == "y":
            x, z = x * c + z * s, z * c - x * s
        else:
            x, y = x * c - y * s, x * s + y * c
    return x, y, z


def _rotate_element(p: tuple[float, float, float], rotation: dict) -> tuple[float, float, float]:
    origin = [float(v) for v in rotation.get("origin", [8, 8, 8])]
    turned = list(_turn_element((p[0] - origin[0], p[1] - origin[1], p[2] - origin[2]), rotation))
    if rotation.get("rescale") and "axis" in rotation:
        scale = 1.0 / max(abs(math.cos(math.radians(float(rotation.get("angle", 0))))), 0.0001)
        turned = [v if axis == rotation["axis"] else v * scale for axis, v in zip("xyz", turned)]
    return turned[0] + origin[0], turned[1] + origin[1], turned[2] + origin[2]


def _rotate_model(
    p: tuple[float, float, float], rot_x: int, rot_y: int
) -> tuple[float, float, float]:
    x, y, z = p[0] - 8.0, p[1] - 8.0, p[2] - 8.0
    if rot_x:
        rad = math.radians(rot_x)
        c, s = math.cos(rad), math.sin(rad)
        y, z = y * c + z * s, z * c - y * s
    if rot_y:
        rad = math.radians(rot_y)
        c, s = math.cos(rad), math.sin(rad)
        x, z = x * c - z * s, x * s + z * c
    return x + 8.0, y + 8.0, z + 8.0


def _rotate_normal(
    n: tuple[float, float, float], rot_x: int, rot_y: int
) -> tuple[float, float, float]:
    x, y, z = n
    if rot_x:
        rad = math.radians(rot_x)
        c, s = math.cos(rad), math.sin(rad)
        y, z = y * c + z * s, z * c - y * s
    if rot_y:
        rad = math.radians(rot_y)
        c, s = math.cos(rad), math.sin(rad)
        x, z = x * c - z * s, x * s + z * c
    return x, y, z


def _lock_uvs(
    corners: list[tuple[float, float]], face: str, rot_x: int, rot_y: int
) -> list[tuple[float, float]]:
    """uvlock: turn the texture back within its face, so it lies as if the model had not been turned."""
    def axes(name: str) -> tuple[tuple[int, ...], tuple[int, ...]]:
        """The directions the texture's u and v run along a face."""
        first, second, _, fourth = FACE_CORNERS[name]
        return tuple(b - a for a, b in zip(first, second)), tuple(a - b for a, b in zip(first, fourth))

    u_axis, v_axis = (_rotate_normal(axis, rot_x, rot_y) for axis in axes(face))
    lands_on = _shade_from_normal(_rotate_normal(FACE_NORMALS[face], rot_x, rot_y))
    u_world, v_world = axes(lands_on)
    dot = lambda a, b: round(sum(i * j for i, j in zip(a, b)))
    return [
        (8 + (u - 8) * dot(u_axis, u_world) + (v - 8) * dot(v_axis, u_world),
         8 + (u - 8) * dot(u_axis, v_world) + (v - 8) * dot(v_axis, v_world))
        for u, v in corners
    ]


def _shade_from_normal(n: tuple[float, float, float]) -> str:
    ax, ay, az = abs(n[0]), abs(n[1]), abs(n[2])
    if ay >= ax and ay >= az:
        return "up" if n[1] >= 0 else "down"
    if az >= ax:
        return "south" if n[2] >= 0 else "north"
    return "east" if n[0] >= 0 else "west"


def load_assets(jar: Path = DEFAULT_JAR) -> MinecraftAssets:
    """The client jar overlaid with the configured or found resource pack, as every renderer should see it."""
    pack = stamp_config.resource_pack()
    return MinecraftAssets(jar, pack if pack and pack.is_file() else None)


@lru_cache(maxsize=1)
def default_assets() -> MinecraftAssets:
    return load_assets()
