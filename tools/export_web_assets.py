#!/usr/bin/env python3
"""
Bake Minecraft block models used by the library into a browser atlas + state JSON.

The 3D stamp viewer reads what each stamp needs of this, then meshes any schematic.schem on demand.

Writes:
  <out>/atlas.png, atlas_1.png, ...   every block texture, and smaller copies for blocks seen from afar
  <out>/states.json        what there is to build with
  <out>/blocks/NAME.json   every state of one block, read when a stamp has it
  <out>/items.png
  <out>/items.json
  <out>/recipes.json       how each item is made from what is gathered

Usage:
  py -3.13 tools/export_web_assets.py
  py -3.13 tools/export_web_assets.py --items-only
  py -3.13 tools/export_web_assets.py --category boats
"""
from __future__ import annotations

import argparse
import json
import shutil
from collections.abc import Iterable
from pathlib import Path

from PIL import Image

import stamp_config
from block_light import Light, light_of
from item_icons import (
    DEFAULT_INGAME_ICON_DIR,
    collect_item_ids_from_catalog,
    collect_item_ids_from_library,
    collect_item_ids_from_states,
    export_item_icons,
)
from mc_block_models import DEFAULT_JAR, MinecraftAssets, load_assets
from armor_stand import CARTS, FACINGS
from recipes import recipe_items, recipe_payload
from render_ingame_preview import atlas_mips, base_name, iter_library_schems, pack_atlas
from schem_io import CATALOGS, EMPTY_BLOCKS, load_schem, load_stands, parse_state
from solid_blocks import drawn_states, solid_blocks
from stamp_cache import StampCache
from swap_blocks import LOOKS_ONLY, SwapBlocks, drawn_combinations, state_text, swap_blocks, wall_form

REPO = Path(__file__).resolve().parent.parent
DEFAULT_LIBRARY = REPO / "library"
DEFAULT_OUT = REPO / "web" / "public" / "mc-assets"
WEB_CATALOG = REPO / "web" / "public" / "catalog.json"


SOLID = Light(dim=15, dark=1)
"""What the viewer takes an opaque block without light numbers of its own to be."""


def _round_list(values: list[float], digits: int = 5) -> list[float]:
    return [round(float(v), digits) for v in values]


def collect_states(library: Path, category: str | None) -> list[str]:
    # Carts any way round and on any slope, as an imported schematic may have them.
    found = {f"minecraft:{kind}[rotation={turn}{slope}]" for kind in CARTS.values() for turn in range(8) for slope in ("", *(f",uphill={way}" for way in FACINGS[::2]))}
    paths = [file for schem in iter_library_schems(library, category)
             for file in (schem, *sorted(schem.parent.glob("steps/*.schem")))]
    with StampCache("schem-states", version=4) as cache:
        for i, schem in enumerate(paths, start=1):
            found.update(cache.get(schem.resolve().as_posix(), [schem], lambda: sorted({*load_schem(schem)[4].values(), *(stand.state for stand in load_stands(schem))})))
            if i % 2000 == 0:
                print(f"scanned {i}/{len(paths)} schematics ({len(found)} states)")
        print(f"schematics: {cache.summary()}")
    return sorted(found)


def export_state(
    state: str,
    assets: MinecraftAssets,
    uv_map: dict[str, tuple[float, float, float, float]],
) -> dict:
    quads_out: list[dict] = []
    for quad in assets.bake_quads(state):
        u0, v0, u1, v1 = uv_map[quad["tex"]]
        ru, rv = u1 - u0, v1 - v0
        uvs = []
        for uu, vv in quad["uvs"]:
            uvs.append([round(u0 + (uu / 16.0) * ru, 6), round(v0 + (vv / 16.0) * rv, 6)])
        item = {
            "verts": [_round_list(list(vert)) for vert in quad["verts"]],
            "uvs": uvs,
            "shade": round(float(quad["shade"]), 4),
            "tint": _round_list(list(quad["tint"]), 4),
        }
        cull = quad.get("cull")
        if cull:
            item["cull"] = cull
        if quad.get("flat"):
            item["flat"] = 1
        if quad.get("glow"):
            item["glow"] = quad["glow"]
        quads_out.append(item)
    opaque = assets.is_opaque(state)
    out = {"opaque": opaque, "quads": quads_out}
    light = light_of(state)
    if light != (SOLID if opaque else Light()):
        out["light"] = list(light)
    return out


