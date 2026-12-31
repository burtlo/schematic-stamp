#!/usr/bin/env python3
"""
Shared Sponge v2 schematic decode, display-only pad rules, and shopping lists.
"""
from __future__ import annotations

import re

import functools
import gzip
import io
import json
import math
import zipfile
from array import array
from collections import Counter
from pathlib import Path
from typing import NotRequired, TypedDict

import nbtlib

import stamp_config
from armor_stand import CART, FRAMES, Stand, on_slope, read_stands, stand_items

CATALOGS = (
    "barrels",
    "boats",
    "boxes",
    "chests",
    "cranes",
    "details",
    "fish_drying",
    "loads",
    "others",
    "piers",
    "vegetation",
    "japanese_houses",
    "modern_houses",
    "medieval_houses",
    "fantasy_houses",
    "redstone",
)

CATEGORY_NAME = re.compile(r"[a-z0-9]+(?:_[a-z0-9]+)*")


def library_categories(library: Path) -> list[str]:
    """The built-in categories in their usual order, then any other category folders in the library (made in the viewer)."""
    extra = sorted(
        p.name for p in library.iterdir()
        if p.is_dir() and p.name not in CATALOGS and CATEGORY_NAME.fullmatch(p.name)
    ) if library.is_dir() else []
    return [*CATALOGS, *extra]


EMPTY_BLOCKS = frozenset(
    {
        "minecraft:air",
        "minecraft:cave_air",
        "minecraft:void_air",
        "minecraft:structure_void",
        "minecraft:barrier",
        "minecraft:light",
        "minecraft:moving_piston",
    }
)

DISPLAY_ALWAYS = frozenset(
    {
        "minecraft:water",
        "minecraft:gray_concrete",
    }
)

DISPLAY_Y0_FRAME = frozenset(
    {
        "minecraft:gray_wool",
        "minecraft:yellow_wool",
    }
)

SKIP_ITEMS = EMPTY_BLOCKS | frozenset(
    {
        "minecraft:water",
        "minecraft:lava",
        "minecraft:gray_concrete",
        "minecraft:nether_portal",
        "minecraft:end_portal",
        "minecraft:end_gateway",
        "minecraft:fire",
        "minecraft:soul_fire",
        "minecraft:piston_head",
        "minecraft:bubble_column",
    }
)

TALL_DOUBLE_BLOCKS = frozenset(
    {
        "minecraft:sunflower",
        "minecraft:lilac",
        "minecraft:rose_bush",
        "minecraft:peony",
        "minecraft:tall_grass",
        "minecraft:large_fern",
        "minecraft:pitcher_plant",
        "minecraft:tall_seagrass",
        "minecraft:small_dripleaf",
        "minecraft:pitcher_crop",
    }
)

WALL_SUFFIX_SWAPS = (
    ("_wall_hanging_sign", "_hanging_sign"),
    ("_wall_sign", "_sign"),
    ("_wall_banner", "_banner"),
    ("_wall_fan", "_fan"),
    ("_wall_torch", "_torch"),
    ("_wall_skull", "_skull"),
    ("_wall_head", "_head"),
)

DEFAULT_JAR = stamp_config.minecraft_jar()


class MaterialRow(TypedDict):
    id: str
    count: int
    name: str
    role: NotRequired[str]


REPO_LIBRARY = Path(__file__).resolve().parent.parent / "library"
BUILD_LIBRARY = Path(__file__).resolve().parent.parent / "build" / "library"


def generated_dir(path: Path, create: bool = False) -> Path:
    """
    Where generated files (materials.json, preview_N.png, thumb.webp) for a library path live.

    The repo's library/ holds only sources (schematic.schem, stamp.json); its generated files go
    to build/library/ under the same <category>/<id> path. Any other folder (a scratch copy, a
    test library, an installed game folder) keeps them beside the stamp.
    """
    path = Path(path)
    try:
        rel = path.resolve().relative_to(REPO_LIBRARY.resolve())
    except ValueError:
        return path
    out = BUILD_LIBRARY / rel
    if create:
        out.mkdir(parents=True, exist_ok=True)
    return out


