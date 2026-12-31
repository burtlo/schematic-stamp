"""
Armour stands, cushions and framed items: reading them from a schematic's entities, and their shape.

A stand can share its space with a block (a piston pushes one over it), so unlike an item frame it is kept beside the
blocks: a position, and a pseudo block state such as `minecraft:armor_stand[rotation=0,head=iron_helmet]` that says how
it is drawn. `rotation` is the way it faces in eighths of a turn from south, the only ways one can be placed by hand.
It is drawn as placed by hand: full size, without arms, in the usual pose.

Tropical fish are kept the same way, drawn where they were put; in game they swim about.

Bees and boats are for ropes: `rope` is how far it is, in hundredths of a block, from where they are to the middle of the
fence post their lead is tied to.

Minecarts (`minecraft:hopper_minecart[rotation=6]`) and sheep (`minecraft:sheep[rotation=0,color=white,sheared=false]`)
are for rails and farms.

Cushions (`minecraft:cushion[color=red]`) are kept the same way, and so are item frames in a cell that also holds a block,
like a pressure plate laid over one. A frame in an empty cell is a pseudo block instead (schem_io.load_schem).
"""
from __future__ import annotations

import math
import re
from collections import Counter
from typing import Callable, NamedTuple

import nbtlib

ARMOR_STAND = "minecraft:armor_stand"
CUSHION = "minecraft:cushion"
FRAMES = ("minecraft:item_frame", "minecraft:glow_item_frame")
FISH = "minecraft:tropical_fish"
BEE = "minecraft:bee"
SHEEP = "minecraft:sheep"
CARTS = {"": "minecart", "chest": "chest_minecart", "hopper": "hopper_minecart", "furnace": "furnace_minecart", "tnt": "tnt_minecart"}
CART = re.compile(r"^minecraft:(?:(chest|hopper|furnace|tnt)_)?minecart\b")
BOAT = re.compile(r"^minecraft:([a-z_]+)_boat\b")
"""Not the ones with a chest."""
FISH_PATTERNS = ("kob", "sunstreak", "snooper", "dasher", "brinely", "spotty", "flopper", "stripey", "glitter", "blockfish", "betty", "clayfish")
"""In the order the game numbers them: six for the small fish, then six for the large one."""
DYES = ("white", "orange", "magenta", "light_blue", "yellow", "lime", "pink", "gray", "light_gray", "cyan", "purple", "blue", "brown", "green", "red", "black")
FRAME_FACINGS = ("down", "up", "north", "south", "west", "east")
FACING_STEP = {"down": (0, -1, 0), "up": (0, 1, 0), "north": (0, 0, -1), "south": (0, 0, 1), "west": (-1, 0, 0), "east": (1, 0, 0)}
FRAME_OFF_MIDDLE = 0.46875
"""How far from the middle of its cell a frame's position is, towards what it hangs on."""
FACINGS = ("south", "south-west", "west", "north-west", "north", "north-east", "east", "south-east")
SLOTS = ("head", "chest", "legs", "feet")
OLD_SLOTS = ("feet", "legs", "chest", "head")
"""The order of the ArmorItems list used before `equipment`."""


Point = tuple[float, float, float]


class Stand(NamedTuple):
    x: float
    y: float
    z: float
    state: str


def stand_state(rotation: int, worn: dict[str, str]) -> str:
    return f"{ARMOR_STAND}[{','.join([f'rotation={rotation % 8}', *(f'{slot}={worn[slot]}' for slot in SLOTS if worn.get(slot))])}]"


def stand_props(state: str) -> dict[str, str]:
    return dict(part.split("=", 1) for part in state.partition("[")[2].rstrip("]").split(",") if "=" in part)


def worn_items(data: nbtlib.Compound) -> dict[str, str]:
    slots = dict(data.get("equipment", {})) or dict(zip(OLD_SLOTS, data.get("ArmorItems", [])))
    return {slot: str(slots[slot]["id"]).removeprefix("minecraft:") for slot in SLOTS if slots.get(slot) and "id" in slots[slot]}