def sprite_size(uv_map: dict[str, tuple[float, float, float, float]], atlas: Image.Image) -> int:
    u0, _, u1, _ = next(iter(uv_map.values()))
    return round((u1 - u0) * atlas.width)


def swap_catalog(swaps: SwapBlocks) -> dict:
    """What the viewer needs to offer every block and work out the state it is placed in."""
    walls = {base: wall for _, base, _ in swaps.offered if (wall := wall_form(base)) and wall in swaps.family_of}
    return {
        "blocks": [[item, base, name, swaps.family_of[base]] for item, base, name in swaps.offered],
        "walls": {base: [wall, swaps.family_of[wall]] for base, wall in walls.items()},
        "families": {key: {"props": family.props, "usual": family.usual} for key, family in swaps.families.items()},
        "looks": sorted(LOOKS_ONLY),
    }


def share_quads(baked: dict[str, dict]) -> dict:
    """A block's states with each face stored once: a wall's 324 states are made of the same few."""
    index: dict[str, int] = {}
    quads: list[dict] = []
    states = {}
    for state, model in baked.items():
        used = []
        for quad in model["quads"]:
            key = json.dumps(quad, sort_keys=True)
            if key not in index:
                index[key] = len(quads)
                quads.append(quad)
            used.append(index[key])
        states[state] = {**model, "quads": used}
    return {"quads": quads, "states": states}


def block_file(base: str) -> str:
    """The file a block's states are in; the viewer's blockModels.ts works out the same name."""
    return f"{base.removeprefix('minecraft:').replace(':', '__')}.json"


def fitting_state(states: Iterable[str], state: str) -> str | None:
    """The state the viewer draws this one as: the first that agrees on every setting it names."""
    props = parse_state(state)[1]
    return next((key for key in states if all(props.get(k, v) == v for k, v in parse_state(key)[1].items())), None)


def write_block_models(folder: Path, every: dict[str, list[str]], used: list[str], assets: MinecraftAssets, uv_map: dict) -> None:
    """One file per block with all its states, so a page reads only the blocks its stamp has.

    `every` names only the settings that are drawn. A state `used` in the library that would look or shine otherwise
    is added as it is.
    """
    every = dict(every)
    found: dict[str, list[str]] = {}
    for state in used:
        found.setdefault(base_name(state), []).append(state)
        every.setdefault(base_name(state), [])
    folder.mkdir(parents=True, exist_ok=True)
    names = set()
    for base, states in every.items():
        name = block_file(base)
        names.add(name)
        baked = {state: export_state(state, assets, uv_map) for state in states}
        for state in found.get(base, []):
            model = export_state(state, assets, uv_map)
            if (fits := fitting_state(states, state)) is None or baked[fits] != model:
                baked[state] = model
        (folder / name).write_text(json.dumps(share_quads(baked), separators=(",", ":")), encoding="utf-8")
    for old in folder.glob("*.json"):
        if old.name not in names:
            old.unlink()
    print(f"Wrote {folder} ({len(names)} blocks)")


