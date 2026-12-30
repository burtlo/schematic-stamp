"""
How each item is made, down to what has to be gathered: the List tab's raw resources.

The game's own recipes say how, but most things can be made in several ways, and many in circles (nine ingots are a block
is nine ingots). So each item gets one recipe here, the one that takes the least gathering, and what someone would
rather collect than make (GATHERED) is never made.
"""
from __future__ import annotations

import json
import zipfile
from pathlib import Path

GATHERED = {
    "andesite", "diorite", "granite", "sandstone", "red_sandstone", "packed_ice", "nether_wart_block", "melon", "white_wool", "leather",
    "magma_block", "mud", "raw_iron", "raw_gold", "raw_copper", "iron_ingot", "gold_ingot", "copper_ingot", "coal", "diamond", "emerald", "lapis_lazuli", "redstone", "quartz",
    "string", "slime_ball", "wheat", "ink_sac", "honeycomb", "cobblestone", "cobbled_deepslate", "moss_block", "dripstone_block",
    "clay_ball", "glowstone_dust", "amethyst_shard", "resin_clump", "vine", "bone", "flint", "sulfur", "cinnabar",
    "honey_bottle",
}
"""Found in the world, though the game also has a recipe for most of them. Metals are counted in ingots, which is what their ores, raw blocks and raw metal all come to."""

COSTLY = {"wither_rose": 1000, "torchflower": 100, "pitcher_plant": 100, "open_eyeblossom": 20, "closed_eyeblossom": 20, "charcoal": 5}
"""Things that would make a cheap recipe, but not one to send anybody after."""

WOODS = ("oak", "spruce", "birch", "jungle", "acacia", "dark_oak", "mangrove", "cherry", "pale_oak", "poplar", "bamboo", "crimson", "warped")
ANY_WOOD = {"planks": "#planks", "wooden_slabs": "#slab", "logs": "#log", "logs_that_burn": "#log"}
"""Where any wood will do, the viewer picks the one the build already uses."""

PLACED = {
    "chain": "iron_chain", "water_cauldron": "cauldron", "lava_cauldron": "cauldron", "redstone_wire": "redstone", "tripwire": "string",
    "carrots": "carrot", "potatoes": "potato", "beetroots": "beetroot_seeds", "cocoa": "cocoa_beans", "sweet_berry_bush": "sweet_berries",
    "cave_vines": "glow_berries", "cave_vines_plant": "glow_berries", "weeping_vines_plant": "weeping_vines", "twisting_vines_plant": "twisting_vines",
    "bamboo_sapling": "bamboo", "big_dripleaf_stem": "big_dripleaf", "torchflower_crop": "torchflower_seeds", "pitcher_crop": "pitcher_pod",
    "melon_stem": "melon_seeds", "attached_melon_stem": "melon_seeds", "pumpkin_stem": "pumpkin_seeds", "attached_pumpkin_stem": "pumpkin_seeds",
    "potted_azalea_bush": "azalea", "potted_flowering_azalea_bush": "flowering_azalea",
}
"""Blocks that shopping lists name as they stand, and the item that places them."""

AGES = ("exposed_", "weathered_", "oxidized_")
MAKING = 0.001
"""Added for each step, so that of two recipes that take the same, the shorter wins."""

Recipe = tuple[int, str, dict[str, int]]
"""How many it makes, how (craft, cut, smelt or treat), and what goes in."""


def short(item: str) -> str:
    return item.removeprefix("minecraft:")


