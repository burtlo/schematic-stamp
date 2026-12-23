"""Which full solid blocks the viewer offers in place of a build's own (smooth stone, say).

Everything offered conducts redstone, stays where it is put and does nothing by itself, so a circuit
works the same with any of it. Left out on purpose: blocks that fall (sand, concrete powder), hold or
make power (redstone block, target, observer), do not conduct (glowstone, sea lantern, copper grates
and bulbs), change by themselves (live coral, grass, magma) or open a screen (crafting table, furnace).
"""
from __future__ import annotations

import re

from mc_block_models import MinecraftAssets
from schem_io import display_name, is_plain_solid, load_lang, parse_state

COPPER = [f"{age}{shape}" for age in ("", "exposed_", "weathered_", "oxidized_") for shape in ("copper", "cut_copper", "chiseled_copper")]
COPPER[COPPER.index("copper")] = "copper_block"
DYES = ("white", "light_gray", "gray", "black", "brown", "red", "orange", "yellow", "lime", "green", "cyan",
        "light_blue", "blue", "purple", "magenta", "pink")
METALS_AND_GEMS = ("amethyst_block", "coal_block", "diamond_block", "emerald_block", "gold_block", "iron_block",
                   "lapis_block", "netherite_block", "raw_copper_block", "raw_gold_block", "raw_iron_block")

EXTRA_SOLIDS = frozenset(
    f"minecraft:{name}"
    for name in (
        *METALS_AND_GEMS, *COPPER, *(f"waxed_{name}" for name in COPPER),
        *(f"{dye}_glazed_terracotta" for dye in DYES),
        *(f"dead_{coral}_coral_block" for coral in ("brain", "bubble", "fire", "horn", "tube")),
        *(f"{ore}_ore" for ore in ("coal", "copper", "diamond", "emerald", "gold", "iron", "lapis", "nether_gold", "nether_quartz")),
        *(f"deepslate_{ore}_ore" for ore in ("coal", "copper", "diamond", "emerald", "gold", "iron", "lapis")),
        *(f"{strip}{wood}_{part}" for strip in ("", "stripped_") for wood in ("crimson", "warped") for part in ("stem", "hyphae")),
        "ancient_debris", "bamboo_block", "stripped_bamboo_block", "bamboo_mosaic", "bone_block", "bookshelf",
        "cinnabar", "chiseled_cinnabar", "polished_cinnabar", "clay", "crying_obsidian", "dried_kelp_block",
        "dripstone_block", "hay_block", "melon", "moss_block", "nether_wart_block", "obsidian", "ochre_froglight",
        "pale_moss_block", "pearlescent_froglight", "podzol", "pumpkin", "purpur_pillar", "quartz_pillar",
        "resin_block", "sculk", "shroomlight", "snow_block", "soul_soil", "verdant_froglight", "warped_wart_block",
    )
)
STATE = re.compile(r"minecraft:[a-z0-9_]+(\[(axis=[xyz]|facing=north|snowy=false)\])?")


def is_swap_target(state: str) -> bool:
    """Whether a block state may stand in for a build's solid blocks."""
    base = parse_state(state)[0]
    return bool(STATE.fullmatch(state)) and (is_plain_solid(base) or base in EXTRA_SOLIDS)


def default_state(assets: MinecraftAssets, base: str) -> str | None:
    """The state a block is placed in on flat ground, for the few kinds of property these blocks have."""
    spec = assets._read_json(f"blockstates/{base.removeprefix('minecraft:')}.json")  # noqa: SLF001
    variants = set((spec or {}).get("variants") or ())
    if variants == {""}:
        return base
    for prop in ("axis=y", "facing=north", "snowy=false"):
        if prop in variants and all(key.startswith(prop.split("=")[0]) for key in variants):
            return f"{base}[{prop}]"
    return None


def solid_blocks(assets: MinecraftAssets) -> list[tuple[str, str, int]]:
    """(state, name, 1 when it is one of the ordinary blocks a build's solid parts are made of), by name."""
    prefix = "assets/minecraft/blockstates/"
    lang = load_lang(assets.jar_path)
    rows = []
    for entry in assets._zip.namelist():  # noqa: SLF001
        if not (entry.startswith(prefix) and entry.endswith(".json")):
            continue
        base = f"minecraft:{entry[len(prefix):-5]}"
        plain = is_plain_solid(base)
        if not plain and base not in EXTRA_SOLIDS:
            continue
        state = default_state(assets, base)
        if state and assets.is_opaque(state):
            rows.append((state, display_name(base, lang), int(plain)))
    return sorted(rows, key=lambda row: row[1])


def drawn_states(solids: list[tuple[str, str, int]]) -> list[str]:
    """Every state the viewer may need to draw: pillars also lying on their sides."""
    return [state.replace("axis=y", f"axis={axis}") for state, _, _ in solids for axis in ("yxz" if "axis=" in state else "y")]