def export_web_assets(library: Path, out_dir: Path, jar: Path, category: str | None,
                      resource_pack: Path | None = None, *, pack_name: str | None = None) -> dict:
    print("Collecting blockstates from library schematics...")
    states = collect_states(library, category)
    print(f"{len(states)} unique blockstates")
    assets = MinecraftAssets(jar, resource_pack)
    try:
        solids = solid_blocks(assets)
        states = sorted({*states, *drawn_states(solids)})
        swaps = swap_blocks(assets)
        every = {base: [state_text(base, props) for props in drawn_combinations(swaps.families[family])] for base, family in swaps.family_of.items()}
        tex_ids: list[str] = []
        for state in [*states, *(state for drawn in every.values() for state in drawn)]:
            if base_name(state) in EMPTY_BLOCKS:
                continue
            for quad in assets.bake_quads(state):
                tex_ids.append(quad["tex"])
        atlas, uv_map = pack_atlas(tex_ids, assets, mips=True)
        mips = {f"atlas_{i}.png": image for i, image in enumerate(atlas_mips(atlas, sprite_size(uv_map, atlas)), start=1)}
        drawn = [state for state in states if base_name(state) not in EMPTY_BLOCKS]
        payload = {
            "empty": sorted(EMPTY_BLOCKS),
            "atlas": "atlas.png",
            "mips": list(mips),
            "solids": solids,
            **swap_catalog(swaps),
        }
        if pack_name:
            payload["packName"] = pack_name
        out_dir.mkdir(parents=True, exist_ok=True)
        atlas.save(out_dir / "atlas.png", "PNG")
        for old in out_dir.glob("atlas_*.png"):
            if old.name not in mips:
                old.unlink()
        for name, image in mips.items():
            image.save(out_dir / name, "PNG")
        write_block_models(out_dir / "blocks", every, drawn, assets, uv_map)
        (out_dir / "states.json").write_text(
            json.dumps(payload, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )
        print(f"Wrote {out_dir / 'atlas.png'} ({atlas.size[0]}x{atlas.size[1]})")
        print(f"Wrote {out_dir / 'states.json'} ({len(drawn)} states in the library)")
        item_ids = sorted({*collect_icon_ids(library, states), *(item for item, _, _ in swaps.offered), *write_recipes(jar, out_dir)})
        export_item_icons(assets, item_ids, out_dir, ingame_dir=DEFAULT_INGAME_ICON_DIR)
        return payload
    finally:
        assets.close()


def write_recipes(jar: Path, out_dir: Path) -> set[str]:
    """Write how items are made; returns the items that can be gathered for them, which need pictures too."""
    payload = recipe_payload(jar)
    (out_dir / "recipes.json").write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {out_dir / 'recipes.json'} ({len(payload['made'])} recipes)")
    return recipe_items(payload)


def collect_icon_ids(library: Path, states: list[str]) -> list[str]:
    """Everything the viewer shows a picture of: shopping-list items, and every block in a build (water is never bought)."""
    return sorted({*collect_item_ids_from_library(library), *collect_item_ids_from_states(states, set(EMPTY_BLOCKS))})


def main() -> None:
    parser = argparse.ArgumentParser(description="Export baked block assets for the HTML 3D viewer.")
    parser.add_argument("--library", type=Path, default=DEFAULT_LIBRARY)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    parser.add_argument("--jar", type=Path, default=DEFAULT_JAR)
    parser.add_argument("--category", help="Only scan this catalog folder")
    parser.add_argument("--items-only", action="store_true", help="Only rebuild inventory item icons")
    parser.add_argument(
        "--ingame-icons",
        type=Path,
        default=DEFAULT_INGAME_ICON_DIR,
        help="Folder written by the in-game /stampicons command",
    )
    args = parser.parse_args()
    if args.category and args.category not in CATALOGS:
        raise SystemExit(f"Unknown category {args.category}")
    if args.items_only:
        states_path = args.out / "states.json"
        written = json.loads(states_path.read_text(encoding="utf-8")) if states_path.is_file() else {}
        item_ids = sorted({*collect_icon_ids(args.library, collect_states(args.library, args.category)), *(row[0] for row in written.get("blocks", []))})
        if not item_ids:
            raise SystemExit("No materials.json files found in the library, and no exported states.json")
        item_ids = sorted({*item_ids, *write_recipes(args.jar, args.out)})
        assets = load_assets(args.jar)
        try:
            export_item_icons(assets, item_ids, args.out, ingame_dir=args.ingame_icons)
        finally:
            assets.close()
        return
    pack = stamp_config.resource_pack()
    pack = pack if pack and pack.is_file() else None
    if pack:
        print(f"Resource pack: {pack.name}")
    export_web_assets(args.library, args.out, args.jar, args.category, pack, pack_name=pack.stem if pack else None)
    shutil.rmtree(args.out / "pack", ignore_errors=True)


if __name__ == "__main__":
    main()
