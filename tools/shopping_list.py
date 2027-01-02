#!/usr/bin/env python3
"""
Build the HTML stamp book and printable category lists from library stamps.

Each stamp uses build/library/<category>/<id>/preview_0.png … preview_3.png and
the stamp's materials.json (falling back to counting schematic.schem).

Writes:
  <repo>/guides/index.html     stamp book (tabs, grid pager, preview pager)
  <repo>/guides/catalog.js     stamp data for the book
  <repo>/guides/lists.html     printable category index
  <repo>/guides/<category>.html
  <repo>/web/public/catalog.json  stamp data for the 3D viewer
  build/library/<category>/<id>/materials.json  only where a stamp has none

Usage:
  py -3.13 tools/shopping_list.py
  py -3.13 tools/shopping_list.py --category boats
"""
from __future__ import annotations

import argparse
import html
import json
import os
import shutil
from pathlib import Path

from make_thumbs import cover_of
from photos import photos_of
from shapes import NAME_PARTS, one_build, shape_with, shapes
from stamp_cache import StampCache
from stamp_origin import OURS, stamp_sources

from schem_io import (
    EMPTY_BLOCKS,
    ROLE_CATALOGS,
    generated,
    library_categories,
    DEFAULT_JAR,
    display_name,
    is_build_block,
    iter_library_stamps,
    load_schem,
    parse_state,
    materials_for_schem,
    slug_to_name,
)

REPO = Path(__file__).resolve().parent.parent
DEFAULT_LIBRARY = REPO / "library"
DEFAULT_GUIDES = REPO / "guides"
WEB_CATALOG = REPO / "web" / "public" / "catalog.json"
BOOK_TEMPLATE = Path(__file__).resolve().parent / "stamp_book.html"
PREVIEW_COUNT = 4


def preview_href(guides_dir: Path, stamp_dir: Path, index: int = 0) -> str:
    preview = generated(stamp_dir, f"preview_{index}.png")
    return Path(os.path.relpath(preview, start=guides_dir)).as_posix()


def stamp_name(stamp_dir: Path) -> str:
    stamp_json = stamp_dir / "stamp.json"
    if stamp_json.is_file():
        data = json.loads(stamp_json.read_text(encoding="utf-8"))
        name = data.get("name")
        if isinstance(name, str) and name.strip():
            return name.strip()
    return slug_to_name(stamp_dir.name)