def fish_state(rotation: int, variant: int) -> str:
    """The game packs a fish's looks in one number: size, pattern, and the two colours, a byte each."""
    pattern = FISH_PATTERNS[(variant & 1) * 6 + (variant >> 8 & 0xFF) % 6]
    return f"{FISH}[rotation={rotation % 8},base={DYES[variant >> 16 & 15]},color={DYES[variant >> 24 & 15]},pattern={pattern}]"


def fish_variant(props: dict[str, str]) -> int:
    large, pattern = divmod(FISH_PATTERNS.index(props["pattern"]), 6)
    return large | pattern << 8 | DYES.index(props["base"]) << 16 | DYES.index(props["color"]) << 24


def is_boat(kind: str) -> bool:
    return bool(BOAT.match(kind)) and "_chest_boat" not in kind


def tied_state(kind: str, rotation: int, at: Point, post: tuple[int, int, int] | None) -> str:
    """A bee or a boat, and the fence its lead is tied to."""
    if not post:
        return f"{kind}[rotation={rotation % 8}]"
    away = (post[0] + 0.5 - at[0], post[1] - at[1], post[2] + 0.5 - at[2])
    return f"{kind}[rotation={rotation % 8},rope={':'.join(str(math.floor(v * 100 + 0.5)) for v in away)}]"


def on_slope(stand: Stand, block_at: Callable[[int, int, int], str]) -> Stand:
    """A cart on a sloped rail is drawn tilted; its state says which way is up."""
    if not CART.match(stand.state):
        return stand
    x, y, z = (math.floor(v) for v in stand[:3])
    rail = next((state for state in (block_at(x, y - 1, z), block_at(x, y, z)) if "rail[" in state), "")
    slope = re.search(r"shape=ascending_(\w+)", rail)
    return stand._replace(state=f"{stand.state[:-1]},uphill={slope[1]}]") if slope else stand


def tied_to(stand: Stand) -> tuple[int, int, int] | None:
    rope = stand_props(stand.state).get("rope")
    return tuple(math.floor(at + int(v) / 100 + 0.01) for at, v in zip(stand[:3], rope.split(":"))) if rope else None


def _facing(entity: nbtlib.Compound, data: nbtlib.Compound) -> int:
    yaw = float((entity.get("Rotation") or data.get("Rotation") or [0.0])[0])
    return math.floor(yaw / 45 + 0.5)


def read_stands(root: nbtlib.Compound) -> list[Stand]:
    """Positions are of the middle of the base, from the schematic's minimum corner. Invisible stands are left out."""
    out = []
    for entity in root.get("Entities", []):
        data = entity.get("Data", entity)
        kind = str(entity.get("Id", data.get("id", "")))
        if kind == CUSHION:
            out.append(Stand(*(float(v) for v in entity["Pos"]), f"{CUSHION}[color={data.get('color', 'white')}]"))
        if kind == FISH:
            out.append(Stand(*(float(v) for v in entity["Pos"]), fish_state(_facing(entity, data), int(data.get("Variant", 0)))))
        if CART.match(kind):
            out.append(Stand(*(float(v) for v in entity["Pos"]), f"{kind}[rotation={_facing(entity, data) % 8}]"))
        if kind == SHEEP:
            wool = f"color={DYES[int(data.get('Color', 0)) & 15]},sheared={'true' if int(data.get('Sheared', 0)) else 'false'}"
            out.append(Stand(*(float(v) for v in entity["Pos"]), f"{SHEEP}[rotation={_facing(entity, data) % 8},{wool}]"))
        if kind == BEE or is_boat(kind):
            at = tuple(float(v) for v in entity["Pos"])
            leash = data.get("leash")
            post = tuple(int(v) for v in leash) if isinstance(leash, nbtlib.IntArray) and len(leash) == 3 else None
            out.append(Stand(*at, tied_state(kind, _facing(entity, data), at, post)))
        if kind != ARMOR_STAND or int(data.get("Invisible", 0)):
            continue
        x, y, z = (float(v) for v in entity["Pos"])
        out.append(Stand(x, y, z, stand_state(_facing(entity, data), worn_items(data))))
    return out


