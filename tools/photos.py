"""Photograph stamps in the real game, with your own shaders and resource packs, to use as their pictures.

    npm run stamp -- photos --category rings      every ring that has no up-to-date photo
    npm run stamp -- photos ring-tide boats-calm  these stamps
    npm run stamp -- photos --stop                finish the stamp in front of the camera, then stop

A game of its own builds each stamp in a throwaway world (photo/); your profiles and worlds are only read. Pictures are
kept as they are taken, so a stopped run carries on where it was. Needs Java 25 and "photoProfile" in stamp.config.json,
the game folder whose shader pack, resource packs and Sodium, Iris and Continuity it uses.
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
from pathlib import Path

import stamp_config
from schem_io import generated

ROOT = Path(__file__).resolve().parents[1]
LIB = ROOT / "library"
GAME = ROOT / "photo"
RUN = GAME / "run"
JOBS = RUN / "stamp-photos"
SHOTS = RUN / "screenshots"
STATE = ROOT / "build" / "photos"
STATUS = STATE / "status.json"
QUEUE = STATE / "queue.json"
DIST = ROOT / "web" / "dist"
SIZE, THUMB = 900, 192
COUNT = 3
"""Photos of each stamp: two sides by day, then one at night when it has lights, else a third side."""
MORNING, NOON, AFTERNOON, DUSK, NIGHT = 3000, 5500, 9000, 13000, 15000
"""The sun shines on the first side in the morning and on the other in the afternoon."""
GLOWS = re.compile(r"lantern|torch|glow|froglight|shroomlight|lamp|campfire|candle|fire|lava|end_rod|beacon|bulb|jack_o")
LARGEST = 100
"""Blocks along any side; more would not all be loaded at once."""
SAVE_EVERY = 5
SHOWN_DATA = re.compile(r"sign|banner|skull|head|decorated_pot|campfire|shelf|lectern")
SHOWN_ENTITIES = re.compile(r"item_frame|painting|armor_stand")
MODS = ("sodium-fabric", "iris-fabric", "continuity")
OPTIONS = {
    "fov": "-0.5", "fullscreen": "false", "overrideWidth": "1920", "overrideHeight": "1080", "pauseOnLostFocus": "false",
    "renderDistance": "14", "simulationDistance": "6", "maxFps": "60", "tutorialStep": "none", "onboardAccessibility": "false",
    "soundCategory_master": "0.0", "narrator": "0", "inactivityFpsLimit": '"minimized"', "bobView": "false", "joinedFirstServer": "true",
}


def photos_of(stamp: Path) -> list[int] | None:
    """How many photos a stamp has and when they were taken, or None without a full set newer than its blocks."""
    last = generated(stamp, f"photo_{COUNT - 1}.webp")
    if not last.is_file() or not generated(stamp, "photo_thumb.webp").is_file():
        return None
    taken = last.stat().st_mtime
    return [COUNT, int(taken)] if taken >= (stamp / "schematic.schem").stat().st_mtime else None


def place_for(category: str, stamp_id: str, share: dict[str, float]) -> str:
    """Where a stamp looks at home: rings hang in the air, boats float, the rest stand on the ground."""
    warm = sum(part for block, part in share.items() if re.search(r"terracotta|red_sand|sandstone|granite", block))
    if category == "rings":
        return ("badlands" if warm > 0.4 else "meadow") + ("" if "cave" in stamp_id else "-air")
    return "water" if category == "boats" else "meadow"


def angles(width: int, length: int, glows: bool, outlined: bool = False) -> list[str]:
    """The camera for each photo as around:up:time, from the side the drawn previews start with.

    `outlined` builds were drawn from the front, so they are shown nearly straight on."""
    if outlined:
        return [f"8:5:{MORNING}", f"222:16:{AFTERNOON}", f"98:5:{NOON}"]
    if min(width, length) < 0.4 * max(width, length):
        front, other = (22, -30) if length < width else (68, 120)
        return [f"{front}:9:{MORNING}", f"{other}:14:{AFTERNOON}", f"{front}:9:{NIGHT}" if glows else f"{180 - front}:9:{NOON}"]
    return [f"42:22:{MORNING}", f"222:24:{AFTERNOON}", f"42:22:{DUSK}" if glows else f"132:20:{NOON}"]


def write_job(stamp: Path, name: str) -> str | None:
    """Write a stamp's blocks for the game to build; returns its line for the job list, or None when it is too large."""
    import nbtlib
    from schem_io import load_schem

    width, height, length, cells, palette = load_schem(stamp / "schematic.schem")
    empty = {i for i, state in palette.items() if re.fullmatch(r"minecraft:(cave_|void_)?air|minecraft:structure_void", state)
             or "item_frame" in state}
    lines = [f"state\t{palette.get(i, 'minecraft:air')}" for i in range(max(palette) + 1)]
    lines = [line if "item_frame" not in line else "state\tminecraft:air" for line in lines]
    counts: dict[str, int] = {}
    low, high = [10**6] * 3, [-1] * 3
    for i, value in enumerate(cells):
        if value in empty:
            continue
        at = (i % width, i // (width * length), i // width % length)
        low, high = [min(a, b) for a, b in zip(low, at)], [max(a, b) for a, b in zip(high, at)]
        lines.append("block\t%d\t%d\t%d\t%d" % (*at, value))
        block = palette[value].split("[")[0]
        counts[block] = counts.get(block, 0) + 1
    size = [b - a + 1 for a, b in zip(low, high)]
    if not counts or max(size) > LARGEST:
        return None
    root = nbtlib.load(stamp / "schematic.schem")
    for item in root.get("BlockEntities", []):
        if SHOWN_DATA.search(str(item.get("Id", ""))):
            data = nbtlib.Compound({k: v for k, v in item.items() if k not in ("Id", "Pos", "id", "x", "y", "z")})
            lines.append("data\t%d\t%d\t%d\t%s" % (*map(int, item["Pos"]), data.snbt()))
    for item in root.get("Entities", []):
        kind = str(item.get("Id") or item.get("id") or "")
        if SHOWN_ENTITIES.search(kind):
            left_out = ("Id", "id", "Pos", "UUID", "TileX", "TileY", "TileZ", "block_pos")
            data = nbtlib.Compound({k: v for k, v in item.items() if k not in left_out})
            lines.append("entity\t%s\t%s\t%s\t%s\t%s" % (*map(float, item["Pos"]), kind, data.snbt()))
    (JOBS / f"{name}.tsv").write_text("\n".join(lines) + "\n", encoding="utf-8")
    total = sum(counts.values())
    place = place_for(stamp.parent.name, stamp.name, {block: n / total for block, n in counts.items()})
    return "\t".join([name, place, *angles(size[0], size[2], any(GLOWS.search(block) for block in counts), stamp.name.startswith("wild-"))])


def java_home() -> str:
    """A Java 25 to run the game with: "javaHome" in stamp.config.json, else JAVA_HOME, else one in ~/.jdks."""
    choices = [stamp_config.load().get("javaHome"), *sorted(map(str, (Path.home() / ".jdks").glob("*25*"))), os.environ.get("JAVA_HOME")]
    for home in filter(None, choices):
        if (Path(home) / "bin").is_dir():
            return str(home)
    raise ValueError('Java 25 was not found. Set "javaHome" in stamp.config.json.')


def fresh_copy(source: Path, target: Path) -> None:
    """Copy a file or folder unless the copy is there already."""
    if source.is_dir():
        shutil.copytree(source, target, dirs_exist_ok=True) if not target.exists() else None
    elif not target.exists() or target.stat().st_mtime < source.stat().st_mtime:
        shutil.copy2(source, target)


def prepare(profile: Path) -> None:
    """Give the photo game the look of a profile: its shader pack and settings, resource packs and drawing mods."""
    for name in ("mods", "config", "shaderpacks", "resourcepacks"):
        (RUN / name).mkdir(parents=True, exist_ok=True)
    mods = [jar for jar in (profile / "mods").glob("*.jar") if jar.name.startswith(MODS)]
    for old in (RUN / "mods").glob("*.jar"):
        if old.name not in {jar.name for jar in mods}:
            old.unlink()
    for jar in mods:
        fresh_copy(jar, RUN / "mods" / jar.name)
    for name in ("iris.properties", "continuity.json", "sodium-options.json"):
        if (profile / "config" / name).is_file():
            shutil.copy2(profile / "config" / name, RUN / "config" / name)
    iris = profile / "config" / "iris.properties"
    shader = re.search(r"^shaderPack=(.+)$", iris.read_text(encoding="utf-8"), re.M) if iris.is_file() else None
    if shader:
        pack = shader[1].strip()
        if (profile / "shaderpacks" / pack).exists():
            fresh_copy(profile / "shaderpacks" / pack, RUN / "shaderpacks" / pack)
        chosen = profile / "shaderpacks" / f"{pack}.txt"
        kept = [line for line in chosen.read_text(encoding="utf-8").splitlines() if not line.startswith("SEASONS=")] if chosen.is_file() else []
        # A winter shader would lay snow over every block's top.
        (RUN / "shaderpacks" / chosen.name).write_text("\n".join([*kept, "SEASONS=2"]) + "\n", encoding="utf-8")
    lines = {}
    for line in (profile / "options.txt").read_text(encoding="utf-8").splitlines():
        key, _, value = line.partition(":")
        if not key.startswith("key_"):
            lines[key] = value
    packs = [pack for pack in json.loads(lines.get("resourcePacks", "[]")) if pack == "vanilla" or pack.startswith(("file/", "continuity:"))]
    packs = [pack for pack in packs if not pack.startswith("file/") or (profile / "resourcepacks" / pack[5:]).exists()]
    for pack in packs:
        if pack.startswith("file/"):
            fresh_copy(profile / "resourcepacks" / pack[5:], RUN / "resourcepacks" / pack[5:])
    lines["resourcePacks"] = json.dumps(packs)
    lines.update(OPTIONS)
    (RUN / "options.txt").write_text("".join(f"{key}:{value}\n" for key, value in lines.items()), encoding="utf-8")


def keep(picture: Path, stamp: Path, index: int) -> None:
    """Save one screenshot as a square picture of the stamp; the first also becomes its thumbnail."""
    from PIL import Image

    with Image.open(picture) as image:
        side = min(image.size)
        left, top = (image.width - side) // 2, (image.height - side) // 2
        square = image.convert("RGB").crop((left, top, left + side, top + side))
    square.resize((SIZE, SIZE), Image.LANCZOS).save(generated(stamp, f"photo_{index}.webp", create=True), "WEBP", quality=88)
    if index:
        return
    square.resize((THUMB, THUMB), Image.LANCZOS).save(generated(stamp, "photo_thumb.webp"), "WEBP", quality=82)
    # The voice mod shows this one in its book, where the stamp is in the game.
    for profile in stamp_config.voice_profiles():
        shown = profile / "schematic-stamp" / stamp.parent.name / stamp.name / "preview_0.png"
        if shown.is_file():
            square.resize((512, 512), Image.LANCZOS).convert("RGBA").save(shown, "PNG")


def update_catalog(stamps: list[Path]) -> None:
    """Tell the viewer about new photos without building its whole catalog again."""
    from stamp_lock import exclusive

    with exclusive(ROOT / "build/import.lock"):
        for catalog in (ROOT / "web/public/catalog.json", DIST / "catalog.json"):
            if not catalog.is_file():
                continue
            data = json.loads(catalog.read_text(encoding="utf8"))
            taken = {(stamp.parent.name, stamp.name): photos_of(stamp) for stamp in stamps}
            changed = False
            for row in data["stamps"]:
                found = taken.get((row["category"], row["id"]))
                if found and row.get("photos") != found:
                    row["photos"], changed = found, True
            if not changed:
                continue
            tmp = catalog.with_suffix(".tmp")
            tmp.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf8")
            swap_in(tmp, catalog)
        if (DIST / "library").is_dir():
            for stamp in stamps:
                for name in ("photo_thumb.webp", *(f"photo_{i}.webp" for i in range(COUNT))):
                    target = DIST / "library" / stamp.parent.name / stamp.name / name
                    if target.parent.is_dir():
                        shutil.copyfile(generated(stamp, name), target)


def swap_in(tmp: Path, target: Path) -> None:
    """Put a finished file in place; when the viewer has the old one open for long, write over it instead."""
    for wait in [0.25] * 8:
        try:
            tmp.replace(target)
            return
        except PermissionError:
            time.sleep(wait)
    target.write_bytes(tmp.read_bytes())
    tmp.unlink()


def say(**status: object) -> None:
    STATE.mkdir(parents=True, exist_ok=True)
    tmp = STATUS.with_suffix(".tmp")
    tmp.write_text(json.dumps({**status, "time": int(time.time())}), encoding="utf-8")
    swap_in(tmp, STATUS)


def wanted(category: str | None, ids: list[str]) -> list[Path]:
    """The stamps asked for: those named, or a whole category."""
    stamps = [path.parent for path in sorted(LIB.glob(f"{category or '*'}/*/schematic.schem")) if not ids or path.parent.name in ids]
    missing = set(ids) - {stamp.name for stamp in stamps}
    if missing:
        raise ValueError(f"Unknown stamps: {', '.join(sorted(missing))}")
    return stamps


def photograph(stamps: list[Path]) -> int:
    """Run the game over these stamps, keeping pictures as they come; returns how many stamps were done."""
    profile = stamp_config.photo_profile()
    if not profile or not (profile / "options.txt").is_file():
        raise ValueError('Set "photoProfile" in stamp.config.json to the game folder whose look to use.')
    java = java_home()
    say(state="starting", done=0, total=len(stamps))
    prepare(profile)
    for folder in (JOBS, SHOTS, RUN / "saves"):
        shutil.rmtree(folder, ignore_errors=True)
    JOBS.mkdir(parents=True)
    todo: dict[str, Path] = {}
    lines = []
    for number, stamp in enumerate(stamps):
        line = write_job(stamp, str(number))
        if line:
            lines.append(line)
            todo[str(number)] = stamp
        else:
            print(f"skip {stamp.name}: empty, or more than {LARGEST} blocks across", flush=True)
    # One place at a time: going to a new one takes longest.
    lines.sort(key=lambda line: line.split("\t")[1])
    (JOBS / "jobs.tsv").write_text("\n".join(lines) + "\n", encoding="utf-8")
    done: list[Path] = []
    unsaved: list[Path] = []
    gradle = str(GAME / ("gradlew.bat" if os.name == "nt" else "gradlew"))
    with (STATE / "photos.log").open("w", encoding="utf-8") as log:
        game = subprocess.Popen([gradle, "runClient", "--console=plain"], cwd=GAME, stdin=subprocess.DEVNULL, stdout=log, stderr=log,
                                env={**os.environ, "JAVA_HOME": java})
        try:
            running = True
            while running:
                time.sleep(1)
                running = game.poll() is None
                for mark in sorted(SHOTS.glob("*.done"), key=lambda path: path.stat().st_mtime):
                    name, _, index = mark.stem.rpartition("-")
                    picture = mark.with_suffix(".png")
                    keep(picture, todo[name], int(index))
                    mark.unlink()
                    picture.unlink()
                    if int(index) == COUNT - 1:
                        done.append(todo[name])
                        unsaved.append(todo[name])
                        print(f"[{len(done)}/{len(todo)}] {todo[name].name}", flush=True)
                        say(state="running", done=len(done), total=len(todo), name=todo[name].name)
                if unsaved and (len(unsaved) >= SAVE_EVERY or not running):
                    update_catalog(unsaved)
                    unsaved = []
        finally:
            # Whatever went wrong here, the game does not keep going by itself.
            if game.poll() is None:
                (JOBS / "stop").touch()
    shutil.rmtree(RUN / "saves", ignore_errors=True)
    return len(done)


def web(request: dict) -> dict:
    """Answer the viewer: how it goes, after starting a run for {"ids": [...]} or stopping one for {"stop": true}."""
    from stamp_lock import exclusive

    profile = stamp_config.photo_profile()
    status: dict = {"state": "idle"}
    if STATUS.is_file():
        status = json.loads(STATUS.read_text(encoding="utf-8"))
    with exclusive(STATE / "lock", wait=False) as free:
        running = free is False
    # A run this young may not have its lock yet.
    young = status["state"] == "starting" and time.time() - status["time"] < 15
    if not running and not young and status["state"] in ("starting", "running"):
        status["state"] = "stopped"
    if request.get("stop"):
        if running and JOBS.is_dir():
            (JOBS / "stop").touch()
    elif request.get("ids") and not running and not young:
        ids = [str(name) for name in request["ids"]]
        say(state="starting", done=0, total=len(ids))
        QUEUE.write_text(json.dumps(ids), encoding="utf-8")
        quiet = {"creationflags": subprocess.CREATE_NO_WINDOW} if os.name == "nt" else {"start_new_session": True}
        subprocess.Popen([sys.executable, str(Path(__file__).resolve()), "--queue"], cwd=ROOT, stdin=subprocess.DEVNULL,
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, env={**os.environ, "PYTHONUTF8": "1"}, **quiet)
        status = {"state": "starting", "done": 0, "total": len(ids)}
    return {**status, "ready": bool(profile and (profile / "options.txt").is_file())}


def main() -> int:
    from stamp_lock import exclusive

    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("ids", nargs="*", help="stamp ids (default: the whole category)")
    parser.add_argument("--category", help="one category folder")
    parser.add_argument("--limit", type=int, help="at most this many")
    parser.add_argument("--again", action="store_true", help="also those that have photos")
    parser.add_argument("--stop", action="store_true", help="stop a run after the stamp it is on")
    parser.add_argument("--web", action="store_true", help=argparse.SUPPRESS)
    parser.add_argument("--queue", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.web:
        STATE.mkdir(parents=True, exist_ok=True)
        print(json.dumps(web(json.loads(sys.stdin.read() or "{}"))))
        return 0
    if args.queue:
        # The viewer asked for exactly these, so ones that have photos are taken again.
        args.ids, args.again = json.loads(QUEUE.read_text(encoding="utf-8")), True
    if args.stop:
        if JOBS.is_dir():
            (JOBS / "stop").touch()
        return 0
    if not args.ids and not args.category:
        parser.error("name some stamps or a --category")
    STATE.mkdir(parents=True, exist_ok=True)
    with exclusive(STATE / "lock", wait=False) as free:
        if free is False:
            print("Photos are already being taken.")
            return 1
        try:
            every = wanted(args.category, args.ids)
            stamps = (every if args.again else [stamp for stamp in every if not photos_of(stamp)])[: args.limit]
            # A run cut short may have left photos the viewer has not heard of.
            update_catalog([stamp for stamp in every if photos_of(stamp)])
            if not stamps:
                print("Every one of these has its photos.")
                say(state="done", done=0, total=0)
                return 0
            count = photograph(stamps)
            stopped = (JOBS / "stop").exists()
            say(state="done" if count or stopped else "failed", done=count, total=len(stamps))
            print(f"Photographed {count} of {len(stamps)}." + ("" if count or stopped else f" See {STATE / 'photos.log'}."))
            return 0 if count or stopped else 1
        except (ValueError, OSError) as error:
            say(state="failed", done=0, total=0, error=str(error))
            print(error)
            return 1


if __name__ == "__main__":
    sys.exit(main())
