"""Your whole library in one file: every stamp, its tags, favorites, collections and photos from the game.

    python tools/library_file.py save [--pictures] FILE     write the file
    python tools/library_file.py check FILE                 tell what is in it that this library does not have
    python tools/library_file.py bring [--same] FILE        add what is missing, or make this library the same as the file

The file is a ZIP that ends in .stampbook. What can be made again is not in it, or is optional: --pictures adds the small
pictures, so that the other computer shows the book at once. Bringing it in never throws anything away: what it replaces or
takes out is moved to build/before-library-file/. The viewer asks with --web, and the work goes on in a process of its own.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import time
import zipfile
import zlib
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Callable, Iterable, NamedTuple

from shopping_list import replace_json
from stamp_lock import exclusive

ROOT = Path(__file__).resolve().parents[1]
ABOUT = "stampbook.json"
KEPT = "collections.json"
FORMAT, VERSION = "stamp-book-library", 1
"""A file of a stamp; the steps of a build have a folder of their own."""
SOURCE = re.compile(r"(?:[a-z0-9_-]{1,40}/)?[A-Za-z0-9_-][A-Za-z0-9_.-]{0,159}\.(?:schem|json)")
SMALL = re.compile(r"(?:thumb|cover_\d)\.webp")
PHOTO = re.compile(r"photo\w*\.webp")
FOLDER = re.compile(r"[a-z0-9_]{1,60}")
STAMP = re.compile(r"[A-Za-z0-9_][A-Za-z0-9_.-]{0,159}(?<!\.)")
RESERVED = re.compile(r"(?:con|prn|aux|nul|com\d|lpt\d)(?:\..*)?", re.IGNORECASE)
"""Lists that are made from the schematics again."""
MADE = {"materials.json"}
MAX_FILE = 64 * 1024**2
MAX_ALL = 32 * 1024**3


class Places(NamedTuple):
    library: Path
    built: Path
    state: Path
    backups: Path


HERE = Places(ROOT / "library", ROOT / "build/library", ROOT / "build/library-file", ROOT / "build/before-library-file")
Progress = Callable[[int, int], None]


def quiet(_done: int, _total: int) -> None:
    pass


def side_by_side(do: Callable, items: Iterable) -> Iterable:
    """`do` for each item, a few at a time and in order: small files go much faster that way. The first trouble ends it."""
    pool = ThreadPoolExecutor(8)
    try:
        yield from pool.map(do, items)
    finally:
        pool.shutdown(cancel_futures=True)


def stamp_folders(library: Path) -> list[Path]:
    """The stamps of a library, by folder and name."""
    return sorted(path.parent for path in library.glob("*/*/schematic.schem") if (path.parent / "stamp.json").is_file())


def sources_of(stamp: Path) -> list[str]:
    names = (path.relative_to(stamp).as_posix() for path in stamp.rglob("*") if path.is_file())
    return sorted(name for name in names if SOURCE.fullmatch(name) and name not in MADE)


def save(file: Path, pictures: bool, mine: dict, places: Places = HERE, progress: Progress = quiet) -> dict:
    """Write the library to a file, read it back to be sure, and only then give it its name."""
    stamps = stamp_folders(places.library)
    if not stamps:
        raise ValueError("There are no stamps to put in a file yet.")
    file.parent.mkdir(parents=True, exist_ok=True)
    unfinished = file.with_name(file.name + ".part")
    made = time.strftime("%Y-%m-%d")
    about = {"format": FORMAT, "version": VERSION, "made": made, "stamps": len(stamps), "pictures": pictures, "mine": mine}
    try:
        with zipfile.ZipFile(unfinished, "w", zipfile.ZIP_DEFLATED) as out:
            out.writestr(ABOUT, json.dumps(about, ensure_ascii=False))
            if (places.library / KEPT).is_file():
                out.write(places.library / KEPT, f"library/{KEPT}")
            for at, stamp in enumerate(stamps):
                name = f"{stamp.parent.name}/{stamp.name}"
                for source in sources_of(stamp):
                    # Schematics are zipped already.
                    out.write(stamp / source, f"library/{name}/{source}", zipfile.ZIP_STORED if source.endswith(".schem") else None)
                built = places.built / name
                for path in sorted(built.iterdir()) if built.is_dir() else ():
                    if PHOTO.fullmatch(path.name) or pictures and SMALL.fullmatch(path.name):
                        out.write(path, f"pictures/{name}/{path.name}", zipfile.ZIP_STORED)
                progress(at + 1, len(stamps))
        with zipfile.ZipFile(unfinished) as back:
            if damaged := back.testzip():
                raise ValueError(f"The file did not come out right at {damaged}. Try again.")
        unfinished.replace(file)
    finally:
        unfinished.unlink(missing_ok=True)
    return {"file": file.name, "size": file.stat().st_size, "stamps": len(stamps), "pictures": pictures, "made": made}


class Packed(NamedTuple):
    about: dict
    kept: dict
    """By (folder, stamp): its files by name."""
    stamps: dict[tuple[str, str], dict[str, zipfile.ZipInfo]]
    pictures: dict[tuple[str, str], dict[str, zipfile.ZipInfo]]


def read_kept(data: bytes) -> dict:
    """Favorites and collections, as web/src/book/kept.ts has them."""
    kept = json.loads(data)
    names = lambda ids: isinstance(ids, list) and all(isinstance(i, str) and STAMP.fullmatch(i) for i in ids)
    ok = isinstance(kept, dict) and names(kept.get("favorites")) and isinstance(kept.get("collections"), list) and all(
        isinstance(item, dict) and isinstance(item.get("id"), str) and 0 < len(item["id"]) <= 60
        and isinstance(item.get("name"), str) and 0 < len(item["name"].strip()) <= 40 and names(item.get("ids"))
        for item in kept["collections"])
    if not ok:
        raise ValueError("The favorites and collections in this file cannot be read.")
    return {"favorites": kept["favorites"], "collections": [{key: item[key] for key in ("id", "name", "ids")} for item in kept["collections"]]}


def read_file(book: zipfile.ZipFile) -> Packed:
    """What is in a library file. Every name in it is checked, as it may come from anywhere."""
    try:
        if book.getinfo(ABOUT).file_size > MAX_FILE:
            raise ValueError("This is not a library file from a Stamp Book.")
        about = json.loads(book.read(ABOUT))
    except (KeyError, ValueError):
        raise ValueError("This is not a library file from a Stamp Book.") from None
    if not isinstance(about, dict) or about.get("format") != FORMAT:
        raise ValueError("This is not a library file from a Stamp Book.")
    if about.get("version") != VERSION:
        raise ValueError("This file is from a newer Stamp Book. Update this one first.")
    stamps: dict = defaultdict(dict)
    pictures: dict = defaultdict(dict)
    kept = {"favorites": [], "collections": []}
    total = 0
    for entry in book.infolist():
        total += entry.file_size
        if entry.file_size > MAX_FILE or total > MAX_ALL:
            raise ValueError("This file is too large to be a library.")
        parts = entry.filename.split("/", 3)
        if entry.filename == ABOUT:
            continue
        if entry.filename == f"library/{KEPT}":
            kept = read_kept(book.read(entry))
            continue
        into, allowed = {"library": (stamps, SOURCE.fullmatch), "pictures": (pictures, lambda name: SMALL.fullmatch(name) or PHOTO.fullmatch(name))}.get(parts[0], (None, None))
        if into is None or len(parts) != 4 or not FOLDER.fullmatch(parts[1]) or not STAMP.fullmatch(parts[2]) or not allowed(parts[3]) \
                or any(RESERVED.fullmatch(part) for part in "/".join(parts[1:]).split("/")):
            raise ValueError(f"There is something in this file that does not belong in a library: {entry.filename[:80]}")
        into[parts[1], parts[2]][parts[3]] = entry
    if any(not {"schematic.schem", "stamp.json"} <= set(files) for files in stamps.values()) or len(stamps) != about.get("stamps"):
        raise ValueError("Some stamps are missing from this file. Make it again.")
    if len({stamp.lower() for _, stamp in stamps}) != len(stamps):
        raise ValueError("Two stamps in this file have the same name.")
    return Packed(about, kept, dict(stamps), dict(pictures))


class Differences(NamedTuple):
    new: list[tuple[str, str]]
    """The stamps both have, with what differs: the files to write, and those to take out."""
    changed: dict[tuple[str, str], tuple[list[str], list[str]]]
    only_here: list[tuple[str, str]]


def same_file(path: Path, entry: zipfile.ZipInfo) -> bool:
    return path.is_file() and path.stat().st_size == entry.file_size and zlib.crc32(path.read_bytes()) == entry.CRC


def compare(packed: Packed, places: Places = HERE, progress: Progress = quiet) -> Differences:
    here = {(stamp.parent.name, stamp.name): stamp for stamp in stamp_folders(places.library)}
    changed = {}

    def differs(item: tuple[tuple[str, str], dict]) -> tuple[list[str], list[str]]:
        key, files = item
        if not (stamp := here.get(key)):
            return [], []
        return [name for name, entry in files.items() if not same_file(stamp / name, entry)], [name for name in sources_of(stamp) if name not in files]

    for at, (key, (write, out)) in enumerate(zip(packed.stamps, side_by_side(differs, packed.stamps.items()))):
        if write or out:
            changed[key] = (write, out)
        progress(at + 1, len(packed.stamps))
    return Differences([key for key in packed.stamps if key not in here], changed, [key for key in here if key not in packed.stamps])


def check(file: Path, places: Places = HERE, progress: Progress = quiet) -> dict:
    with zipfile.ZipFile(file) as book:
        packed = read_file(book)
    found = compare(packed, places, progress)
    ids = {stamp for _, stamp in here_keys(places)}
    return {"stamps": len(packed.stamps), "made": str(packed.about.get("made", ""))[:10], "pictures": bool(packed.about.get("pictures")),
            "missing": sum(stamp not in ids for _, stamp in found.new), "new": len(found.new), "changed": len(found.changed), "onlyHere": len(found.only_here),
            "favorites": len(packed.kept["favorites"]), "collections": len(packed.kept["collections"]),
            "keptDiffers": packed.kept != kept_here(places), "keptMissing": with_kept(kept_here(places), packed.kept) != kept_here(places)}


def here_keys(places: Places) -> list[tuple[str, str]]:
    return [(stamp.parent.name, stamp.name) for stamp in stamp_folders(places.library)]


def kept_here(places: Places) -> dict:
    path = places.library / KEPT
    return read_kept(path.read_bytes()) if path.is_file() else {"favorites": [], "collections": []}


def with_kept(mine: dict, theirs: dict) -> dict:
    """My favorites and collections with theirs added: collections of the same name become one."""
    collections = [{**item, "ids": list(item["ids"])} for item in mine["collections"]]
    for item in theirs["collections"]:
        there = next((own for own in collections if own["name"].strip().lower() == item["name"].strip().lower()), None)
        if there:
            there["ids"] = list(dict.fromkeys([*there["ids"], *item["ids"]]))
            continue
        taken, ident = {own["id"] for own in collections}, item["id"]
        while ident in taken:
            ident = f"{item['id'][:50]}-{len(taken)}"
            taken.add(ident)
        collections.append({**item, "id": ident})
    return {"favorites": list(dict.fromkeys([*mine["favorites"], *theirs["favorites"]])), "collections": collections}


def put(book: zipfile.ZipFile, entry: zipfile.ZipInfo, path: Path) -> None:
    """Write one file, whole or not at all; reading checks it against its sum."""
    data = book.read(entry)
    path.parent.mkdir(parents=True, exist_ok=True)
    fresh = path.with_name(path.name + ".new")
    fresh.write_bytes(data)
    fresh.replace(path)


def bring(file: Path, same: bool, places: Places = HERE, progress: Progress = quiet) -> dict:
    """Add the stamps this library lacks; with `same`, also change and take out what differs, after putting that aside."""
    with zipfile.ZipFile(file) as book:
        packed = read_file(book)
        needed = sum(entry.file_size for group in (packed.stamps, packed.pictures) for files in group.values() for entry in files.values())
        places.library.mkdir(parents=True, exist_ok=True)
        if shutil.disk_usage(places.library).free < needed * 1.2:
            raise ValueError(f"There is not enough room on this computer: it takes about {needed * 1.2 / 1e9:.1f} GB.")
        found = compare(packed, places)
        ids = {stamp.lower() for _, stamp in here_keys(places)}
        new = found.new if same else [key for key in found.new if key[1].lower() not in ids]
        new_ones = set(new)
        aside = places.backups / time.strftime("%Y-%m-%d %H-%M-%S")

        def put_aside(path: Path) -> None:
            to = aside / path.relative_to(places.library)
            to.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(path, to)

        total, done = len(new) + (len(found.changed) + len(found.only_here) if same else 0), 0
        if same:
            # First, so that a stamp kept in another folder there does not lose its pictures here.
            for folder, stamp in found.only_here:
                shutil.copytree(places.library / folder / stamp, aside / folder / stamp, dirs_exist_ok=True)
                shutil.rmtree(places.library / folder / stamp)
                done += 1
                progress(done, total)
            for (folder, stamp), (write, out) in found.changed.items():
                there = places.library / folder / stamp
                for name in (*write, *out):
                    if (there / name).is_file():
                        put_aside(there / name)
                for name in out:
                    (there / name).unlink()
                for name in write:
                    put(book, packed.stamps[folder, stamp][name], there / name)
                done += 1
                progress(done, total)
        drawn_again = {key for key, (write, _) in found.changed.items() if same and "schematic.schem" in write}
        fresh = {*new, *drawn_again}

        def add(key: tuple[str, str]) -> None:
            files = packed.stamps[key]
            # The schematic last: without it, a folder is not a stamp yet.
            for name in sorted(files, key="schematic.schem".__eq__):
                put(book, files[name], places.library / key[0] / key[1] / name)
            add_pictures(key)

        def add_pictures(key: tuple[str, str]) -> None:
            files = packed.pictures.get(key, {})
            built = places.built / key[0] / key[1]
            for name, entry in files.items():
                small = SMALL.fullmatch(name)
                if key in fresh or (not (built / "thumb.webp").is_file() if small else not (built / name).is_file() or same and not same_file(built / name, entry)):
                    if small and name.startswith("cover_"):
                        for other in built.glob("cover_*.webp"):
                            other.unlink()
                    put(book, entry, built / name)

        for _ in side_by_side(add, new):
            done += 1
            progress(done, total)
        ids = set(here_keys(places))
        for _ in side_by_side(add_pictures, [key for key in packed.pictures if key in packed.stamps and key in ids and key not in new_ones]):
            pass
        kept = kept_here(places)
        after = packed.kept if same else with_kept(kept, packed.kept)
        if after != kept:
            if (places.library / KEPT).is_file():
                put_aside(places.library / KEPT)
            replace_json(places.library / KEPT, after, indent=2)
    return {"added": len(new), "changed": len(found.changed) if same else 0, "removed": len(found.only_here) if same else 0,
            "backup": str(aside) if aside.is_dir() else "", "mine": packed.about.get("mine") if isinstance(packed.about.get("mine"), dict) else {}, "same": same}


class Job:
    """One piece of work at a time, in a process of its own; how it goes is in status.json for the viewer's server to pass on."""

    def __init__(self, state: Path):
        self.state = state
        self.at = 0.0
        self.now: dict = {}

    def say(self, **status: object) -> None:
        self.now = status
        self.at = time.time()
        self.state.mkdir(parents=True, exist_ok=True)
        replace_json(self.state / "status.json", {**status, "time": int(self.at)})

    def steps(self, doing: str) -> Progress:
        self.say(state="working", doing=doing, done=0, total=0)

        def progress(done: int, total: int) -> None:
            if time.time() - self.at > 0.4:
                self.say(state="working", doing=doing, done=done, total=total)
        return progress

    def run_tool(self, log: Path, *args: str) -> bool:
        """Run one of the tools to its end, saying now and then that it still goes on."""
        with log.open("ab") as out:
            child = subprocess.Popen([sys.executable, str(ROOT / "tools/stamp.py"), *args], cwd=ROOT, stdin=subprocess.DEVNULL, stdout=out, stderr=out,
                                     env={**os.environ, "PYTHONUTF8": "1"}, **hidden())
            while True:
                try:
                    return child.wait(timeout=5) == 0
                except subprocess.TimeoutExpired:
                    self.say(**{key: value for key, value in self.now.items() if key != "time"})