def stand_entity(stand: Stand) -> nbtlib.Compound:
    props = stand_props(stand.state)
    kind = stand.state.partition("[")[0]
    if kind == CUSHION:
        return nbtlib.Compound({
            "Id": nbtlib.String(CUSHION),
            "Pos": nbtlib.List[nbtlib.Double]([nbtlib.Double(v) for v in stand[:3]]),
            "color": nbtlib.String(props["color"]),
        })
    if kind == BEE or kind == SHEEP or is_boat(kind) or CART.match(kind):
        entity = nbtlib.Compound({
            "Id": nbtlib.String(kind),
            "Pos": nbtlib.List[nbtlib.Double]([nbtlib.Double(v) for v in stand[:3]]),
            "Rotation": nbtlib.List[nbtlib.Float]([nbtlib.Float(int(props["rotation"]) * 45), nbtlib.Float(0)]),
        })
        if kind == SHEEP:
            entity["Color"] = nbtlib.Byte(DYES.index(props["color"]))
            entity["Sheared"] = nbtlib.Byte(props["sheared"] == "true")
        if tied_to(stand):
            entity["leash"] = nbtlib.IntArray(tied_to(stand))
        return entity
    if kind == FISH:
        return nbtlib.Compound({
            "Id": nbtlib.String(FISH),
            "Pos": nbtlib.List[nbtlib.Double]([nbtlib.Double(v) for v in stand[:3]]),
            "Rotation": nbtlib.List[nbtlib.Float]([nbtlib.Float(int(props["rotation"]) * 45), nbtlib.Float(0)]),
            "Variant": nbtlib.Int(fish_variant(props)),
            "FromBucket": nbtlib.Byte(1),
        })
    if kind in FRAMES:
        step = FACING_STEP[props["facing"]]
        middle = (stand.x, stand.y + 0.5, stand.z)
        frame = nbtlib.Compound({
            "Id": nbtlib.String(kind),
            "Pos": nbtlib.List[nbtlib.Double]([nbtlib.Double(v - FRAME_OFF_MIDDLE * s) for v, s in zip(middle, step)]),
            "block_pos": nbtlib.IntArray([math.floor(v) for v in middle]),
            "Facing": nbtlib.Byte(FRAME_FACINGS.index(props["facing"])),
        })
        if "item" in props:
            frame["Item"] = nbtlib.Compound({"id": nbtlib.String(f"minecraft:{props['item']}"), "count": nbtlib.Int(1)})
        if "turn" in props:
            frame["ItemRotation"] = nbtlib.Byte(int(props["turn"]))
        return frame
    entity = nbtlib.Compound({
        "Id": nbtlib.String(ARMOR_STAND),
        "Pos": nbtlib.List[nbtlib.Double]([nbtlib.Double(v) for v in stand[:3]]),
        "Rotation": nbtlib.List[nbtlib.Float]([nbtlib.Float(int(props["rotation"]) * 45), nbtlib.Float(0)]),
    })
    worn = {slot: nbtlib.Compound({"id": nbtlib.String(f"minecraft:{props[slot]}"), "count": nbtlib.Int(1)}) for slot in SLOTS if slot in props}
    if worn:
        entity["equipment"] = nbtlib.Compound(worn)
    return entity


def stand_items(stands: list[Stand]) -> Counter[str]:
    """The stands themselves and all they wear, cushions, frames with what is in them, boats, carts and leads. A bee or a sheep is no item."""
    items: Counter[str] = Counter()
    for stand in stands:
        props = stand_props(stand.state)
        kind = stand.state.partition("[")[0]
        if kind == CUSHION:
            items[f"minecraft:{props['color']}_cushion"] += 1
            continue
        if kind == SHEEP:
            continue
        if CART.match(kind):
            items[kind] += 1
            continue
        if kind == BEE or is_boat(kind):
            items.update([*([] if kind == BEE else [kind]), *(["minecraft:lead"] if "rope" in props else [])])
            continue
        if kind == FISH:
            items[f"{FISH}_bucket"] += 1
            continue
        if kind in FRAMES:
            items.update([kind, *([f"minecraft:{props['item']}"] if "item" in props else [])])
            continue
        items.update([ARMOR_STAND, *(f"minecraft:{props[slot]}" for slot in SLOTS if slot in props)])
    return items


