"""Every block the viewer offers in place of another, grouped by shape, with the states each can take.

Blocks of one family take the same settings, so a swap within it keeps the direction, half and contents
(oak stairs for stone brick stairs). A swap to another family starts from that block's usual settings.
"""
from __future__ import annotations

import itertools
import re
from dataclasses import dataclass, field

from mc_block_models import MinecraftAssets, _parse_variant_key
from schem_io import EMPTY_BLOCKS, PISTON_PARTS, display_name, is_plain_solid, load_lang, parse_state, to_item_id
from solid_blocks import EXTRA_SOLIDS

Props = dict[str, list[str]]

# First match wins, so longer names come before the ones they end with.
SHAPES = (
    "wall_hanging_sign", "hanging_sign", "wall_sign", "sign", "wall_banner", "banner", "shulker_box", "trapdoor", "door",
    "stairs", "slab", "fence_gate", "fence", "button", "pressure_plate", "glass_pane", "candle", "leaves", "sapling",
    "tulip", "wall_fan", "coral_fan", "coral", "golem_statue", "chest", "shelf", "wall_skull", "wall_head", "skull", "head",
    "carpet", "lantern", "chain", "bars", "grate", "bulb", "lightning_rod", "concrete_powder", "anvil", "bed", "wall_torch", "torch",
    "campfire", "minecart", "rail", "cauldron", "froglight", "wall",
)
FAMILIES = {
    **dict.fromkeys(("furnace", "blast_furnace", "smoker"), "furnace"),
    **dict.fromkeys(("dropper", "dispenser"), "dispenser"),
    **dict.fromkeys(("piston", "sticky_piston"), "piston"),
    **dict.fromkeys(("glass", "tinted_glass"), "glass"),
    **dict.fromkeys(("sand", "red_sand", "gravel"), "concrete_powder"),
    **dict.fromkeys(("dandelion", "golden_dandelion", "poppy", "blue_orchid", "allium", "azure_bluet", "oxeye_daisy", "cornflower",
                     "lily_of_the_valley", "wither_rose", "torchflower", "closed_eyeblossom", "open_eyeblossom", "fern", "short_grass",
                     "dead_bush", "crimson_fungus", "warped_fungus", "crimson_roots", "warped_roots", "red_mushroom", "brown_mushroom"), "tulip"),
    **dict.fromkeys(("sunflower", "lilac", "rose_bush", "peony", "tall_grass", "large_fern"), "tall_flower"),
    **dict.fromkeys(("ender_chest", "redstone_torch", "redstone_wall_torch", "piston_head", "rail", "jack_o_lantern", "sea_lantern"), ""),
}
# Families that only shape or decorate a build, so a circuit beside them works the same with any member.
LOOKS_ONLY = frozenset({
    "solid", "stairs", "slab", "fence", "wall", "glass", "glass_pane", "bars", "carpet", "leaves", "tulip", "tall_flower", "sapling", "potted",
    "sign", "wall_sign", "hanging_sign", "wall_hanging_sign", "banner", "wall_banner", "candle", "lantern", "chain", "torch", "wall_torch",
    "coral", "coral_fan", "wall_fan", "froglight", "head", "skull", "wall_head", "wall_skull", "bed", "shelf",
})
# Shapes that can stand in water, as HOLDS_WATER in web/src/viewer/blockSwap.ts.
HOLDS_WATER = frozenset({
    "stairs", "slab", "fence", "wall", "glass_pane", "bars", "trapdoor", "leaves", "chain", "lantern", "chest", "grate", "lightning_rod",
    "sign", "wall_sign", "hanging_sign", "wall_hanging_sign",
})
# Placed by an item with another name.
PLACED_BY = {"redstone_wire": "redstone", "tripwire": "string"}
# Operator blocks, and ones that look like another block or cannot be placed as they are.
NOT_OFFERED = re.compile(r"(?:.*command_block|structure_block|structure_void|jigsaw|test_block|test_instance_block|barrier|light|infested_.*|moving_piston|item_frame|glow_item_frame)")
WALLS = (("wall_hanging_sign", "hanging_sign"), ("wall_sign", "sign"), ("wall_banner", "banner"), ("wall_fan", "fan"),
         ("wall_torch", "torch"), ("wall_skull", "skull"), ("wall_head", "head"))

