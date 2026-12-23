#!/usr/bin/env python3
"""
Bake Minecraft block models used by the library into a browser atlas + state JSON.

The 3D stamp viewer loads this once, then meshes any schematic.schem on demand.

Writes:
  <out>/atlas.png
  <out>/states.json
  <out>/items.png
  <out>/items.json

Usage:
  py -3.13 tools/export_web_assets.py
  py -3.13 tools/export_web_assets.py --items-only
  py -3.13 tools/export_web_assets.py --category boats
"""
from __future__ import annotations

import argparse
import json
import shutil
from pathlib import Path

import stamp_config
from item_icons import (
    DEFAULT_INGAME_ICON_DIR,
    collect_item_ids_from_catalog,
    collect_item_ids_from_library,
    collect_item_ids_from_states,
    export_item_icons,
)
from mc_block_models import DEFAULT_JAR, MinecraftAssets, load_assets
from render_ingame_preview import base_name, iter_library_schems, pack_atlas
from schem_io import CATALOGS, EMPTY_BLOCKS, load_schem
from solid_blocks import drawn_states, solid_blocks
from stamp_cache import StampCache

REPO = Path(__file__).resolve().parent.parent
DEFAULT_LIBRARY = REPO / "library"
DEFAULT_OUT = REPO / "web" / "public" / "mc-assets"
WEB_CATALOG = REPO / "web" / "public" / "catalog.json"


def _round_list(values: list[float], digits: int = 5) -> list[float]:
    return [round(float(v), digits) for v in values]


def collect_states(library: Path, category: str | None) -> list[str]:
    found: set[str] = set()
    paths = iter_library_schems(library, category)
    with StampCache("schem-states") as cache:
        for i, schem in enumerate(paths, start=1):
            found.update(cache.get(schem.resolve().as_posix(), [schem], lambda: sorted(load_schem(schem)[4].values())))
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
        quads_out.append(item)
    return {"opaque": assets.is_opaque(state), "quads": quads_out}


def export_web_assets(library: Path, out_dir: Path, jar: Path, category: str | None,
                      resource_pack: Path | None = None, *, pack_name: str | None = None) -> dict:
    print("Collecting blockstates from library schematics...")
    states = collect_states(library, category)
    print(f"{len(states)} unique blockstates")
    assets = MinecraftAssets(jar, resource_pack)
    try:
        solids = solid_blocks(assets)
        states = sorted({*states, *drawn_states(solids)})
        tex_ids: list[str] = []
        for state in states:
            if base_name(state) in EMPTY_BLOCKS:
                continue
            for quad in assets.bake_quads(state):
                tex_ids.append(quad["tex"])
        atlas, uv_map = pack_atlas(tex_ids, assets)
        baked: dict[str, dict] = {}
        for state in states:
            if base_name(state) in EMPTY_BLOCKS:
                continue
            baked[state] = export_state(state, assets, uv_map)
        payload = {
            "empty": sorted(EMPTY_BLOCKS),
            "atlas": "atlas.png",
            "solids": solids,
            "states": baked,
        }
        if pack_name:
            payload["packName"] = pack_name
        out_dir.mkdir(parents=True, exist_ok=True)
        atlas.save(out_dir / "atlas.png", "PNG")
        (out_dir / "states.json").write_text(
            json.dumps(payload, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )
        print(f"Wrote {out_dir / 'atlas.png'} ({atlas.size[0]}x{atlas.size[1]})")
        print(f"Wrote {out_dir / 'states.json'} ({len(baked)} states)")
        item_ids = collect_icon_ids(library, states)
        export_item_icons(assets, item_ids, out_dir, ingame_dir=DEFAULT_INGAME_ICON_DIR)
        return payload
    finally:
        assets.close()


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
        states = json.loads(states_path.read_text(encoding="utf-8"))["states"] if states_path.is_file() else {}
        item_ids = collect_icon_ids(args.library, list(states))
        if not item_ids:
            raise SystemExit("No materials.json files found in the library, and no exported states.json")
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
