"""Add schematic files or ZIPs to the local library, then rebuild only what they touch.

    python tools/add_stamps.py [--category NAME] FILE ...     add files (no files: open a file picker)
    python tools/add_stamps.py --batch NAME < upload.zip      add a browser upload; the last line printed is JSON
    python tools/add_stamps.py --new-category "Market stalls"  make an empty category; prints JSON
    python tools/add_stamps.py --swap < swap.json            save a stamp with other solid blocks or only some layers; prints JSON
    python tools/add_stamps.py --send < stamp.json            put a stamp in the game folders; prints JSON
    python tools/add_stamps.py --rename < rename.json         give a stamp another name; prints JSON
    python tools/add_stamps.py --tags < tags.json            put tags on stamps or take them off; prints JSON
    python tools/add_stamps.py --describe < text.json        change its description or setup notes; prints JSON
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path
from typing import Callable

import nbtlib

from extract_library import write_stamp_files
from game_copy import copy_to_games, put_in_games
from make_thumbs import write_thumb
from litematic_to_schem import DEFAULT_JAR, convert, save_stamp
from schem_io import as_v2, load_schem
from shopping_list import add_saved_stamp, replace_json, shown_tags, stamp_summary
from stamp_config import voice_profiles
from stamp_lock import exclusive
from stamp_variant import Furniture, Layers, save_swapped

ROOT = Path(__file__).resolve().parents[1]
LIB = ROOT / "library"
BUILT = ROOT / "build" / "library"
DIST = ROOT / "web" / "dist"
FORMATS = {".schem", ".litematic"}
MAX_BATCH_FILES = 100
MAX_NAME = 120
MAX_DESCRIPTION = 5000
MAX_STEPS = 50
MAX_STEP = 1000
MAX_TAG = 40
MAX_TAGS = 30
MAX_RETAG = 500
MAX_BATCH_BYTES = 128 * 1024**2
MAX_ZIP_BYTES = 256 * 1024**2


def categories() -> list[str]:
    """The library's category folders."""
    return sorted(p.name for p in LIB.iterdir() if p.is_dir()) if LIB.is_dir() else []


def check_category(category: str) -> str:
    """A category name that is safe as a folder name and already in the library."""
    if not re.fullmatch(r"[a-z0-9_]+", category) or category not in categories():
        raise ValueError(f"Unknown category: {category}")
    return category


def new_category(title: str) -> str:
    """Make an empty category from a title such as "Market stalls"; returns its folder name (market_stalls).

    The catalog gets the category straight away, so the viewer can show it before anything is imported.
    """
    name = re.sub(r"[^a-z0-9]+", "_", title.strip().lower()).strip("_")
    if not re.fullmatch(r"[a-z0-9]+(?:_[a-z0-9]+)*", name) or len(name) > 40 or name in ("favorites", "category", "info", "swap", "send", "rename", "describe", "tags", "game", "kept", "library"):
        raise ValueError("Use letters and numbers for the category name.")
    if name in categories():
        raise ValueError(f"There is already a category called {title.strip()}.")
    (LIB / name).mkdir(parents=True)
    for catalog in (ROOT / "web/public/catalog.json", DIST / "catalog.json"):
        if not catalog.is_file():
            continue
        data = json.loads(catalog.read_text(encoding="utf8"))
        if name not in data["categories"]:
            data["categories"].append(name)
            replace_json(catalog, data)
    return name


def files(path: Path):
    """The schematics in a file, itself or each one inside a ZIP: the name, and what reads it."""
    if path.suffix.lower() == ".zip":
        with zipfile.ZipFile(path) as z:
            if sum(i.file_size for i in z.infolist()) > MAX_ZIP_BYTES:
                raise ValueError("ZIP exceeds 256 MiB expanded")
            for entry in z.infolist():
                name = Path(entry.filename).name
                if Path(name).suffix.lower() in FORMATS and not name.startswith("._"):
                    yield Path(name), lambda entry=entry: z.read(entry)
    elif path.suffix.lower() in FORMATS:
        yield path, path.read_bytes