def hidden() -> dict:
    """So that no window opens, and the work does not end with the viewer's server."""
    return {"creationflags": subprocess.CREATE_NO_WINDOW} if os.name == "nt" else {"start_new_session": True}


INCOMING = "incoming.stampbook"
"""Seconds without a word after which the work must have ended, such as when the computer was restarted."""
SILENT = 30


def how_it_goes() -> dict:
    """For the viewer; web/import.server.ts reads the same file itself."""
    try:
        status = json.loads((HERE.state / "status.json").read_text("utf-8"))
    except (OSError, ValueError):
        return {"state": "idle"}
    return {"state": "stopped"} if status["state"] in ("working", "drawing") and time.time() - status["time"] > SILENT else status


def made_file(name: str) -> Path | None:
    """The file that was made, when that is what the name means."""
    file = HERE.state / name
    return file if re.fullmatch(r"Stamp library [\d-]+\.stampbook", name) and file.is_file() else None


def take_in(stream, size: int) -> None:
    """Keep a file that the viewer sends, until it is brought in."""
    HERE.state.mkdir(parents=True, exist_ok=True)
    part = HERE.state / f"incoming-{os.getpid()}-{time.time_ns()}.part"
    try:
        with part.open("wb") as out:
            while size > 0:
                if not (data := stream.read(min(size, 1024**2))):
                    raise ValueError("The file did not come in whole. Try again.")
                out.write(data)
                size -= len(data)
        part.replace(HERE.state / INCOMING)
    finally:
        part.unlink(missing_ok=True)