def generated(stamp_dir: Path, name: str, create: bool = False) -> Path:
    """A generated file of one stamp; create makes its folder for writing."""
    return generated_dir(stamp_dir, create) / name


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


def read_varint(data: bytes, i: int) -> tuple[int, int]:
    num = shift = 0
    while True:
        b = data[i]
        i += 1
        num |= (b & 0x7F) << shift
        if (b & 0x80) == 0:
            return num, i
        shift += 7


def decode_blockdata(blockdata: bytes, w: int, h: int, l: int) -> array:
    out = array("H")
    i = 0
    while len(out) < w * h * l:
        v, i = read_varint(blockdata, i)
        out.append(v)
    return out


def idx_xyz(x: int, y: int, z: int, w: int, l: int) -> int:
    return x + z * w + y * w * l


FRAME_ENTITIES = frozenset(FRAMES)
FRAME_FACINGS = ("down", "up", "north", "south", "west", "east")


def frame_states(root: nbtlib.Compound) -> list[tuple[int, int, int, str]]:
    """Item frame entities as (x, y, z, pseudo block state) in the cell each one hangs in.

    Sponge entity positions are relative to the schematic's minimum corner.
    """
    out: list[tuple[int, int, int, str]] = []
    for entity in root.get("Entities", []):
        data = entity.get("Data", entity)
        entity_id = str(entity.get("Id", data.get("id", "")))
        if entity_id not in FRAME_ENTITIES:
            continue
        x, y, z = (math.floor(float(v)) for v in entity["Pos"])
        facing = FRAME_FACINGS[int(data.get("Facing", 2)) % 6]
        props = [f"facing={facing}"]
        item = data.get("Item")
        if item and "id" in item:
            props.append("item=" + str(item["id"]).removeprefix("minecraft:"))
        if turn := int(data.get("ItemRotation", 0)) % 8:
            props.append(f"turn={turn}")
        out.append((x, y, z, f"{entity_id}[{','.join(props)}]"))
    return out


def banner_states(root: nbtlib.Compound) -> list[tuple[int, int, int, str]]:
    """What each banner with patterns adds to its state for drawing it: `patterns=stripe_left:black+border:white`."""
    out = []
    for entity in root.get("BlockEntities", []):
        data = entity.get("Data", entity)
        found = data.get("patterns")
        if not found or not str(entity.get("Id", data.get("id", ""))).endswith("banner"):
            continue
        rows = [f"{str(row['pattern']).removeprefix('minecraft:')}:{row['color']}" for row in found if isinstance(row.get("pattern"), nbtlib.String)]
        if rows:
            out.append((*(int(v) for v in entity["Pos"]), f"patterns={'+'.join(rows)}"))
    return out


def as_v2(file: nbtlib.Compound) -> nbtlib.Compound:
    """A Sponge schematic of any version, laid out as version 2, which everything here and in the viewer reads.

    WorldEdit saves version 3 now: all of it one level down, with the blocks and what they hold in a part of their own."""
    root = file["Schematic"] if "Schematic" in file and "Width" not in file else file
    version = int(root.get("Version", 2))
    if version == 2:
        return root
    if version not in (1, 3):
        raise ValueError(f"This is a Sponge schematic of version {version}; versions 1 to 3 can be read.")
    parts = {str(key): value for key, value in root.items() if key not in ("Version", "Blocks", "Biomes", "Entities", "TileEntities", "PaletteMax")}
    if version == 3:
        if "Blocks" not in root:
            raise ValueError("This schematic has no blocks in it.")
        blocks = root["Blocks"]
        parts.update(Palette=blocks["Palette"], BlockData=blocks["Data"])
        held, living = blocks.get("BlockEntities", []), root.get("Entities", [])
    else:
        held, living = root.get("TileEntities", []), root.get("Entities", [])

    def flat(entities: list) -> nbtlib.List:
        return nbtlib.List[nbtlib.Compound]([nbtlib.Compound({
            **{key: value for key, value in entity.get("Data", {}).items() if key not in ("id", "Id", "Pos")},
            **{key: value for key, value in entity.items() if key != "Data"}}) for entity in entities])

    return nbtlib.Compound({**parts, "Version": nbtlib.Int(2), "PaletteMax": nbtlib.Int(max(map(int, parts["Palette"].values()), default=-1) + 1),
                            "BlockEntities": flat(held), "Entities": flat(living)})


