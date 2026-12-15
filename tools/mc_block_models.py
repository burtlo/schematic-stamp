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

DEFAULT_JAR = stamp_config.minecraft_jar()

# Minecraft face shading (smooth lighting off) — the distinctive in-game look.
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


RENAMED_BLOCKS = {"chain": "iron_chain"}
"""Blocks the game renamed: older schematics still use the old name."""


def parse_state(state: str) -> tuple[str, dict[str, str]]:
    if "[" not in state:
        return state, {}
    base, rest = state.split("[", 1)
    props: dict[str, str] = {}
    for part in rest.rstrip("]").split(","):
        if "=" not in part:
            continue
        key, value = part.split("=", 1)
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
        current = mid
        seen: set[str] = set()
        while current and current not in seen and not current.startswith("builtin/"):
            seen.add(current)
            data = self._read_json(f"models/{current}.json")
            if data is None:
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
        resolved = {"textures": textures, "elements": elements or [], "ao": ao}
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
        if name == "target":  # Vanilla models ignore this property. Packs can display it.
            props.setdefault("power", "0")
        blockstate = self._read_json(f"blockstates/{name}.json")
        applies: list[dict] = []
        if blockstate is None:
            applies = [{"model": f"block/{name}", "x": 0, "y": 0, "uvlock": False}]
        elif "variants" in blockstate:
            applies = self._match_variants(blockstate["variants"], props)
        elif "multipart" in blockstate:
            applies = self._match_multipart(blockstate["multipart"], props)
        self._baked_states[state] = applies
        return applies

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
        if state.startswith("minecraft:redstone_wire"):
            color = redstone_wire_color(state)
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

    def _bed_color(self, base: str) -> str | None:
        if not base.endswith("_bed"):
            return None
        color = base[: -len("_bed")].split(":", 1)[-1]
        dye_colors = {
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
        }
        return color if color in dye_colors else "red"

    def _special_bake_quads(self, state: str) -> list[dict] | None:
        base, props = parse_state(state)

        if base == "minecraft:water":
            return self._cube_quads((0.0, 0.0, 0.0), (16.0, 16.0, 16.0), "block/water_still", WATER_TINT)

        banner_color = self._banner_color(base)
        if banner_color is not None:
            elem = {
                "from": [4.0, 0.0, 7.5],
                "to": [12.0, 16.0, 8.5],
                "faces": {
                    "north": {"texture": f"#wool"},
                    "south": {"texture": f"#wool"},
                },
            }
            return self._element_quads(elem, {"wool": f"block/{banner_color}_wool"}, 0, 0, False)

        if base == "minecraft:decorated_pot":
            return self._decorated_pot_quads(props)

        chest_sheet = chest_sheet_for(base)
        if chest_sheet:
            return self._chest_quads(chest_sheet, props.get("facing", "north"), props.get("type", "single"))

        if base.endswith("_shulker_box") or base == "minecraft:shulker_box":
            return self._shulker_quads(base)

        if base in ("minecraft:item_frame", "minecraft:glow_item_frame"):
            return self._item_frame_quads(base, props)

        bed_color = self._bed_color(base)
        if bed_color is not None:
            return self._cube_quads((0.0, 0.0, 0.0), (16.0, 9.0, 16.0), f"block/{bed_color}_wool")

        skull_names = {
            "minecraft:wither_skeleton_skull",
            "minecraft:skeleton_skull",
            "minecraft:zombie_head",
            "minecraft:player_head",
            "minecraft:creeper_head",
            "minecraft:dragon_head",
            "minecraft:piglin_head",
        }
        if base in skull_names or base.endswith("_head") or base.endswith("_skull"):
            return self._cube_quads((4.0, 4.0, 4.0), (12.0, 12.0, 12.0), "block/bone_block_side")

        return None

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
        facing = props.get("facing", "north")
        rot_y = {"north": 0, "east": 90, "south": 180, "west": 270}.get(facing, 0)
        side = "entity/decorated_pot/decorated_pot_side"
        base_tex = "entity/decorated_pot/decorated_pot_base"
        faces = {
            "north": side,
            "south": side,
            "east": side,
            "west": side,
            "up": base_tex,
            "down": base_tex,
        }
        quads = self._box_quads((1.0, 0.0, 1.0), (15.0, 16.0, 15.0), faces, rot_y=rot_y)
        quads.extend(
            self._box_quads(
                (5.0, 16.0, 5.0),
                (11.0, 17.0, 11.0),
                {name: base_tex for name in FACE_CORNERS},
                rot_y=rot_y,
            )
        )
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

    def _item_frame_quads(self, base: str, props: dict[str, str]) -> list[dict]:
        """Frame entity drawn as a pseudo-block: `item_frame[facing=up,item=nether_wart]`.

        The vanilla frame model hangs on the south face looking north; it is turned to
        `facing`, with the framed item's icon as a flat square in front of the backing.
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
        item = props.get("item")
        if item:
            icon = {
                "from": [4.0, 4.0, 15.4],
                "to": [12.0, 12.0, 15.4],
                "faces": {"north": {"texture": "#item", "uv": [0.0, 0.0, 16.0, 16.0]}},
            }
            quads.extend(self._element_quads(icon, {"item": f"item/{item}"}, rot_x, rot_y, False))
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
    ) -> list[dict]:
        fr = [float(v) for v in elem.get("from", [0, 0, 0])]
        to = [float(v) for v in elem.get("to", [16, 16, 16])]
        rotation = elem.get("rotation")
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
            nx, ny, nz = _rotate_normal((nx, ny, nz), rot_x, rot_y)
            if rotation:
                nx, ny, nz = _rotate_normal_elem((nx, ny, nz), rotation)
            shade_key = _shade_from_normal((nx, ny, nz))
            shade = FACE_SHADE[shade_key]
            # Cull against the world neighbour on the rotated side of the model.
            cull = None if uvlock else face.get("cullface")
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
    if face in ("up", "down"):
        return [fr[0], fr[2], to[0], to[2]]
    if face in ("north", "south"):
        return [fr[0], 16.0 - to[1], to[0], 16.0 - fr[1]]
    return [fr[2], 16.0 - to[1], to[2], 16.0 - fr[1]]


def _uv_corners(uv: list[float], rotation: int) -> list[tuple[float, float]]:
    u1, v1, u2, v2 = uv
    corners = [(u1, v2), (u2, v2), (u2, v1), (u1, v1)]
    steps = (rotation // 90) % 4
    if steps:
        corners = corners[-steps:] + corners[:-steps]
    return corners


def _rotate_element(p: tuple[float, float, float], rotation: dict) -> tuple[float, float, float]:
    origin = rotation.get("origin", [8, 8, 8])
    axis = str(rotation.get("axis", "y"))
    angle = float(rotation.get("angle", 0))
    ox, oy, oz = float(origin[0]), float(origin[1]), float(origin[2])
    x, y, z = p[0] - ox, p[1] - oy, p[2] - oz
    rad = math.radians(angle)
    c, s = math.cos(rad), math.sin(rad)
    if axis == "x":
        y, z = y * c - z * s, y * s + z * c
    elif axis == "y":
        x, z = x * c - z * s, x * s + z * c
    else:
        x, y = x * c - y * s, x * s + y * c
    if rotation.get("rescale"):
        scale = 1.0 / max(abs(c), 0.0001)
        if axis == "x":
            y *= scale
            z *= scale
        elif axis == "y":
            x *= scale
            z *= scale
        else:
            x *= scale
            y *= scale
    return x + ox, y + oy, z + oz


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


def _rotate_normal_elem(n: tuple[float, float, float], rotation: dict) -> tuple[float, float, float]:
    axis = str(rotation.get("axis", "y"))
    angle = float(rotation.get("angle", 0))
    rad = math.radians(angle)
    c, s = math.cos(rad), math.sin(rad)
    x, y, z = n
    if axis == "x":
        y, z = y * c - z * s, y * s + z * c
    elif axis == "y":
        x, z = x * c - z * s, x * s + z * c
    else:
        x, y = x * c - y * s, x * s + y * c
    return x, y, z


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