HORIZONTAL = ["north", "east", "south", "west"]
TURNS = [str(turn) for turn in range(16)]
# Settings the game draws in code, so the block model files do not name them.
DRAWN_IN_CODE: dict[str, Props] = {
    "chest": {"facing": HORIZONTAL, "type": ["single", "left", "right"]},
    "banner": {"rotation": TURNS},
    "wall_banner": {"facing": HORIZONTAL},
    "bed": {"facing": HORIZONTAL, "part": ["foot", "head"]},
    "sign": {"rotation": TURNS},
    "hanging_sign": {"rotation": TURNS, "attached": ["false", "true"]},
    "wall_sign": {"facing": HORIZONTAL},
    "wall_hanging_sign": {"facing": HORIZONTAL},
    "skull": {"rotation": TURNS},
    "head": {"rotation": TURNS},
    "wall_skull": {"facing": HORIZONTAL},
    "wall_head": {"facing": HORIZONTAL},
    "shulker_box": {"facing": ["up", "down", *HORIZONTAL]},
}
DRAWN_ALONE: dict[str, Props] = {"ender_chest": {"facing": HORIZONTAL}, "decorated_pot": {"facing": HORIZONTAL}}

STANDS_UP = re.compile(r"end_rod|lightning_rod|shulker_box|amethyst_bud|amethyst_cluster|pointed_dripstone")
USUAL = {
    "axis": "y", "half": "bottom", "type": "bottom", "shape": "straight", "part": "foot", "hinge": "left", "face": "floor",
    "attachment": "floor", "mode": "compare", "thickness": "tip", "vertical_direction": "up", "delay": "1", "tilt": "none", "leaves": "small",
    "side_chain": "unconnected", "sculk_sensor_phase": "inactive", "trial_spawner_state": "inactive", "vault_state": "inactive",
    "creaking_heart_state": "uprooted", "orientation": "north_up", "level": "0",
}
USUAL_FOR: dict[str, dict[str, str]] = {
    "redstone_torch": {"lit": "true"}, "redstone_wall_torch": {"lit": "true"}, "campfire": {"lit": "true"}, "soul_campfire": {"lit": "true"},
    "redstone_wire": dict.fromkeys(HORIZONTAL, "side"), "hopper": {"facing": "down"},
    **dict.fromkeys(("brown_mushroom_block", "red_mushroom_block", "mushroom_stem"), dict.fromkeys(("up", "down", *HORIZONTAL), "true")),
    **dict.fromkeys(("glow_lichen", "sculk_vein", "resin_clump"), {"down": "true"}), "vine": {"north": "true"}, "pale_moss_carpet": {"bottom": "true"},
}


@dataclass
class Family:
    props: Props
    usual: dict[str, str]


@dataclass
class SwapBlocks:
    families: dict[str, Family] = field(default_factory=dict)
    """Settings that change how a block looks, and the value each starts at."""
    family_of: dict[str, str] = field(default_factory=dict)
    """Family of every block in the game, by id."""
    offered: list[tuple[str, str, str]] = field(default_factory=list)
    """(item id, block id, name) of each block on offer, by name."""

    def shape(self, base: str) -> str:
        """A family's name without what tells apart members with other settings."""
        return self.family_of.get(base, "").partition("#")[0]

    def same_family(self, a: str, b: str) -> bool:
        family = self.family_of.get(a)
        return a == b or (family is not None and family == self.family_of.get(b))

    def check(self, to: str, source: str) -> None:
        """Raise unless the state `to` may stand where `source` stood."""
        base, props = parse_state(to)
        old, had = parse_state(source)
        family = self.families.get(self.family_of.get(base, ""))
        if family is None or base not in self.placeable or not re.fullmatch(r"minecraft:[a-z0-9_]+(\[[a-z0-9_=,]+\])?", to):
            raise ValueError(f"{to} is not a block to build with.")
        same = self.same_family(old, base)
        for key, value in props.items():
            water = key == "waterlogged" and key in had and value in ("true", "false")  # not drawn, so no family lists it
            kept = water and had[key] == value and self.shape(base) in HOLDS_WATER
            if value not in family.props.get(key, []) and not kept and not (same and (water or had.get(key) == value)):
                raise ValueError(f"{to} is not a state of that block.")
        if not swappable(source):
            raise ValueError(f"{source} cannot be swapped.")
        if not same and (fills_two(source) or fills_two(to)):
            raise ValueError("Doors, beds and tall plants can only be swapped for their own kind.")

    @property
    def placeable(self) -> set[str]:
        bases = {base for _, base, _ in self.offered}
        return bases | {wall for base in bases if (wall := wall_form(base)) and wall in self.family_of}


def fills_two(state: str) -> bool:
    """Whether a block is half of one that fills two spaces: a door, bed or tall plant."""
    props = parse_state(state)[1]
    return props.get("half") in ("upper", "lower") or props.get("part") in ("foot", "head")


def swappable(state: str) -> bool:
    base, props = parse_state(state)
    return base not in EMPTY_BLOCKS and base != "minecraft:piston_head" and not (base in PISTON_PARTS and props.get("extended") == "true")


def wall_form(base: str) -> str | None:
    """The block an item becomes on the side of another block: a torch's wall torch."""
    for wall, floor in WALLS:
        if base.endswith(floor) and not base.endswith(wall) and not (floor == "sign" and base.endswith("hanging_sign")):
            return base[: -len(floor)] + wall
    return None