def load_schem(path: Path) -> tuple[int, int, int, array, dict[int, str]]:
    """Blocks of a Sponge schematic; item frames fill the empty (air, light...) cells they hang in, and banners say their patterns."""
    raw = gzip.open(path, "rb").read()
    root = as_v2(nbtlib.File.parse(io.BytesIO(raw)))
    width, height, length = int(root["Width"]), int(root["Height"]), int(root["Length"])
    idx_to_name = {int(v): str(k) for k, v in root["Palette"].items()}
    arr = decode_blockdata(bytes(root["BlockData"]), width, height, length)
    name_to_idx = {name: idx for idx, name in idx_to_name.items()}

    def put(cell: int, state: str) -> None:
        if state not in name_to_idx:
            name_to_idx[state] = max(idx_to_name, default=-1) + 1
            idx_to_name[name_to_idx[state]] = state
        arr[cell] = name_to_idx[state]

    for x, y, z, patterns in banner_states(root):
        cell = idx_xyz(x, y, z, width, length)
        base, props = parse_state(idx_to_name[arr[cell]])
        if base.endswith("_banner"):
            put(cell, f"{base}[{','.join([*(f'{key}={value}' for key, value in props.items()), patterns])}]")
    for x, y, z, state in frame_states(root):
        if not (0 <= x < width and 0 <= y < height and 0 <= z < length):
            continue
        i = idx_xyz(x, y, z, width, length)
        if parse_state(idx_to_name.get(arr[i], "minecraft:air"))[0] not in EMPTY_BLOCKS:
            continue
        put(i, state)
    return width, height, length, arr, idx_to_name


def load_stands(path: Path) -> list[Stand]:
    """Armour stands and cushions of a Sponge schematic, and the item frames that share their cell with a block."""
    root = as_v2(nbtlib.File.parse(io.BytesIO(gzip.open(path, "rb").read())))
    stands = read_stands(root)
    frames = frame_states(root)
    if frames or any(CART.match(stand.state) for stand in stands):
        width, height, length, arr, names = load_schem(path)

        def block_at(x: int, y: int, z: int) -> str:
            inside = 0 <= x < width and 0 <= y < height and 0 <= z < length
            return names[arr[idx_xyz(x, y, z, width, length)]] if inside else ""

        stands = [on_slope(stand, block_at) for stand in stands]
        for x, y, z, state in frames:
            if 0 <= x < width and 0 <= y < height and 0 <= z < length and parse_state(names[arr[idx_xyz(x, y, z, width, length)]])[0] not in FRAME_ENTITIES:
                stands.append(Stand(x + 0.5, y, z + 0.5, state))
    return stands


def is_display_only(base: str, y: int) -> bool:
    if base in DISPLAY_ALWAYS:
        return True
    return base in DISPLAY_Y0_FRAME and y == 0


def is_build_block(base: str, y: int) -> bool:
    if base in EMPTY_BLOCKS:
        return False
    return not is_display_only(base, y)


def build_aabb(
    width: int,
    height: int,
    length: int,
    arr: array,
    idx_to_name: dict[int, str],
) -> tuple[int, int, int, int, int, int] | None:
    minx = miny = minz = None
    maxx = maxy = maxz = None
    for z in range(length):
        for y in range(height):
            for x in range(width):
                state = idx_to_name[arr[idx_xyz(x, y, z, width, length)]]
                base, _props = parse_state(state)
                if not is_build_block(base, y):
                    continue
                if minx is None:
                    minx, miny, minz = x, y, z
                    maxx, maxy, maxz = x, y, z
                else:
                    minx = min(minx, x)
                    miny = min(miny, y)
                    minz = min(minz, z)
                    maxx = max(maxx, x)
                    maxy = max(maxy, y)
                    maxz = max(maxz, z)
    if minx is None:
        return None
    return minx, miny, minz, maxx, maxy, maxz