class Part(NamedTuple):
    """A box as the game's entity models give it: y runs down, the front looks to -z, and it is turned about `pivot`."""

    texture: tuple[int, int]
    corner: Point
    size: tuple[int, int, int]
    pivot: Point = (0, 0, 0)
    turn: Point = (0, 0, 0)
    grow: float = 0
    mirror: bool = False


FLOOR = 1.501 * 16
"""Where the ground is in the game's entity models. The game lifts them that thousandth of a block too, so that what is level with the ground, like the shoulders of a stand sunk in it, does not flicker."""

STAND_PARTS = (
    Part((0, 0), (-1, -7, -1), (2, 7, 2), (0, 1, 0)),
    Part((0, 26), (-6, 0, -1.5), (12, 3, 3)),
    Part((8, 0), (-1, 0, -1), (2, 11, 2), (-1.9, 12, 0), (1, 0, 1)),
    Part((40, 16), (-1, 0, -1), (2, 11, 2), (1.9, 12, 0), (-1, 0, -1), mirror=True),
    Part((16, 0), (-3, 3, -1), (2, 7, 2)),
    Part((48, 16), (1, 3, -1), (2, 7, 2)),
    Part((0, 48), (-4, 10, -1), (8, 2, 2)),
    Part((0, 32), (-6, 11, -6), (12, 1, 12), (0, 12, 0)),
)