def add(name: Path, data: bytes, prefix: str, temp: Path, category: str) -> tuple[Path, bool]:
    """Write one schematic as a stamp named after its content hash; False when it is already in the library."""
    key = "local-" + hashlib.sha256(data).hexdigest()[:24]
    for existing in LIB.glob("*/" + key):
        if (existing / "stamp.json").is_file():
            return existing, False
    dest = LIB / category / key
    src = temp / ("input" + name.suffix.lower())
    src.write_bytes(data)
    title = prefix + name.stem
    was_there = dest.exists()
    try:
        if src.suffix == ".litematic":
            root, meta = convert(src)
            save_stamp(root, dest, key, category, DEFAULT_JAR, name=title, author=str(meta.get("Author", "")))
        else:
            load_schem(src)
            dest.mkdir(parents=True, exist_ok=True)
            copy_schem(src, dest / "schematic.schem")
            write_stamp_files(dest, key, category, DEFAULT_JAR, name=title)
    except BaseException:
        if not was_there:
            shutil.rmtree(dest, ignore_errors=True)
        raise
    return dest, True


def copy_schem(src: Path, dest: Path) -> None:
    """Copy a Sponge schematic into the library, as version 2 whatever it was."""
    file = nbtlib.load(src)
    root = as_v2(file)
    if root is file:
        shutil.copyfile(src, dest)
    else:
        nbtlib.File(root, root_name="Schematic").save(dest, gzipped=True)


def why(error: Exception) -> str:
    """What was wrong with a file, for the person who picked it."""
    if isinstance(error, ValueError) and str(error):
        return str(error)
    return "It could not be read; it may be damaged or another kind of file."


def unlisted(stamps: list[Path]) -> list[Path]:
    """The ones the viewer does not show: written just before something went wrong, they are in the library only."""
    if not stamps:
        return []
    try:
        rows = json.loads((ROOT / "web/public/catalog.json").read_text(encoding="utf-8"))["stamps"]
    except (OSError, ValueError, KeyError):
        return stamps
    listed = {(row["category"], row["id"]) for row in rows}
    return [stamp for stamp in stamps if (stamp.parent.name, stamp.name) not in listed]


def build(category: str, added: list[Path], saved_from: Path | None = None) -> None:
    """Previews and thumbnails for one category (only stale ones), then the catalog and web assets. One stamp saved
    from another is drawn and added to the catalog on its own, and every block it can have is in the web assets (tools/swap_blocks.py)."""
    def run(tool: str, *args: str) -> None:
        subprocess.run([sys.executable, str(ROOT / "tools" / tool), *args],
                       cwd=ROOT, check=True, env={**os.environ, "PYTHONUTF8": "1"})

    if saved_from is None:
        run("stamp.py", "build", "--category", category)
    else:
        run("render_ingame_preview.py", "--schem", str(added[0]))
        write_thumb(added[0])
        if not add_saved_stamp(added[0], saved_from):
            run("stamp.py", "build", "--only", "catalog")
    copy_to_dist()


def copy_to_dist() -> None:
    """Give a built viewer the catalog and pictures of blocks as they are now."""
    if not (DIST / "catalog.json").is_file():
        return
    # A built viewer reads stamps from the library itself, but the catalog and pictures of blocks from web/dist.
    public = ROOT / "web/public"
    shutil.copytree(public / "mc-assets", DIST / "mc-assets", dirs_exist_ok=True)
    tmp_catalog = DIST / "catalog.tmp"
    shutil.copyfile(public / "catalog.json", tmp_catalog)
    tmp_catalog.replace(DIST / "catalog.json")


def import_paths(paths: list[str], category: str) -> dict:
    """Add every schematic in these files to one category and rebuild; returns what happened. A file that cannot be
    read is named in "failed" and does not keep the others out."""
    category = check_category(category)
    prefix = os.environ.get("STAMP_IMPORT_PREFIX", "")
    selected: Path | None = None
    added: list[Path] = []
    present: list[Path] = []
    failed: list[dict] = []
    with tempfile.TemporaryDirectory() as tmp:
        for path in map(Path, paths):
            try:
                for name, read in files(path):
                    try:
                        dest, new = add(name, read(), prefix, Path(tmp), category)
                    except Exception as error:
                        failed.append(dict(name=name.name, error=why(error)))
                        continue
                    (added if new else present).append(dest)
                    if selected is None or (new and len(added) == 1):
                        selected = dest
            except (OSError, ValueError, zipfile.BadZipFile) as error:
                failed.append(dict(name=path.name, error=why(error)))
    for problem in failed:
        print(f"Could not add {problem['name']}: {problem['error']}", file=sys.stderr, flush=True)
    if selected is None:
        if failed:
            raise ValueError("; ".join(f"{problem['name']}: {problem['error']}" for problem in failed[:3]))
        raise ValueError("No .litematic or .schem files found.")
    print(f"Added {len(added)}, already present {len(present)}.", flush=True)
    unbuilt = [*added, *unlisted(present)]
    if unbuilt:
        print("Building the new stamps...", flush=True)
        for changed in sorted({stamp.parent.name for stamp in unbuilt}):
            build(changed, added)
    return dict(added=len(added), skipped=len(present), failed=failed, category=selected.parent.name, id=selected.name)