def make_ready(job: Job, pictures: bool, result: dict) -> None:
    """The index and pictures for what came in. The book can be used from the index on; the pictures may take long."""
    from add_stamps import copy_to_dist
    log = job.state / "build.log"
    log.unlink(missing_ok=True)
    stopped = "The stamps are in, but making the {} stopped. See build/library-file/build.log."
    job.say(state="working", doing="index", done=0, total=0)
    if not job.run_tool(log, "build", "--only", "catalog", "web-assets"):
        return job.say(state="done", **result, problem=stopped.format("index"))
    copy_to_dist()
    if result["added"] or result["changed"]:
        job.say(state="drawing", **result, shown=pictures)
        if not job.run_tool(log, "build", "--only", "previews", "thumbnails", "catalog"):
            return job.say(state="done", **result, problem=stopped.format("pictures"))
        copy_to_dist()
    job.say(state="done", **result)


def work(request: dict) -> None:
    """Do what the viewer asked. Nothing else changes the library meanwhile."""
    job = Job(HERE.state)
    try:
        with exclusive(ROOT / "build/import.lock"):
            if request["do"] == "save":
                file = HERE.state / f"Stamp library {time.strftime('%Y-%m-%d')}.stampbook"
                for old in HERE.state.glob("Stamp library *.stampbook"):
                    old.unlink()
                result = save(file, bool(request.get("pictures")), request.get("mine") or {}, progress=job.steps("save"))
                job.say(state="saved", **result)
            elif request["do"] == "check":
                job.say(state="checked", **check(HERE.state / INCOMING, progress=job.steps("check")))
            else:
                incoming = HERE.state / INCOMING
                with zipfile.ZipFile(incoming) as book:
                    pictures = bool(json.loads(book.read(ABOUT)).get("pictures"))
                result = bring(incoming, request.get("how") == "same", progress=job.steps("bring"))
                incoming.unlink()
                make_ready(job, pictures, result)
    except Exception as error:
        known = isinstance(error, (ValueError, OSError)) and str(error)
        job.say(state="failed", was=request["do"], error="This file is damaged or not a library file." if isinstance(error, (zipfile.BadZipFile, zlib.error)) else str(error) if known else "Something went wrong.")
        if request["do"] == "check":
            (HERE.state / INCOMING).unlink(missing_ok=True)
        raise