CLEAR = 0.025
"""Pixels taken off what is as wide as a block (cushions, carts, boats), so its sides do not flicker against a block it is
partly in. The game does it with less, or with a small random shift; the viewer cannot tell less than this apart from afar."""
CUSHION_PART = Part((0, 0), (-8, 20, -8), (16, 4, 16), grow=-CLEAR)
FISH_PARTS = {
    "a": (
        Part((0, 0), (-1, -1.5, -3), (2, 3, 6), (0, 22, 0)),
        Part((22, -6), (0, -1.5, 0), (0, 3, 6), (0, 22, 3)),
        Part((2, 16), (-2, -1, 0), (2, 2, 0), (-1, 22.5, 0), (0, 45, 0)),
        Part((2, 12), (0, -1, 0), (2, 2, 0), (1, 22.5, 0), (0, -45, 0)),
        Part((10, -5), (0, -3, 0), (0, 3, 6), (0, 20.5, -3)),
    ),
    "b": (
        Part((0, 20), (-1, -3, -3), (2, 6, 6), (0, 19, 0)),
        Part((21, 16), (0, -3, 0), (0, 6, 5), (0, 19, 3)),
        Part((2, 16), (-2, 0, 0), (2, 2, 0), (-1, 20, 0), (0, 45, 0)),
        Part((2, 12), (0, 0, 0), (2, 2, 0), (1, 20, 0), (0, -45, 0)),
        Part((20, 11), (0, -4, 0), (0, 4, 6), (0, 16, -3)),
        Part((20, 21), (0, 0, 0), (0, 4, 6), (0, 22, -3)),
    ),
}
BEE_PARTS = (
    Part((0, 0), (-3.5, -4, -5), (7, 7, 10), (0, 19, 0)),
    Part((26, 7), (0, -1, 5), (0, 1, 2), (0, 19, 0)),
    Part((2, 0), (1.5, -2, -3), (1, 2, 3), (0, 17, -5)),
    Part((2, 3), (-2.5, -2, -3), (1, 2, 3), (0, 17, -5)),
    Part((0, 18), (-9, 0, 0), (9, 0, 6), (-1.5, 15, -3), (0, -15, 0)),
    Part((0, 18), (0, 0, 0), (9, 0, 6), (1.5, 15, -3), (0, 15, 0), mirror=True),
    Part((26, 1), (-5, 0, 0), (7, 2, 0), (1.5, 22, -2)),
    Part((26, 3), (-5, 0, 0), (7, 2, 0), (1.5, 22, 0)),
    Part((26, 5), (-5, 0, 0), (7, 2, 0), (1.5, 22, 2)),
)
BOAT_PARTS = (
    Part((0, 0), (-14, -9, -3), (28, 16, 3), (0, 21, 1), (90, 0, 0)),
    Part((0, 19), (-13, -7, -1), (18, 6, 2), (-15, 22, 4), (0, 270, 0)),
    Part((0, 27), (-8, -7, -1), (16, 6, 2), (15, 22, 0), (0, 90, 0)),
    Part((0, 35), (-14, -7, -1), (28, 6, 2), (0, 22, -9), (0, 180, 0)),
    Part((0, 43), (-14, -7, -1), (28, 6, 2), (0, 22, 9)),
)
"""Its long side is along x; the oars are left out."""
CART_PARTS = (
    Part((0, 10), (-10, -8, -1), (20, 16, 2), (0, 22, 0), (90, 0, 0)),
    Part((0, 0), (-8, -9, -1), (16, 8, 2), (-9, 22, 0), (0, 270, 0)),
    Part((0, 0), (-8, -9, -1), (16, 8, 2), (9, 22, 0), (0, 90, 0)),
    Part((0, 0), (-8, -9, -1), (16, 8, 2), (0, 22, -7), (0, 180, 0)),
    Part((0, 0), (-8, -9, -1), (16, 8, 2), (0, 22, 7)),
)
"""Its long side is along x, like a boat's."""
CART_LOADS = {"chest": ("chest[facing=north]", 0.375), "hopper": ("hopper[facing=down]", 0.046875), "furnace": ("furnace[facing=north]", 0.375), "tnt": ("tnt", 0.375)}
"""The block in each kind of cart, at three quarters of its size, and how high its bottom is."""
SHEEP_LEGS = ((-3, 12, 7), (3, 12, 7), (-3, 12, -5), (3, 12, -5))
SHEEP_PARTS = (
    Part((0, 0), (-3, -4, -6), (6, 6, 8), (0, 6, -8)),
    Part((28, 8), (-4, -10, -7), (8, 16, 6), (0, 5, 2), (90, 0, 0)),
    *(Part((0, 16), (-2, 0, -2), (4, 12, 4), leg) for leg in SHEEP_LEGS),
)
WOOL_PARTS = (
    Part((0, 0), (-3, -4, -4), (6, 6, 6), (0, 6, -8), grow=0.6),
    Part((28, 8), (-4, -10, -7), (8, 16, 6), (0, 5, 2), (90, 0, 0), grow=1.75),
    *(Part((0, 16), (-2, 0, -2), (4, 6, 4), leg, grow=0.5) for leg in SHEEP_LEGS),
)
KNOT_PART = Part((0, 0), (-3, -8, -3), (6, 8, 6), (0, 18, 0))
ROPE_PIECES = 24
ROPE_HALF = 0.025
ROPE_TINT = (0.5, 0.4, 0.3)
HEAD = Part((0, 0), (-4, -8, -4), (8, 8, 8), (0, 1, 0))
BODY = Part((16, 16), (-4, 0, -2), (8, 12, 4))
ARMS = (
    Part((40, 16), (-3, -2, -2), (4, 12, 4), (-5, 2, 0), (-15, 0, 10)),
    Part((40, 16), (-1, -2, -2), (4, 12, 4), (5, 2, 0), (-10, 0, -10), mirror=True),
)
LEGS = (
    Part((0, 16), (-2, 0, -2), (4, 12, 4), (-1.9, 11, 0), (1, 0, 1), grow=-0.1),
    Part((0, 16), (-2, 0, -2), (4, 12, 4), (1.9, 11, 0), (-1, 0, -1), grow=-0.1, mirror=True),
)
ARMOUR = {
    "helmet": ("humanoid", 1.0, (HEAD,)),
    "chestplate": ("humanoid", 1.0, (BODY, *ARMS)),
    "leggings": ("humanoid_leggings", 0.5, (BODY, *LEGS)),
    "boots": ("humanoid", 1.0, LEGS),
}
"""Sheet, how far it stands off the body, and the parts each piece covers."""
ARMOUR_SHEETS = {"golden": "gold", "turtle": "turtle_scute"}
LEATHER_BROWN = (160 / 255, 101 / 255, 64 / 255)
SKULL_SHEETS = {
    "skeleton_skull": "entity/skeleton/skeleton",
    "wither_skeleton_skull": "entity/skeleton/wither_skeleton",
    "zombie_head": "entity/zombie/zombie",
    "creeper_head": "entity/creeper/creeper",
    "player_head": "entity/player/wide/steve",
}
SKULL_SCALE = 1.1875
BLOCK_SCALE = 0.625