def asked_stamp(request: dict) -> Path:
    """The library folder of the stamp a viewer request names."""
    category = check_category(str(request.get("category", "")))
    stamp_id = str(request.get("id", ""))
    if not re.fullmatch(r"[A-Za-z0-9_.-]+", stamp_id) or not (LIB / category / stamp_id / "schematic.schem").is_file():
        raise ValueError(f"Unknown stamp: {stamp_id}")
    return LIB / category / stamp_id


def send(request: dict) -> dict:
    """Put a stamp that is in the library in the game folders too (the viewer's "Put in BuildPrint" button)."""
    stamp = asked_stamp(request)
    profiles = voice_profiles()
    if not profiles:
        raise ValueError('Set "voiceProfiles" in stamp.config.json to the game folders first.')
    name = str(json.loads((stamp / "stamp.json").read_text(encoding="utf-8")).get("name") or stamp.name)
    return put_in_games(stamp, BUILT / stamp.relative_to(LIB) / "preview_0.png", name, profiles)


def asked_name(request: dict) -> str:
    """The name a viewer request gives a stamp, on one line."""
    name = " ".join(str(request.get("name", "")).split())
    if not name or len(name) > MAX_NAME or not name.isprintable():
        raise ValueError(f"Give the stamp a name of up to {MAX_NAME} letters.")
    return name


def rename(request: dict) -> dict:
    """Give a stamp another name, in its stamp.json and in the viewer's catalog (a click on its title).

    Its folder, and so its links and what is made from it, stay as they are, and so does the name BuildPrint Voice
    knows it by. "renamed" keeps the tools that name or import whole packs from putting the old name back."""
    stamp, name = asked_stamp(request), asked_name(request)
    keep_changes({stamp: {"name": name, "renamed": True}}, lambda _: {"name": name})
    return dict(category=stamp.parent.name, id=stamp.name, name=name)


def keep_changes(changes: dict[Path, dict], row_changes: Callable[[Path], dict]) -> None:
    """Change parts of some stamps' stamp.json, and of their rows in the viewer's catalog (None takes a part out).
    All of them change, or none."""
    before = {stamp / "stamp.json": (stamp / "stamp.json").read_bytes() for stamp in changes}
    try:
        for stamp, changed in changes.items():
            path = stamp / "stamp.json"
            replace_json(path, {**json.loads(before[path]), **changed}, indent=2)
        shown = {(stamp.parent.name, stamp.name): row_changes(stamp) for stamp in changes}
        for catalog in (ROOT / "web/public/catalog.json", DIST / "catalog.json"):
            if catalog.is_file():
                data = json.loads(catalog.read_text(encoding="utf-8"))
                for row in data["stamps"]:
                    for key, value in shown.get((row["category"], row["id"]), {}).items():
                        if value is None:
                            row.pop(key, None)
                        else:
                            row[key] = value
                replace_json(catalog, data)
    except (OSError, ValueError, KeyError):
        # Said to have failed, so they have to be as they were.
        for path, old in before.items():
            path.write_bytes(old)
        raise


def plain_text(value: object, limit: int, what: str) -> str:
    """Text someone typed: no control characters, no spaces at the ends of lines, one empty line at most."""
    text = "\n".join(" ".join(line.split()) for line in str(value).replace("\r\n", "\n").split("\n"))
    text = re.sub(r"\n{3,}", "\n\n", text).strip()
    if len(text) > limit:
        raise ValueError(f"Use up to {limit} letters for {what}; this has {len(text)}.")
    if not text.replace("\n", "").isprintable():
        raise ValueError(f"There is a character in {what} that cannot be kept.")
    return text