def shape_of(name: str) -> str:
    base = f"minecraft:{name}"
    if is_plain_solid(base) or base in EXTRA_SOLIDS:
        return "solid"
    if name in FAMILIES:
        return FAMILIES[name] or name
    if name.startswith("potted_"):
        return "potted"
    if name.endswith("stained_glass"):
        return "glass"
    shape = next((shape for shape in SHAPES if name == shape or name.endswith(f"_{shape}")), name)
    return shape.replace("skull", "head")


def model_props(assets: MinecraftAssets, name: str) -> Props:
    """The settings a block's model file tells apart, with every value they take."""
    found: dict[str, set[str]] = {}

    def read(when: dict) -> None:
        for key, value in when.items():
            if key in ("OR", "AND"):
                for part in value:
                    read(part)
            else:
                found.setdefault(key, set()).update(str(value).split("|"))

    spec = assets._read_json(f"blockstates/{name}.json") or {}  # noqa: SLF001
    for key in spec.get("variants") or {}:
        read(_parse_variant_key(key))
    for part in spec.get("multipart") or []:
        read(part.get("when") or {})
    for values in found.values():
        # A part that only shows for some values leaves the rest out.
        if values & {"true", "false"}:
            values.update(("true", "false"))
        elif values & {"low", "tall"}:
            values.add("none")
    if "flower_amount" in found or "segment_amount" in found:
        found["flower_amount" if "flower_amount" in found else "segment_amount"].add("1")
    if name == "composter":
        found["level"].add("0")
    if name.endswith("_leaves"):
        # Not drawn, but leaves placed without it wither away.
        found["persistent"] = {"true", "false"}
    return {key: sorted(values, key=lambda v: (len(v), v) if v.isdigit() else (0, v)) for key, values in sorted(found.items())}


def usual_value(name: str, key: str, values: list[str]) -> str:
    special = USUAL_FOR.get(name, {}).get(key)
    if special in values:
        return special
    if key == "facing":
        return "up" if STANDS_UP.search(name) and "up" in values else "north" if "north" in values else values[0]
    if key == "persistent" or (key == "up" and name.endswith("_wall")):
        return "true"
    if values == ["false", "true"]:
        return "false"
    if USUAL.get(key) in values:
        return USUAL[key]
    for value in ("none", "lower", "normal", "single", "north_south"):
        if value in values:
            return value
    return values[0]


def swap_blocks(assets: MinecraftAssets) -> SwapBlocks:
    prefix = "assets/minecraft/blockstates/"
    lang = load_lang(assets.jar_path)
    out = SwapBlocks()
    names = sorted(entry[len(prefix):-5] for entry in assets._zip.namelist() if entry.startswith(prefix) and entry.endswith(".json"))  # noqa: SLF001
    for name in names:
        base = f"minecraft:{name}"
        if base in EMPTY_BLOCKS:
            continue
        shape = shape_of(name)
        props = DRAWN_ALONE.get(name) or DRAWN_IN_CODE.get(shape) or model_props(assets, name)
        usual = {key: usual_value(name, key, values) for key, values in props.items()}
        family, number = shape, 1
        while family in out.families and out.families[family] != Family(props, usual):
            number += 1
            family = f"{shape}#{number}"
        out.families[family] = Family(props, usual)
        out.family_of[base] = family
        item = PLACED_BY.get(name, name)
        planted = name.startswith("potted_")
        if NOT_OFFERED.fullmatch(name) or not (planted or assets._read_json(f"items/{item}.json")):  # noqa: SLF001
            continue
        out.offered.append((to_item_id(base), base, display_name(base, lang)))
    out.offered.sort(key=lambda row: row[2])
    return out


def drawn_combinations(family: Family) -> list[dict[str, str]]:
    return [dict(zip(family.props, combo)) for combo in itertools.product(*family.props.values())]


def state_text(base: str, props: dict[str, str]) -> str:
    return f"{base}[{','.join(f'{key}={props[key]}' for key in sorted(props))}]" if props else base


# What a player changes in place, as web/src/viewer/blockSet.ts offers it.
SET_BY_HAND = ("open", "delay", "mode", "powered", "inverted", "note", "lit", "waterlogged")


def stays_working(blocks: SwapBlocks, source: str, to: str, beside_piston: bool) -> bool:
    """Whether a circuit surely behaves the same after this swap, so that its tests still describe it."""
    (old, had), (new, props) = parse_state(source), parse_state(to)
    if beside_piston or any(key in had and key in props and had[key] != props[key] for key in SET_BY_HAND):
        return False
    shape = blocks.shape(old)
    return shape in LOOKS_ONLY and shape == blocks.shape(new) and (shape == "solid" or blocks.same_family(old, new))