def _turned(point: Point, turn: Point) -> Point:
    """Turned about x, then y, then z, in degrees."""
    x, y, z = point
    a, b, c = (math.radians(v) for v in turn)
    y, z = y * math.cos(a) - z * math.sin(a), y * math.sin(a) + z * math.cos(a)
    x, z = x * math.cos(b) + z * math.sin(b), -x * math.sin(b) + z * math.cos(b)
    x, y = x * math.cos(c) - y * math.sin(c), x * math.sin(c) + y * math.cos(c)
    return x, y, z


def _placed(point: Point, rotation: int) -> Point:
    """A point of an entity model, in blocks from the corner of the cell the stand is in the middle of."""
    x, y, z = -point[0] / 16, (FLOOR - point[1]) / 16, point[2] / 16
    turn = math.radians(180 - rotation * 45)
    return 0.5 + x * math.cos(turn) + z * math.sin(turn), y, 0.5 - x * math.sin(turn) + z * math.cos(turn)


def _tilted(point: Point, uphill: str) -> Point:
    """The game turns a cart on a slope by 45 degrees, about a line six pixels above the rail."""
    (across, _, along), half = FACING_STEP[uphill], math.sqrt(0.5)
    up, ahead = point[1] - 0.375, (point[0] - 0.5) * across + (point[2] - 0.5) * along
    moved = (ahead - up) * half - ahead
    return point[0] + moved * across, 0.375 + (ahead + up) * half, point[2] + moved * along


def _quad(corners: list[Point], uvs: list[tuple[float, float]], middle: Point, tex: str, tint: Point, shade_of: Callable[[Point], float]) -> dict:
    """A face with its front away from `middle`, whichever way round its corners were given."""
    a, b, c = corners[:3]
    u, v = [b[i] - a[i] for i in range(3)], [c[i] - a[i] for i in range(3)]
    normal = (u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0])
    out = [sum(corner[i] for corner in corners) / 4 - middle[i] for i in range(3)]
    if sum(n * o for n, o in zip(normal, out)) < 0:
        corners, uvs, normal = corners[::-1], uvs[::-1], tuple(-n for n in normal)
    return {"verts": corners, "uvs": uvs, "tex": tex, "tint": tint, "shade": shade_of(normal), "cull": None}