def origin_from_aabb(aabb: tuple[int, int, int, int, int, int]) -> tuple[float, int, float]:
    minx, miny, minz, maxx, _maxy, maxz = aabb
    return ((minx + maxx) / 2.0, miny, (minz + maxz) / 2.0)


def to_item_id(base: str) -> str:
    if base == "minecraft:wall_torch":
        return "minecraft:torch"
    if base == "minecraft:soul_wall_torch":
        return "minecraft:soul_torch"
    if base == "minecraft:redstone_wall_torch":
        return "minecraft:redstone_torch"
    if base == "minecraft:redstone_wire":
        return "minecraft:redstone"
    if base == "minecraft:tripwire":
        return "minecraft:string"
    for old, new in WALL_SUFFIX_SWAPS:
        if base.endswith(old):
            return base[: -len(old)] + new
    return base


def item_quantity(base: str, props: dict[str, str]) -> int | None:
    if base in SKIP_ITEMS:
        return None
    if props.get("half") == "upper" and (
        base.endswith("_door") or base in TALL_DOUBLE_BLOCKS
    ):
        return None
    if props.get("part") == "head" and base.endswith("_bed"):
        return None
    qty = 1
    if props.get("type") == "double" and base.endswith("_slab"):
        qty = 2
    if "candles" in props:
        qty = max(1, int(props["candles"]))
    if "pickles" in props:
        qty = max(1, int(props["pickles"]))
    if "flower_amount" in props:
        qty = max(1, int(props["flower_amount"]))
    if "segment_amount" in props:
        qty = max(1, int(props["segment_amount"]))
    if base == "minecraft:snow":
        qty = max(1, int(props.get("layers", 1)))
    return qty


@functools.lru_cache(maxsize=4)
def load_lang(jar: Path) -> dict[str, str]:
    if not jar.is_file():
        return {}
    with zipfile.ZipFile(jar) as zf:
        try:
            return json.loads(zf.read("assets/minecraft/lang/en_us.json"))
        except KeyError:
            return {}


def display_name(item_id: str, lang: dict[str, str]) -> str:
    ns, _, path = item_id.partition(":")
    if not path:
        ns, path = "minecraft", item_id
    for key in (f"block.{ns}.{path}", f"item.{ns}.{path}"):
        if key in lang:
            return lang[key]
    return path.replace("_", " ").title()


def slug_to_name(slug: str) -> str:
    return slug.replace("-", " ").title()


def iter_library_stamps(library: Path, category: str) -> list[Path]:
    cat_dir = library / category
    if not cat_dir.is_dir():
        return []
    stamps: list[Path] = []
    for stamp_dir in sorted(cat_dir.iterdir()):
        if stamp_dir.is_dir() and (stamp_dir / "schematic.schem").is_file():
            stamps.append(stamp_dir)
    return stamps


PLAIN_SOLID_WORDS = (
    "concrete", "terracotta", "wool", "planks", "_log", "_wood", "stone", "brick", "deepslate",
    "quartz_block", "smooth_quartz", "andesite", "diorite", "granite", "tuff", "calcite",
    "purpur_block", "prismarine", "blackstone", "basalt", "sandstone", "netherrack", "dirt", "mud",
)
NOT_PLAIN_SOLID_WORDS = (
    "_slab", "_stairs", "_wall", "_button", "_pressure_plate", "_fence", "_door", "_trapdoor",
    "_sign", "_powder", "_ore", "glass", "glazed", "infested", "redstone", "stonecutter",
    "grindstone", "lodestone", "dripstone", "glowstone", "soul", "magma", "path", "reinforced",
)
REDSTONE_PARTS = frozenset(
    f"minecraft:{name}"
    for name in (
        "redstone_wire", "redstone_torch", "redstone_wall_torch", "repeater", "comparator",
        "lever", "observer", "target", "daylight_detector", "tripwire_hook",
        "sculk_sensor", "calibrated_sculk_sensor", "lightning_rod",
    )
)
PISTON_PARTS = frozenset({"minecraft:piston", "minecraft:sticky_piston", "minecraft:piston_head"})
ROLE_CATALOGS = frozenset({"redstone"})
"""Categories whose materials lists mark interchangeable blocks; builds elsewhere are about looks."""
ROLE_ORDER = ("exact", "power", "any")
"""exact: this block and no other. power: any full solid block, because it carries a redstone
signal or holds a redstone part. any: any full solid block; it only shapes or decorates the build."""


