#!/usr/bin/env python3
"""
Copy Girl Powers category .schem files into the schematic-stamp library layout.

Each stamp gets:
  library/<category>/<stamp-id>/schematic.schem
  library/<category>/<stamp-id>/stamp.json
  build/library/<category>/<stamp-id>/materials.json  (generated)
"""
from __future__ import annotations

import argparse
import json
import shutil
from pathlib import Path

from schem_io import CATALOGS, DEFAULT_JAR, ROLE_CATALOGS, generated, materials_for_schem, slug_to_name

DEFAULT_SOURCE = Path(__file__).resolve().parent.parent / "import" / "girl-powers" / "schematics"
DEFAULT_DEST = Path(__file__).resolve().parent.parent / "library"


def list_category_schems(source: Path, category: str) -> list[Path]:
    folder = source / category
    if not folder.is_dir():
        return []
    return sorted(p for p in folder.iterdir() if p.is_file() and p.suffix.lower() == ".schem")


def extract_one(
    schem_path: Path,
    category: str,
    dest_root: Path,
    jar: Path,
) -> None:
    stamp_id = schem_path.stem
    out_dir = dest_root / category / stamp_id
    out_dir.mkdir(parents=True, exist_ok=True)
    shutil.copy2(schem_path, out_dir / "schematic.schem")
    write_stamp_files(out_dir, stamp_id, category, jar)


def write_stamp_files(
    out_dir: Path,
    stamp_id: str,
    category: str,
    jar: Path,
    name: str | None = None,
) -> None:
    """Write stamp.json next to an existing schematic.schem, and its generated materials.json. What was
    changed in the viewer (the name, description or setup notes) stays when it is imported again."""
    path = out_dir / "stamp.json"
    before = json.loads(path.read_text(encoding="utf-8")) if path.is_file() else {}
    stamp = {
        "id": stamp_id,
        "category": category,
        "name": name or slug_to_name(stamp_id),
        "description": "",
        "tags": [category],
    }
    if before.get("renamed"):
        stamp.update(name=before["name"], renamed=True)
    if before.get("edited"):
        stamp.update({key: before[key] for key in ("edited", *before["edited"])})
    path.write_text(json.dumps(stamp, indent=2) + "\n", encoding="utf-8")
    materials = materials_for_schem(out_dir / "schematic.schem", jar, roles=category in ROLE_CATALOGS)
    generated(out_dir, "materials.json", create=True).write_text(
        json.dumps({"items": materials}, indent=2) + "\n",
        encoding="utf-8",
    )


def extract_category(
    source: Path,
    category: str,
    dest_root: Path,
    jar: Path,
) -> int:
    schems = list_category_schems(source, category)
    if not schems:
        print(f"skip {category}: no .schem files")
        return 0
    for path in schems:
        extract_one(path, category, dest_root, jar)
    print(f"{category}: {len(schems)} stamps")
    return len(schems)


def main() -> None:
    parser = argparse.ArgumentParser(description="Extract Girl Powers schematics into library/.")
    parser.add_argument("--source", type=Path, default=DEFAULT_SOURCE)
    parser.add_argument("--dest", type=Path, default=DEFAULT_DEST)
    parser.add_argument("--category", help="One catalog folder (e.g. boats)")
    parser.add_argument("--all", action="store_true", help="Every catalog folder")
    parser.add_argument("--jar", type=Path, default=DEFAULT_JAR)
    args = parser.parse_args()
    if not args.all and not args.category:
        args.all = True

    categories = list(CATALOGS) if args.all else [args.category]
    total = 0
    for category in categories:
        total += extract_category(args.source, category, args.dest, args.jar)
    print(f"Done: {total} stamps -> {args.dest}")


if __name__ == "__main__":
    main()