def web(request: dict) -> dict:
    """Start what the viewer asks: {"do": "save", "pictures": true}, "check", {"do": "bring", "how": "add" or "same"}, or "forget" to begin anew."""
    do = request.get("do")
    if do not in ("save", "check", "bring", "forget") or do == "bring" and request.get("how") not in ("add", "same"):
        raise ValueError("Unknown request")
    if not isinstance(request.get("mine", {}), dict):
        raise ValueError("Unknown request")
    job = Job(HERE.state)
    with exclusive(HERE.state / "lock", wait=False) as free:
        if free is False:
            raise ValueError("The library is already being packed or opened.")
        if do == "forget":
            (HERE.state / INCOMING).unlink(missing_ok=True)
            job.say(state="idle")
            return {"state": "idle"}
        if do in ("check", "bring") and not (HERE.state / INCOMING).is_file():
            raise ValueError("Choose the library file again.")
        job.say(state="working", doing=do, done=0, total=0)
    child = subprocess.Popen([sys.executable, str(Path(__file__).resolve()), "--work"], cwd=ROOT, stdin=subprocess.PIPE,
                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, env={**os.environ, "PYTHONUTF8": "1"}, **hidden())
    child.stdin.write(json.dumps(request).encode())
    child.stdin.close()
    return job.now


def main() -> int:
    if "--web" in sys.argv:
        try:
            print(json.dumps(web(json.loads(sys.stdin.buffer.read()))), flush=True)
            return 0
        except (ValueError, TypeError, AttributeError, OSError) as error:
            print(json.dumps({"error": str(error)}), flush=True)
            return 1
    if "--work" in sys.argv:
        request = json.loads(sys.stdin.buffer.read())
        HERE.state.mkdir(parents=True, exist_ok=True)
        with exclusive(HERE.state / "lock"):
            work(request)
        return 0
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("do", choices=["save", "check", "bring"])
    parser.add_argument("file", type=Path)
    parser.add_argument("--pictures", action="store_true", help="with save: put the small pictures in too")
    parser.add_argument("--same", action="store_true", help="with bring: also change and take out what differs")
    args = parser.parse_args()
    with exclusive(ROOT / "build/import.lock"):
        if args.do == "save":
            print(save(args.file, args.pictures, {}))
        elif args.do == "check":
            print(check(args.file))
        else:
            result = bring(args.file, args.same)
            print({key: value for key, value in result.items() if key != "mine"})
            print("Now run: npm run stamp -- build")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