def stamp_name_parts(stamp_dir: Path) -> dict[str, str]:
    """What a name like "Empty Corner Porch Farmhouse, Coral Kingdom" is made of, from stamp.json: the build, the
    palette, which version of the build it is (Furnished, Empty or Mirrored) and the blocks the palette is named for."""
    try:
        data = json.loads((stamp_dir / "stamp.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return {key: str(data[key]) for key in NAME_PARTS if data.get(key)}


def stamp_tags(stamp_dir: Path, key: str = "tags") -> list[str]:
    """What a stamp is and where it belongs; or with "words", what else finds it, such as "couch" for a sofa."""
    stamp_json = stamp_dir / "stamp.json"
    if not stamp_json.is_file():
        return []
    data = json.loads(stamp_json.read_text(encoding="utf-8"))
    tags = data.get(key)
    if isinstance(tags, list):
        return [str(tag) for tag in tags if str(tag).strip()]
    return []


def shown_tags(tags: list[str], folder: str, edited: bool) -> list[str]:
    """A stamp's tags without the name of its folder, unless that says what it is or someone chose the tags in the viewer."""
    return [tag for tag in tags if edited or tag != folder or tag in FOLDERS_AS_TAGS]


def first_sentence(text: str, limit: int = 110) -> str:
    """The first sentence of a description, cut at a word near the limit."""
    text = " ".join(text.split())
    for end in (". ", "! ", "? "):
        cut = text.find(end)
        if 0 < cut < len(text):
            text = text[: cut + 1]
            break
    if len(text) > limit:
        text = text[:limit].rsplit(" ", 1)[0].rstrip(",;:–-") + "…"
    return text


def stamp_summary(stamp_dir: Path) -> str:
    """One line for the list view: a circuit's inputs and outputs, then its description's first sentence."""
    stamp_json = stamp_dir / "stamp.json"
    if not stamp_json.is_file():
        return ""
    data = json.loads(stamp_json.read_text(encoding="utf-8"))
    parts: list[str] = []
    circuit_json = stamp_dir / "schematic.circuit.json"
    circuit = json.loads(circuit_json.read_text(encoding="utf-8")) if circuit_json.is_file() else data.get("circuit")
    ports = circuit.get("ports") if isinstance(circuit, dict) else None
    if ports:
        ins = [p.get("name", "") for p in ports if p.get("kind") == "input"]
        outs = [p.get("name", "") for p in ports if p.get("kind") == "output"]
        if ins or outs:
            parts.append(f"{', '.join(ins) or '—'} → {', '.join(outs) or '—'}")
    description = data.get("description")
    if isinstance(description, str) and description.strip():
        parts.append(first_sentence(description))
    return " · ".join(parts)


def stamp_facts(stamp_dir: Path) -> list[list[str]]:
    """Short [label, text] rows from stamp.json "facts" (a clock's speed, lag and noise), for the viewer."""
    try:
        data = json.loads((stamp_dir / "stamp.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    rows = data.get("facts") or []
    return [[str(row[0]), str(row[1])] for row in rows if isinstance(row, list) and len(row) == 2]


def step_count(stamp_dir: Path) -> int:
    """How many steps the build is made in, from stamp.json "steps"; 0 for one that can be built in any order."""
    try:
        data = json.loads((stamp_dir / "stamp.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return 0
    return len(data.get("steps") or [])


def made_from(stamp_dir: Path) -> str:
    """The stamp this one was saved from in the viewer (other solid blocks, or only some layers), else ""."""
    try:
        data = json.loads((stamp_dir / "stamp.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return ""
    return str(data.get("madeFrom") or "")


def drawn_here(stamp_dir: Path) -> bool:
    """Whether its stamp.json says it was made in this repository."""
    try:
        return json.loads((stamp_dir / "stamp.json").read_text(encoding="utf-8")).get("sourceId") == OURS
    except (OSError, ValueError):
        return False


def stamp_materials(stamp_dir: Path, jar: Path) -> list[dict[str, object]]:
    materials_path = generated(stamp_dir, "materials.json")
    if materials_path.is_file():
        data = json.loads(materials_path.read_text(encoding="utf-8"))
        if isinstance(data, dict):
            items = data.get("items", [])
        else:
            items = data
        rows: list[dict[str, object]] = []
        if isinstance(items, list):
            for row in items:
                if not isinstance(row, dict):
                    continue
                item_id = str(row.get("id", ""))
                name = str(row.get("name") or display_name(item_id, {}))
                count = int(row.get("count", 0))
                if not count:
                    continue
                same = next((r for r in rows if r["id"] == item_id), None)
                if same:
                    same["count"] = int(same["count"]) + count
                else:
                    rows.append({"id": item_id, "name": name, "count": count})
        if rows:
            return rows
    schem = stamp_dir / "schematic.schem"
    return [
        {"id": row.get("id", ""), "name": row["name"], "count": row["count"]}
        for row in materials_for_schem(schem, jar)
    ]


def write_missing_materials(stamp_dir: Path, category: str, jar: Path) -> bool:
    """Write materials.json for a stamp that came without one (pulled, copied in or from the examples), or whose
    schematic has changed since.

    The viewer's shopping list reads the file. Any other is kept: importers and generators write their own."""
    path = generated(stamp_dir, "materials.json")
    if path.is_file() and path.stat().st_mtime >= (stamp_dir / "schematic.schem").stat().st_mtime:
        return False
    rows = materials_for_schem(stamp_dir / "schematic.schem", jar, roles=category in ROLE_CATALOGS)
    generated(stamp_dir, "materials.json", create=True).write_text(
        json.dumps({"items": rows}, indent=2) + "\n", encoding="utf-8")
    return True


def stamp_rows(stamp_dir: Path, jar: Path) -> list[tuple[str, int]]:
    return [(str(row["name"]), int(row["count"])) for row in stamp_materials(stamp_dir, jar)]


def stamp_size(stamp_dir: Path) -> tuple[int, int, int]:
    width, height, length, _arr, _idx = load_schem(stamp_dir / "schematic.schem")
    return width, height, length


def build_footprint(width: int, height: int, length: int, arr, idx_to_name: dict[int, str], every_block: bool = False) -> tuple[int, int, int]:
    """Width, height and length of the box around the blocks you would place, ignoring air and display-only padding.
    Imported captures share one box size per category, so this is what tells a small build from a big one.
    With every_block nothing but air is padding, not even gray concrete."""
    def build_ids(y: int) -> set[int]:
        return {i for i, name in idx_to_name.items() if (parse_state(name)[0] not in EMPTY_BLOCKS if every_block else is_build_block(parse_state(name)[0], y))}

    ids_at_floor, ids_above = build_ids(0), build_ids(1)
    xs: list[int] = []
    ys: list[int] = []
    zs: list[int] = []
    layer = width * length
    for y in range(height):
        ids = ids_at_floor if y == 0 else ids_above
        base = y * layer
        if ids.isdisjoint(arr[base:base + layer]):
            continue
        ys.append(y)
        for z in range(length):
            row = arr[base + z * width:base + (z + 1) * width]
            if ids.isdisjoint(row):
                continue
            zs.append(z)
            hits = [x for x, block in enumerate(row) if block in ids]
            xs.extend((hits[0], hits[-1]))
    if not ys:
        return 0, 0, 0
    return max(xs) - min(xs) + 1, max(ys) - min(ys) + 1, max(zs) - min(zs) + 1


def added_time(stamp_dir: Path) -> int:
    """When the stamp's folder was created (seconds since 1970), for sorting newest first."""
    st = os.stat(stamp_dir)
    return int(getattr(st, "st_birthtime", 0) or st.st_ctime)


def write_category_html(
    out_path: Path,
    category: str,
    cards: list[dict],
) -> None:
    title = category.replace("_", " ").title()
    parts = [
        "<!DOCTYPE html>",
        "<html lang='en'><head><meta charset='utf-8'>",
        f"<title>{html.escape(title)} — building guides</title>",
        "<style>",
        "body{margin:0;background:#1b1d22;color:#ece6d8;font:15px/1.4 Segoe UI,Tahoma,sans-serif}",
        "header{padding:20px 24px 8px} h1{margin:0 0 6px;font-size:28px;color:#f0d78c}",
        "a{color:#9ecbff} .meta{color:#aaa}",
        ".grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(340px,1fr));gap:16px;padding:16px 24px 40px}",
        ".card{background:#262a32;border:1px solid #3a404c;border-radius:10px;overflow:hidden}",
        ".card img{width:100%;display:block;background:#111;image-rendering:pixelated}",
        ".card h2{font-size:14px;margin:10px 12px 6px;color:#fff;word-break:break-word}",
        ".card ol{margin:0 12px 14px;padding-left:22px;color:#d9d2c5}",
        ".card li{margin:1px 0} .count{color:#f0d78c;font-variant-numeric:tabular-nums}",
        "</style></head><body>",
        "<header>",
        f"<h1>{html.escape(title)}</h1>",
        f"<p class='meta'><a href='index.html'>Stamp book</a> · "
        f"<a href='lists.html'>All categories</a> · {len(cards)} builds · "
        "lists are survival items, most blocks first</p>",
        "</header><div class='grid'>",
    ]
    for card in cards:
        parts.append("<article class='card'>")
        parts.append(
            f"<img loading='lazy' src='{html.escape(card['img'])}' alt='{html.escape(card['stem'])}'>"
        )
        parts.append(f"<h2>{html.escape(card['title'])}</h2>")
        parts.append(
            f"<p class='meta' style='margin:0 12px 8px'>Size {card['size']} · {card['total']} items</p>"
        )
        parts.append("<ol>")
        for name, count in card["rows"]:
            parts.append(
                f"<li><span class='count'>{count}</span> {html.escape(name)}</li>"
            )
        parts.append("</ol></article>")
    parts.append("</div></body></html>")
    out_path.write_text("\n".join(parts), encoding="utf-8")


def write_lists_html(out_path: Path, summary: list[tuple[str, int]]) -> None:
    parts = [
        "<!DOCTYPE html>",
        "<html lang='en'><head><meta charset='utf-8'>",
        "<title>Schematic building guides</title>",
        "<style>",
        "body{margin:40px auto;max-width:720px;background:#1b1d22;color:#ece6d8;",
        "font:16px/1.5 Segoe UI,Tahoma,sans-serif}",
        "h1{color:#f0d78c} a{color:#9ecbff} li{margin:8px 0}",
        "</style></head><body>",
        "<h1>Schematic building guides</h1>",
        "<p><a href='index.html'>Open the stamp book</a> for paged previews. "
        "These pages are printable picture + shopping lists from <code>library/</code>.</p>",
        "<ul>",
    ]
    for category, count in summary:
        label = category.replace("_", " ").title()
        parts.append(
            f"<li><a href='{html.escape(category)}.html'>{html.escape(label)}</a> ({count})</li>"
        )
    parts.append("</ul></body></html>")
    out_path.write_text("\n".join(parts), encoding="utf-8")


# Folder names that say what a stamp is, as stamps in other folders have them for a tag too.
FOLDERS_AS_TAGS = {"redstone"}


def slim_record(record: dict, details: bool = False) -> dict:
    """Index entry: everything else is derived from category + id or loaded on demand.
    With details (the web viewer's list view): block count, main materials and a one-line summary."""
    slim = {
        "id": record["id"],
        "category": record["category"],
        "name": record["name"],
        "size": record["size"],
    }
    tags = shown_tags(record.get("tags") or [], record["category"], bool(record.get("tagsEdited")))
    if tags:
        slim["tags"] = tags
    if details and record.get("words"):
        slim["words"] = record["words"]
    materials = record.get("materials") or []
    if details and materials:
        slim["blocks"] = sum(int(m["count"]) for m in materials)
        slim["kinds"] = len(materials)
        top = sorted(materials, key=lambda m: -int(m["count"]))[:3]
        slim["main"] = [str(m["name"]) for m in top]
    if details and record.get("fit"):
        slim["fit"] = record["fit"]
    if details and record.get("added"):
        slim["added"] = record["added"]
    if details and record.get("summary"):
        slim["summary"] = record["summary"]
    if details and record.get("madeFrom"):
        slim["madeFrom"] = record["madeFrom"]
    if details:
        slim.update(record.get("parts") or {})
    if details and record.get("facts"):
        slim["facts"] = record["facts"]
    if details and record.get("steps"):
        slim["steps"] = record["steps"]
    return slim


def write_catalog_js(
    out_path: Path,
    categories: list[str],
    stamps: list[dict],
    library_base: str = "../library",
) -> None:
    """Book index (no materials) plus guides/catalog/<category>.js material packs.

    The book opens from file://, so material packs are plain scripts it injects
    when a category tab is first shown.
    """
    payload = {
        "categories": categories,
        "libraryBase": library_base,
        "stamps": [slim_record(r) for r in stamps],
    }
    body = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    out_path.write_text(f"window.STAMP_CATALOG = {body};\n", encoding="utf-8")

    pack_dir = out_path.parent / "catalog"
    pack_dir.mkdir(parents=True, exist_ok=True)
    for category in categories:
        names: dict[str, str] = {}
        rows: dict[str, list] = {}
        for r in stamps:
            if r["category"] != category:
                continue
            rows[r["id"]] = [[m["id"], m["count"]] for m in r.get("materials") or []]
            for m in r.get("materials") or []:
                names[m["id"]] = m["name"]
        pack = json.dumps({"names": names, "stamps": rows}, ensure_ascii=False, separators=(",", ":"))
        (pack_dir / f"{category}.js").write_text(
            f"(window.STAMP_MATERIALS = window.STAMP_MATERIALS || {{}})[{json.dumps(category)}] = {pack};\n",
            encoding="utf-8",
        )


def write_catalog_json(
    out_path: Path,
    categories: list[str],
    stamps: list[dict],
    sources: dict[str, dict] | None = None,
    stamp_source: dict[str, str] | None = None,
    shape_of: dict[str, str] | None = None,
) -> None:
    """Viewer index; the viewer fetches /library/<category>/<id>/materials.json on select.
    With sources, each stamp carries "src" (a key of the top-level "sources") for Share mode.
    Stamps that are one build in other blocks carry the same "shape" (tools/shapes.py)."""
    out_path.parent.mkdir(parents=True, exist_ok=True)
    rows = []
    for record in stamps:
        row = slim_record(record, details=True)
        if stamp_source and record["id"] in stamp_source:
            row["src"] = stamp_source[record["id"]]
        if photos := photos_of(DEFAULT_LIBRARY / record["category"] / record["id"]):
            row["photos"] = photos
        if (front := cover_of(DEFAULT_LIBRARY / record["category"] / record["id"])) is not None:
            row["front"] = front
        if shape_of and record["id"] in shape_of:
            row["shape"] = shape_of[record["id"]]
        rows.append(row)
    one_build(rows)
    payload: dict = {"categories": categories, "stamps": rows}
    if sources:
        payload["sources"] = sources
    out_path.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


def replace_json(path: Path, data: dict, indent: int | None = None) -> None:
    """Write a file the viewer may be reading, in one go. Windows refuses that while another program has the file
    open, which the viewer's server can for as long as it runs; then it is written over where it is."""
    text = json.dumps(data, ensure_ascii=False, separators=(",", ":")) if indent is None else json.dumps(data, indent=indent) + "\n"
    fresh = path.with_suffix(".tmp")
    fresh.write_text(text, encoding="utf-8")
    try:
        fresh.replace(path)
    except PermissionError:
        path.write_text(text, encoding="utf-8")
        fresh.unlink()


def add_saved_stamp(stamp_dir: Path, original: Path, web_catalog: Path = WEB_CATALOG, jar: Path = DEFAULT_JAR) -> bool:
    """Put one stamp saved from another in the viewer's catalog and block search, where a full build would put it.

    That takes a second, and going through the whole library half a minute. The printable guides wait for the next
    full build. False when there is no catalog this can be added to, so it has to be built."""
    blocks_json = web_catalog.with_name("blocks.json")
    try:
        catalog = json.loads(web_catalog.read_text(encoding="utf-8"))
        search = json.loads(blocks_json.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return False
    category, rows, uses = stamp_dir.parent.name, catalog["stamps"], search["uses"]
    here = [i for i, row in enumerate(rows) if row["category"] == category]
    old = next((rows[i] for i in here if rows[i]["id"] == original.name), None)
    if old is None or len(uses) != len(rows) or any(rows[i]["id"] == stamp_dir.name for i in here):
        return False

    record = stamp_record(DEFAULT_GUIDES, category, stamp_dir, jar)
    row = slim_record(record, details=True)
    sources, stamp_source = stamp_sources(stamp_dir.parent.parent, [record])
    row["src"] = stamp_source[record["id"]]
    catalog["sources"] = dict(sorted({**catalog.get("sources", {}), **sources}.items()))
    if (front := cover_of(stamp_dir)) is not None:
        row["front"] = front
    if shape := shape_with(stamp_dir, original, old.get("shape")):
        row["shape"] = old["shape"] = shape

    index = {block[0]: i for i, block in enumerate(search["blocks"])}
    used: list[int] = []
    for material in sorted(record["materials"], key=lambda m: -int(m["count"])):
        block_id = str(material.get("id") or material["name"])
        if block_id not in index:
            index[block_id] = len(search["blocks"])
            search["blocks"].append([block_id, str(material["name"])])
        if index[block_id] not in used:
            used.append(index[block_id])

    # Paths sort as iter_library_stamps sorts them.
    at = next((i for i in here if stamp_dir.with_name(rows[i]["id"]) > stamp_dir), here[-1] + 1)
    rows.insert(at, row)
    uses.insert(at, used)
    replace_json(blocks_json, search)
    replace_json(web_catalog, catalog)
    return True


def write_blocks_json(out_path: Path, stamps: list[dict]) -> None:
    """Block search index for the viewer, loaded the first time someone searches by block.

    "blocks" lists each block once as [id, name]; "uses" holds one row per stamp, in catalog.json order,
    of indexes into "blocks", most used first. Indexes keep it small: 21k stamps fit in about a megabyte.
    """
    index: dict[str, int] = {}
    blocks: list[list[str]] = []
    uses: list[list[int]] = []
    for record in stamps:
        row: list[int] = []
        for material in sorted(record.get("materials") or [], key=lambda m: -int(m["count"])):
            block_id = str(material.get("id") or material["name"])
            if block_id not in index:
                index[block_id] = len(blocks)
                blocks.append([block_id, str(material["name"])])
            if index[block_id] not in row:
                row.append(index[block_id])
        uses.append(row)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps({"blocks": blocks, "uses": uses}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


def web_stamp_record(record: dict) -> dict:
    category = str(record["category"])
    stamp_id = str(record["id"])
    copied = dict(record)
    copied["previews"] = [f"/library/{category}/{stamp_id}/preview_{index}.png" for index in range(PREVIEW_COUNT)]
    copied["schem"] = f"/library/{category}/{stamp_id}/schematic.schem"
    return copied


def write_book_html(out_path: Path) -> None:
    shutil.copyfile(BOOK_TEMPLATE, out_path)


def stamp_record(guides_dir: Path, category: str, stamp_dir: Path, jar: Path) -> dict:
    materials = stamp_materials(stamp_dir, jar)
    width, height, length, arr, idx_to_name = load_schem(stamp_dir / "schematic.schem")
    return {
        # Only captures from someone's showcase have a floor that is not part of the build.
        "fit": list(build_footprint(width, height, length, arr, idx_to_name, drawn_here(stamp_dir))),
        "added": added_time(stamp_dir),
        "id": stamp_dir.name,
        "category": category,
        "name": stamp_name(stamp_dir),
        "parts": stamp_name_parts(stamp_dir),
        "tags": stamp_tags(stamp_dir),
        "tagsEdited": "tags" in stamp_tags(stamp_dir, "edited"),
        "words": stamp_tags(stamp_dir, "words"),
        "summary": stamp_summary(stamp_dir),
        "facts": stamp_facts(stamp_dir),
        "madeFrom": made_from(stamp_dir),
        "steps": step_count(stamp_dir),
        "size": f"{width}×{height}×{length}",
        "previews": [preview_href(guides_dir, stamp_dir, index) for index in range(PREVIEW_COUNT)],
        "schem": Path(os.path.relpath(stamp_dir / "schematic.schem", start=guides_dir)).as_posix(),
        "materials": materials,
    }


def process_category(
    library: Path,
    guides_dir: Path,
    category: str,
    jar: Path,
    cache: StampCache | None = None,
) -> list[dict]:
    stamps = iter_library_stamps(library, category)
    if not stamps:
        print(f"skip {category}: no library stamps")
        return []
    records: list[dict] = []
    cards: list[dict] = []
    written = 0
    for stamp_dir in stamps:
        written += write_missing_materials(stamp_dir, category, jar)
        if cache is None:
            record = stamp_record(guides_dir, category, stamp_dir, jar)
        else:
            files = [stamp_dir / "stamp.json", generated(stamp_dir, "materials.json"), stamp_dir / "schematic.schem"]
            record = cache.get(f"{guides_dir.resolve().as_posix()}|{category}/{stamp_dir.name}", files,
                               lambda: stamp_record(guides_dir, category, stamp_dir, jar))
        records.append(record)
        rows = [(str(row["name"]), int(row["count"])) for row in record["materials"]]
        cards.append(
            {
                "stem": record["id"],
                "title": record["name"],
                "img": record["previews"][0],
                "size": record["size"],
                "total": sum(count for _, count in rows),
                "rows": rows,
            }
        )
    write_category_html(guides_dir / f"{category}.html", category, cards)
    print(f"{category}: {len(stamps)} stamps" + (f", {written} new shopping lists" if written else ""))
    return records


def main() -> None:
    parser = argparse.ArgumentParser(description="HTML stamp book and building guides from library stamps.")
    parser.add_argument("--category", help="One catalog folder (e.g. boats)")
    parser.add_argument("--all", action="store_true", help="Every catalog folder")
    parser.add_argument("--library", type=Path, default=DEFAULT_LIBRARY)
    parser.add_argument("--out", type=Path, default=DEFAULT_GUIDES, help="HTML output directory")
    parser.add_argument("--jar", type=Path, default=DEFAULT_JAR)
    args = parser.parse_args()
    if not args.all and not args.category:
        args.all = True

    guides_dir = args.out
    guides_dir.mkdir(parents=True, exist_ok=True)
    categories = library_categories(args.library) if args.all else [args.category]
    summary: list[tuple[str, int]] = []
    records: list[dict] = []
    with StampCache("guide-records", version=5) as cache:
        for category in categories:
            category_records = process_category(args.library, guides_dir, category, args.jar, cache)
            if category_records:
                summary.append((category, len(category_records)))
                records.extend(category_records)
        print(f"stamps: {cache.summary()}")
    if summary:
        stocked = {name for name, _count in summary}
        # A category made in the viewer shows up while it is still empty, so you can import into it.
        category_names = [name for name in categories if name in stocked or (args.library / name).is_dir()]
        write_book_html(guides_dir / "index.html")
        library_base = Path(os.path.relpath(args.library, start=guides_dir)).as_posix()
        write_catalog_js(guides_dir / "catalog.js", category_names, records, library_base)
        write_lists_html(guides_dir / "lists.html", summary)
        sources, stamp_source = stamp_sources(args.library, records)
        write_catalog_json(WEB_CATALOG, category_names, records, sources, stamp_source, shapes(args.library, records))
        write_blocks_json(WEB_CATALOG.with_name("blocks.json"), records)
    print(f"Done: {len(records)} stamps. Open {guides_dir / 'index.html'}")


if __name__ == "__main__":
    main()