class GameRecipes:
    """Every way to make each item, read from the game's jar."""

    def __init__(self, jar: zipfile.ZipFile) -> None:
        names = set(jar.namelist())
        read = lambda name: json.loads(jar.read(name))
        self._tags = {name.removeprefix("data/minecraft/tags/item/").removesuffix(".json"): read(name)["values"]
                      for name in names if name.startswith("data/minecraft/tags/item/") and name.endswith(".json")}
        self.items = {name.removeprefix("assets/minecraft/items/").removesuffix(".json") for name in names if name.startswith("assets/minecraft/items/") and name.endswith(".json")}
        self.ways: dict[str, list[tuple[int, str, list[list[str]]]]] = {}
        for name in sorted(names):
            if name.startswith("data/minecraft/recipe/") and name.endswith(".json"):
                self._add(read(name))
        for item in sorted(self.items):
            self._add_by_hand(item)
        blocks = {name.removeprefix("assets/minecraft/blockstates/").removesuffix(".json") for name in names if name.startswith("assets/minecraft/blockstates/") and name.endswith(".json")}
        for block in sorted({*blocks, *PLACED} - self.items):
            item = PLACED.get(block, block.removeprefix("potted_"))
            if item in self.items:
                self._way(block, 1, "treat", ["flower_pot", item] if block.startswith("potted_") else [item])

    def choices(self, ingredient: str | list[str]) -> list[str]:
        """The items that will do for one slot of a recipe; a wood of any kind is left for the viewer to pick."""
        if isinstance(ingredient, list):
            return [item for one in ingredient for item in self.choices(one)]
        if not ingredient.startswith("#"):
            return [short(ingredient)]
        tag = short(ingredient[1:])
        if tag in ANY_WOOD:
            return [ANY_WOOD[tag]]
        found = []
        for value in self._tags[tag]:
            found += self.choices(value["id"] if isinstance(value, dict) else value)
        return found

    def _way(self, item: str, makes: int, how: str, slots: list) -> None:
        self.ways.setdefault(item, []).append((makes, how, [self.choices(slot) for slot in slots]))

    def _add(self, recipe: dict) -> None:
        kind = short(recipe["type"])
        result = recipe.get("result") or {}
        if "id" not in result or result.get("components"):
            return
        item, makes = short(result["id"]), result.get("count", 1)
        if kind == "crafting_shaped":
            slots = [recipe["key"][char] for row in recipe["pattern"] for char in row if char != " "]
            self._way(item, makes, "craft", slots)
        elif kind == "crafting_shapeless":
            self._way(item, makes, "craft", recipe["ingredients"])
        elif kind == "crafting_transmute":
            self._way(item, makes, "craft", [recipe["input"], recipe["material"]])
        elif kind == "stonecutting":
            self._way(item, makes, "cut", [recipe["ingredient"]])
        elif kind == "smelting" and not item.endswith("_nugget"):
            self._way(item, makes, "smelt", [recipe["ingredient"]])

    def _add_by_hand(self, item: str) -> None:
        """What a player does to a block in the world, which has no recipe."""
        plain = item
        if item.startswith("stripped_"):
            plain = item.removeprefix("stripped_")
        elif item.startswith(AGES):
            plain = item.split("_", 1)[1]
            plain = "copper_block" if plain == "copper" else plain
        elif item.endswith("_concrete"):
            plain = f"{item}_powder"
        elif item in ("dirt_path", "farmland"):
            plain = "dirt"
        elif item == "carved_pumpkin":
            plain = "pumpkin"
        elif item == "decorated_pot":
            self._way(item, 1, "craft", ["brick"] * 4)
        elif item in ("chipped_anvil", "damaged_anvil"):
            plain = "anvil"
        if plain != item and plain in self.items:
            self._way(item, 1, "treat", [plain])


def choose_recipes(game: GameRecipes) -> dict[str, Recipe]:
    """The recipe that takes the least gathering for every item that is made. Following them always ends."""
    every = {*game.items, *game.ways, *ANY_WOOD.values()}
    made = {item for item in game.ways if item not in GATHERED}
    cost = {item: float(COSTLY.get(item, 5 if item.endswith("_ore") else 1)) for item in every if item not in made}
    cost.update({"#planks": 0.25 + MAKING, "#slab": 0.125 + 2 * MAKING, "#log": 1.0})
    chosen: dict[str, Recipe] = {}
    changed = True
    while changed:
        changed = False
        for item in sorted(made):
            for makes, how, slots in game.ways[item]:
                goes_in: dict[str, int] = {}
                total = MAKING
                for slot in slots:
                    best = min((other for other in slot if other in cost and other != item), key=cost.__getitem__, default=None)
                    if best is None:
                        break
                    goes_in[best] = goes_in.get(best, 0) + 1
                    total += cost[best]
                else:
                    if total / makes < cost.get(item, float("inf")) - 1e-9:
                        cost[item] = total / makes
                        chosen[item] = (makes, how, goes_in)
                        changed = True
    return chosen


def wood_parts(game: GameRecipes) -> dict[str, dict[str, str]]:
    """What each wood is called as planks, slabs and logs."""
    woods = {}
    for wood in WOODS:
        log = next((name for name in (f"{wood}_log", f"{wood}_stem", f"{wood}_block") if name in game.items), None)
        if log and f"{wood}_planks" in game.items:
            woods[wood] = {"#planks": f"{wood}_planks", "#slab": f"{wood}_slab", "#log": log}
    return woods


def recipe_payload(jar_path: Path) -> dict:
    with zipfile.ZipFile(jar_path) as jar:
        game = GameRecipes(jar)
    return {"woods": wood_parts(game), "made": {item: list(recipe) for item, recipe in sorted(choose_recipes(game).items())}}


def recipe_items(payload: dict) -> set[str]:
    """Every item someone could be told to gather, for their pictures."""
    used = {item for _, _, goes_in in payload["made"].values() for item in goes_in if not item.startswith("#")}
    return {f"minecraft:{item}" for item in used | {log for wood in payload["woods"].values() for log in wood.values()}}