def _box(part: Part, sheet: str, rotation: int, shade_of: Callable[[Point], float], *, grow: float = 0, scale: float = 1, tint: Point = (1, 1, 1)) -> list[dict]:
    (u, v), (w, h, d) = part.texture, part.size
    grow += part.grow
    lo = [c * scale - grow for c in part.corner]
    hi = [(c + s) * scale + grow for c, s in zip(part.corner, part.size)]

    def at(px: float, py: float, pz: float) -> Point:
        point = _turned(tuple(a + (b - a) * t for a, b, t in zip(lo, hi, (px, py, pz))), part.turn)
        return _placed(tuple(p + q for p, q in zip(point, part.pivot)), rotation)

    # Each face's top left, top right, bottom right and bottom left on the sheet, as corners of the box.
    faces = {
        "right": ((u, v + d, d, h), ((0, 0, 1), (0, 0, 0), (0, 1, 0), (0, 1, 1))),
        "front": ((u + d, v + d, w, h), ((0, 0, 0), (1, 0, 0), (1, 1, 0), (0, 1, 0))),
        "left": ((u + d + w, v + d, d, h), ((1, 0, 0), (1, 0, 1), (1, 1, 1), (1, 1, 0))),
        "back": ((u + 2 * d + w, v + d, w, h), ((1, 0, 1), (0, 0, 1), (0, 1, 1), (1, 1, 1))),
        "top": ((u + d, v, w, d), ((0, 0, 1), (1, 0, 1), (1, 0, 0), (0, 0, 0))),
        "bottom": ((u + d + w, v, w, d), ((0, 1, 1), (1, 1, 1), (1, 1, 0), (0, 1, 0))),
    }
    middle = at(0.5, 0.5, 0.5)
    quads = []
    for region, corners in faces.values():
        if 0 in region[2:] or corners is faces["back"][1] and d == 0 or corners is faces["left"][1] and w == 0 or corners is faces["bottom"][1] and h == 0:
            continue  # A flat fin is one face, seen from both sides.
        if part.mirror:
            corners = tuple((1 - x, y, z) for x, y, z in corners)
        tex = f"{sheet}@{','.join(map(str, region))}"
        quads.append(_quad([at(*c) for c in corners], [(0, 0), (16, 0), (16, 16), (0, 16)], middle, tex, tint, shade_of))
    return quads


def _rope(start: Point, end: Point, shade_of: Callable[[Point], float]) -> list[dict]:
    """A lead as the game hangs it: straight seen from above, and lying flattest at its lower end."""
    dx, dy, dz = (b - a for a, b in zip(start, end))
    flat = math.hypot(dx, dz) or 1
    side = (-dz / flat * ROPE_HALF, 0, dx / flat * ROPE_HALF) if dx or dz else (ROPE_HALF, 0, 0)

    def at(piece: int) -> Point:
        f = piece / ROPE_PIECES
        return start[0] + dx * f, start[1] + (dy * f * f if dy > 0 else dy - dy * (1 - f) ** 2), start[2] + dz * f

    quads = []
    for piece in range(ROPE_PIECES):
        a, b = at(piece), at(piece + 1)
        tint = tuple(c * (0.7 if piece % 2 else 1) for c in ROPE_TINT)
        for across in (side, (0, ROPE_HALF, 0)):
            corners = [tuple(p + s * c for p, c in zip(point, across)) for point, s in ((a, -1), (a, 1), (b, 1), (b, -1))]
            quads.append({"verts": corners, "uvs": [(0, 0), (1, 0), (1, 1), (0, 1)], "tex": "block/white_wool", "tint": tint, "shade": 1.0, "cull": None})
    return quads


def _tied(kind: str, rotation: int, props: dict[str, str], shade_of: Callable[[Point], float]) -> list[dict]:
    """A bee or a boat with its lead and the knot at the other end."""
    boat = BOAT.match(kind)
    sheet, parts, turned = (f"entity/boat/{boat[1]}", BOAT_PARTS, rotation + 2) if boat else ("entity/bee/bee", BEE_PARTS, rotation)
    quads = [q for part in parts for q in _box(part, sheet, turned, shade_of, grow=-CLEAR if boat else 0)]
    if "rope" not in props:
        return quads
    post = tuple(int(v) / 100 for v in props["rope"].split(":"))
    up, ahead = (0.495, 0.88) if boat else (0.15, 0.14)
    turn = math.radians(rotation * 45)
    start = (0.5 - math.sin(turn) * ahead, up, 0.5 + math.cos(turn) * ahead)
    for quad in _box(KNOT_PART, "entity/lead_knot/lead_knot", 4, shade_of):
        quads.append({**quad, "verts": [tuple(v + p for v, p in zip(vert, post)) for vert in quad["verts"]]})
    return quads + _rope(start, (post[0] + 0.5, post[1] + 0.575, post[2] + 0.5), shade_of)