def describe(request: dict) -> dict:
    """Change a stamp's description, or the list of what to do before it works ("setup").

    "was" is what the page showed: when the file says something else by now, that is not written over. "edited" keeps
    importing again from putting the old text back."""
    stamp, field = asked_stamp(request), request.get("field")
    info = json.loads((stamp / "stamp.json").read_text(encoding="utf-8"))
    if field == "description":
        value, now = plain_text(request["value"], MAX_DESCRIPTION, "the description"), info.get("description") or ""
    elif field == "setup":
        if not isinstance(request["value"], list) or len(request["value"]) > MAX_STEPS:
            raise ValueError(f"Use up to {MAX_STEPS} setup notes.")
        steps = (" ".join(plain_text(step, MAX_STEP, "a setup note").split()) for step in request["value"])
        value, now = [step for step in steps if step], info.get("setup") or []
    else:
        raise ValueError(f"Unknown part of a stamp: {field}")
    if now != request.get("was"):
        raise ValueError("This was changed somewhere else since you opened it. Copy what you typed, then reload the page.")
    summary: list[str] = []

    def row(_: Path) -> dict:
        summary.append(stamp_summary(stamp))
        return {"summary": summary[0] or None}

    keep_changes({stamp: {field: value, "edited": sorted({*info.get("edited", []), field})}}, row)
    return dict(category=stamp.parent.name, id=stamp.name, value=value, summary=summary[0])


def tidy_tag(text: object) -> str:
    """A tag as it is kept: lower case words with one space between them."""
    tag = " ".join(re.sub(r"[\W_]+", " ", str(text).lower()).split())
    if not tag or len(tag) > MAX_TAG:
        raise ValueError(f"Use letters and numbers for a tag, up to {MAX_TAG}.")
    if tag == "favorites":
        raise ValueError("The plus beside the name puts a stamp in Favorites.")
    return tag


def retag(request: dict) -> dict:
    """Put tags on stamps and take some off. The viewer asks it for all the palettes of a build at once, and only says
    what changes, so each keeps what else it has."""
    asked = request["stamps"]
    if not isinstance(asked, list) or not 0 < len(asked) <= MAX_RETAG:
        raise ValueError(f"Change the tags of up to {MAX_RETAG} stamps at once.")
    add = [tidy_tag(tag) for tag in request.get("add") or []]
    remove = {str(tag) for tag in request.get("remove") or []}
    tags, changes = {}, {}
    for stamp in map(asked_stamp, asked):
        info = json.loads((stamp / "stamp.json").read_text(encoding="utf-8"))
        edited = info.get("edited", [])
        now = shown_tags(info.get("tags") or [], stamp.parent.name, "tags" in edited)
        after = list(dict.fromkeys([*(tag for tag in now if tag not in remove), *add]))
        if len(after) > max(MAX_TAGS, len(now)):
            raise ValueError(f"A stamp can have up to {MAX_TAGS} tags.")
        tags[stamp] = after
        if after != now:
            changes[stamp] = {"tags": after, "edited": sorted({*edited, "tags"})}
    if changes:
        keep_changes(changes, lambda stamp: {"tags": tags[stamp] or None})
    return {"tags": {stamp.name: after for stamp, after in tags.items()}}


def save_swap(request: dict) -> dict:
    """Save a stamp as a new one with some of its blocks swapped, furniture put in, only some of its layers, or all of these (the viewer's
    "Save as" button)."""
    stamp = asked_stamp(request)
    category = stamp.parent.name
    name = asked_name(request)
    swaps = [(str(row["to"]), [int(cell) for cell in row["cells"]]) for row in request.get("swaps") or []]
    cut = request.get("layers")
    layers = Layers(str(cut["axis"]), [int(layer) for layer in cut["shown"]]) if cut else None
    furniture = [Furniture(asked_stamp(piece), int(piece["turn"]), tuple(int(v) for v in piece["offset"]),
                           [(str(row["state"]), [int(cell) for cell in row["cells"]]) for row in piece["blocks"]])
                 for piece in request.get("furniture") or []]
    dest = save_swapped(stamp, swaps, name, DEFAULT_JAR, layers, furniture)
    print("Building the new stamp...", flush=True)
    build(category, [dest], saved_from=stamp)
    return dict(added=1, skipped=0, category=category, id=dest.name, **send_to_games(dest, name))


def send_to_games(stamp: Path, name: str) -> dict:
    """Copy a new stamp into the voice mod's game folders, if any are set. The stamp is saved by now, so a problem
    here is only reported."""
    profiles = voice_profiles()
    if not profiles:
        return {}
    try:
        return dict(say=copy_to_games(stamp, BUILT / stamp.relative_to(LIB) / "preview_0.png", name, profiles))
    except (ValueError, OSError) as error:
        return dict(gameProblem=str(error))