def is_plain_solid(base: str) -> bool:
    """A full, opaque, ordinary block that another full solid block could stand in for."""
    path = base.removeprefix("minecraft:")
    if path == "mud" or any(word in path for word in NOT_PLAIN_SOLID_WORDS):
        return False
    return any(word in path for word in PLAIN_SOLID_WORDS)


def is_redstone_part(base: str) -> bool:
    return base in REDSTONE_PARTS or base.endswith(("_button", "_pressure_plate"))


def block_roles(width: int, height: int, length: int, arr: array, idx_to_name: dict[int, str],
                also_solid: frozenset[str] = frozenset()) -> list[str]:
    """ROLE_ORDER role of every cell: plain solid blocks touching redstone must carry power,
    those touching a piston must stay as built, and the rest are interchangeable.
    also_solid: blocks to treat as plain solid in this build, because they were swapped in for one."""
    bases = [parse_state(idx_to_name[i])[0] for i in arr]
    roles = ["exact"] * len(bases)
    for y in range(height):
        for z in range(length):
            for x in range(width):
                i = idx_xyz(x, y, z, width, length)
                if not is_plain_solid(bases[i]) and bases[i] not in also_solid:
                    continue
                role = "any"
                for dx, dy, dz in ((1, 0, 0), (-1, 0, 0), (0, 1, 0), (0, -1, 0), (0, 0, 1), (0, 0, -1)):
                    nx, ny, nz = x + dx, y + dy, z + dz
                    if not (0 <= nx < width and 0 <= ny < height and 0 <= nz < length):
                        continue
                    neighbour = bases[idx_xyz(nx, ny, nz, width, length)]
                    if neighbour in PISTON_PARTS:
                        role = "exact"
                        break
                    if is_redstone_part(neighbour):
                        role = "power"
                roles[i] = role
    return roles


def materials_for_schem(path: Path, jar: Path = DEFAULT_JAR, roles: bool = False,
                        also_solid: frozenset[str] = frozenset()) -> list[MaterialRow]:
    """Item counts for a schematic; with roles, interchangeable solid blocks get their own rows.
    also_solid blocks always count, even gray concrete, which is otherwise a showcase floor."""
    width, height, length, arr, idx_to_name = load_schem(path)
    cell_roles = block_roles(width, height, length, arr, idx_to_name, also_solid) if roles else ["exact"] * len(arr)
    items: Counter[tuple[str, str]] = Counter()
    for palette_index, role in zip(arr, cell_roles):
        state = idx_to_name[palette_index]
        base, props = parse_state(state)
        qty = 1 if base in also_solid else item_quantity(base, props)
        if qty is None:
            continue
        items[(to_item_id(base), role)] += qty
    for item_id, count in stand_items(load_stands(path)).items():
        items[(item_id, "exact")] += count
    lang = load_lang(jar)
    rows: list[MaterialRow] = []
    for (item_id, role), count in sorted(items.items(), key=lambda kv: (ROLE_ORDER.index(kv[0][1]), -kv[1])):
        row: MaterialRow = {"id": item_id, "count": count, "name": display_name(item_id, lang)}
        if role != "exact":
            row["role"] = role
        rows.append(row)
    return rows