def _armour(item: str, rotation: int, shade_of: Callable[[Point], float]) -> list[dict] | None:
    material, _, piece = item.rpartition("_")
    if piece not in ARMOUR:
        return None
    folder, grow, parts = ARMOUR[piece]
    sheet = f"entity/equipment/{folder}/{ARMOUR_SHEETS.get(material, material)}"
    leather = material == "leather"
    quads = [q for part in parts for q in _box(part, sheet, rotation, shade_of, grow=grow, tint=LEATHER_BROWN if leather else (1, 1, 1))]
    if leather:
        quads += [q for part in parts for q in _box(part, f"{sheet}_overlay", rotation, shade_of, grow=grow + 0.05)]
    return quads


def _head_block(item: str, rotation: int, bake: Callable[[str], list[dict]]) -> list[dict]:
    """A block worn on the head (a carved pumpkin), its north side to the front."""
    out = []
    for quad in bake(f"minecraft:{item}[facing=north]" if item == "carved_pumpkin" else f"minecraft:{item}"):
        verts = [_placed(((0.5 - x) * 16 * BLOCK_SCALE, -3 - (y - 0.5) * 16 * BLOCK_SCALE, (z - 0.5) * 16 * BLOCK_SCALE), rotation) for x, y, z in quad["verts"]]
        out.append({**quad, "verts": verts, "cull": None})
    return out


def stand_quads(state: str, bake: Callable[[str], list[dict]], shade_of: Callable[[Point], float], dyes: dict[str, Point] = {}) -> list[dict]:
    """Faces of a stand and what it wears, in the cell it is in the middle of."""
    props = stand_props(state)
    if state.startswith(CUSHION):
        return _box(CUSHION_PART, f"entity/cushion/{props.get('color', 'white')}_cushion", 4, shade_of)
    rotation = int(props.get("rotation", 0))
    kind = state.partition("[")[0]
    if cart := CART.match(kind):
        uphill = props.get("uphill")
        rotation = FACINGS.index(uphill) if uphill else rotation
        quads = [q for part in CART_PARTS for q in _box(part, "entity/minecart/minecart", rotation + 2, shade_of, grow=-CLEAR)]
        if cart[1]:
            block, up = CART_LOADS[cart[1]]
            quads += [{**quad, "verts": [(x * 0.75 + 0.125, y * 0.75 + up, z * 0.75 + 0.125) for x, y, z in quad["verts"]], "cull": None}
                      for quad in bake(f"minecraft:{block}")]
        return [{**quad, "verts": [_tilted(v, uphill) for v in quad["verts"]]} for quad in quads] if uphill else quads
    if kind == SHEEP:
        quads = [q for part in SHEEP_PARTS for q in _box(part, "entity/sheep/sheep", rotation, shade_of)]
        if props.get("sheared") != "true":
            quads += [q for part in WOOL_PARTS for q in _box(part, "entity/sheep/sheep_wool", rotation, shade_of, tint=dyes.get(props.get("color", "white")))]
        return quads
    if kind == BEE or is_boat(kind):
        return _tied(kind, rotation, props, shade_of)
    if state.startswith(FISH):
        body, pattern = divmod(FISH_PATTERNS.index(props["pattern"]), 6)
        sheet = f"entity/fish/tropical_{'ab'[body]}"
        looks = ((sheet, 0, props["base"]), (f"{sheet}_pattern_{pattern + 1}", 0.008, props["color"]))
        return [q for part in FISH_PARTS["ab"[body]] for tex, grow, dye in looks for q in _box(part, tex, rotation, shade_of, grow=grow, tint=dyes[dye])]
    quads = [q for part in STAND_PARTS for q in _box(part, "entity/armorstand/armorstand", rotation, shade_of)]
    for slot in SLOTS:
        item = props.get(slot)
        if not item:
            continue
        armour = _armour(item, rotation, shade_of)
        if armour is not None:
            quads += armour
        elif item in SKULL_SHEETS:
            quads += _box(HEAD, SKULL_SHEETS[item], rotation, shade_of, scale=SKULL_SCALE)
        elif slot == "head":
            quads += _head_block(item, rotation, bake)
    return quads