def import_batch(data: bytes, category: str) -> dict:
    """Add a browser upload: a stored ZIP whose entries are '<n>/<file name>'. User paths are never extracted."""
    with tempfile.TemporaryDirectory() as folder, zipfile.ZipFile(io.BytesIO(data)) as batch:
        entries = batch.infolist()
        if len(entries) > MAX_BATCH_FILES or sum(i.file_size for i in entries) > MAX_BATCH_BYTES:
            raise ValueError("Select at most 100 files and 128 MiB per batch.")
        paths = []
        for index, entry in enumerate(entries):
            name = Path(entry.filename).name
            path = Path(folder) / str(index) / name
            if ":" in name or getattr(os.path, "isreserved", lambda _: False)(name) \
                    or path.suffix.lower() not in {".zip", *FORMATS}:
                raise ValueError("Choose .litematic, .schem or ZIP files.")
            path.parent.mkdir()
            path.write_bytes(batch.read(entry))
            paths.append(str(path))
        if not paths:
            raise ValueError("No files selected.")
        return import_paths(paths, category)


def pick_files() -> list[str]:
    import tkinter as tk
    from tkinter import filedialog
    window = tk.Tk()
    window.withdraw()
    paths = filedialog.askopenfilenames(title="Add to Schematic Stamp", filetypes=[
        ("Litematica, Sponge or ZIP", "*.litematic *.schem *.zip")])
    window.destroy()
    return list(paths)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("files", nargs="*")
    parser.add_argument("--category", default=os.environ.get("STAMP_CATEGORY", "others"))
    parser.add_argument("--batch", metavar="CATEGORY", help="read a browser upload from stdin")
    parser.add_argument("--swap", action="store_true", help="read a JSON swap request from stdin")
    parser.add_argument("--send", action="store_true", help="read the stamp to put in the game folders from stdin")
    parser.add_argument("--rename", action="store_true", help="read a stamp and its new name from stdin")
    parser.add_argument("--game", action="store_true", help="tell whether there are game folders to put stamps in")
    parser.add_argument("--describe", action="store_true", help="read a stamp and its new description or setup notes from stdin")
    parser.add_argument("--tags", action="store_true", help="read stamps and the tags to put on or take off from stdin")
    parser.add_argument("--new-category", metavar="TITLE", help="make an empty category")
    args = parser.parse_args()
    os.chdir(ROOT)
    if args.new_category:
        try:
            with exclusive(ROOT / "build/import.lock"):
                print(json.dumps({"category": new_category(args.new_category)}), flush=True)
            return 0
        except (ValueError, OSError) as error:
            print(json.dumps({"error": str(error)}), flush=True)
            return 1
    if args.game:
        profiles = voice_profiles()
        print(json.dumps({"ready": bool(profiles) and all((profile / "schematics").is_dir() for profile in profiles)}))
        return 0
    small = rename if args.rename else describe if args.describe else retag if args.tags else None
    if small:
        try:
            # Someone is waiting at the title, so it does not wait for a long import to end.
            with exclusive(ROOT / "build/import.lock", wait=False) as mine:
                if not mine:
                    raise ValueError("Something else is being added to your stamps. Wait a moment, then try again.")
                print(json.dumps(small(json.loads(sys.stdin.buffer.read()))), flush=True)
            return 0
        except (ValueError, KeyError, TypeError, AttributeError, OSError) as error:
            print(json.dumps({"error": str(error)}), flush=True)
            return 1
    if args.batch or args.swap or args.send:
        data = sys.stdin.buffer.read()
        try:
            with exclusive(ROOT / "build/import.lock"):
                result = send(json.loads(data)) if args.send else save_swap(json.loads(data)) if args.swap else import_batch(data, args.batch)
        except (ValueError, KeyError, TypeError, OSError, zipfile.BadZipFile, subprocess.CalledProcessError) as error:
            print(json.dumps({"error": str(error)}), flush=True)
            return 1
        print(json.dumps(result), flush=True)
        return 0
    paths = args.files or pick_files()
    if not paths:
        return 0
    with exclusive(ROOT / "build/import.lock"):
        result = import_paths(paths, args.category)
    if result_file := os.environ.get("STAMP_RESULT"):
        Path(result_file).write_text(json.dumps(result), encoding="utf8")
    if result["failed"]:
        return 1
    print("Ready. Search the viewer by file name.")
    return 0


if __name__ == "__main__":
    picker = len(sys.argv) == 1
    try:
        code = main()
    except Exception:
        import traceback
        traceback.print_exc()
        code = 1
    if picker:
        input("Press Enter to close.")
    raise SystemExit(code)
