"""Give the game a copy of a stamp, where the BuildPrint Voice mod lists it at once: "show me rings"."""
from __future__ import annotations

import json
import os
import re
import shutil
from pathlib import Path

import numpy as np

from schem_io import load_schem

AIR = {"minecraft:air", "minecraft:cave_air", "minecraft:void_air", "minecraft:structure_void"}
NAMES = Path("config/buildprintvoice-catalog.tsv")


UNITS = ("zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen "
         "seventeen eighteen nineteen").split()
TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split()


def spoken(name: str) -> str:
    """A name as the voice mod compares it: lower case letters and numbers with single spaces. The mod hears every
    number as digits, so "Two-way Door 04" is "2 way door 4", and a 2x3 door is said "2 by 3"."""
    name = re.sub(r"(\d)x(?=\d)", r"\1 by ", name.lower())
    said: list[str] = []
    tens = False
    for word in re.sub(r"[^a-z0-9]+", " ", name).split():
        if tens and word in UNITS[1:10]:
            said[-1] = str(int(said[-1]) + UNITS.index(word))
        elif word in UNITS:
            said.append(str(UNITS.index(word)))
        elif word in TENS:
            said.append(str(10 * TENS.index(word) + 20))
        else:
            said.append(str(int(word)) if word.isdigit() and len(word) < 5 else word)
        tens = word in TENS
    return " ".join(said)


def anchor(schem: Path) -> tuple[int, int, int]:
    """The middle of the build's lowest layer, which goes where the player looks."""
    width, height, length, cells, palette = load_schem(schem)
    empty = [i for i, state in palette.items() if state.split("[")[0] in AIR]
    filled = np.nonzero(~np.isin(np.asarray(cells).reshape(height, length, width), empty))
    if not filled[0].size:
        raise ValueError("There are no blocks in this stamp.")
    y, z, x = ((int(axis.min()), int(axis.max())) for axis in filled)
    return (x[0] + x[1]) // 2, y[0], (z[0] + z[1]) // 2


def free(wanted: str, taken) -> str:
    """`wanted`, or it with the first number that nothing else has: "portal ring 2"."""
    number, name = 1, wanted
    while taken(name):
        number += 1
        name = f"{wanted} {number}"
    return name


def said_as(rows: list[list[str]], file: str) -> str | None:
    """The name the voice mod already knows this file by."""
    return next((row[2] for row in rows if row[0].lower() == file.lower()), None)


def older_files(library: Path) -> dict[str, str]:
    """The stamps a game had under another file name before the book did, from library/game_files.json:
    {"redstone/bubble-elevator": "redstone/blue-lift.schem"}."""
    listed = library / "game_files.json"
    return json.loads(listed.read_text(encoding="utf-8")) if listed.is_file() else {}


def game_file(category: str, stamp: str, older: dict[str, str]) -> str:
    """Where a game keeps a stamp, below its schematics folder."""
    return older.get(f"{category}/{stamp}") or f"{category}/{stamp}.schem"


def component_file(pack: Path, stamp: str, older: str) -> Path:
    """The wiring notes beside a circuit in a game folder or redstone pack, which may still have its older name."""
    path = pack / f"{stamp}.component.json"
    return path if path.is_file() else pack / f"{older}.component.json"


def put_in_games(stamp: Path, picture: Path, name: str, profiles: list[Path]) -> dict:
    """Make sure a stamp is in these game folders under its own file name: {"say": its spoken name, "added": how many
    folders lacked it}. A name it had there before, or has in another folder, is kept. What is there already stays."""
    rows = {profile: listed_rows(profile) for profile in profiles}
    file = game_file(stamp.parent.name, stamp.name, older_files(stamp.parent.parent))
    known = next(filter(None, (said_as(listed, file) for listed in rows.values())), None)
    missing = [profile for profile in profiles if not (profile / "schematics" / file).is_file()]
    if not missing:
        return {"say": known or spoken(name), "added": 0}
    if known is None:
        return {"say": copy_to_games(stamp, picture, name, missing), "added": len(missing)}
    for profile in missing:
        if not (profile / "schematics").is_dir():
            raise ValueError(f"There is no schematics folder in {profile}.")
    for profile in missing:
        copy_files(stamp, picture, Path(file).stem, profile)
        if said_as(rows[profile], file) is None:
            add_row(profile, f"{file}\t{stamp.parent.name}\t{known}\t" + "\t".join(map(str, anchor(stamp / "schematic.schem"))))
    return {"say": known, "added": len(missing)}


def listed_rows(profile: Path) -> list[list[str]]:
    """What the voice mod's list in a game folder says: file, category, name and the block it is placed by."""
    path = profile / NAMES
    text = path.read_bytes().decode("utf-8") if path.is_file() else ""
    return [line.split("\t") for line in text.splitlines() if line.count("\t") == 5]


def copy_files(stamp: Path, picture: Path, stem: str, profile: Path) -> None:
    category = stamp.parent.name
    drawn = profile / "schematic-stamp" / category / stem
    drawn.mkdir(parents=True, exist_ok=True)
    if picture.is_file():
        shutil.copyfile(picture, drawn / "preview_0.png")
    build = profile / "schematics" / category / f"{stem}.schem"
    build.parent.mkdir(exist_ok=True)
    shutil.copyfile(stamp / "schematic.schem", build)


def add_row(profile: Path, row: str) -> None:
    listed = profile / NAMES
    text = listed.read_bytes().decode("utf-8") if listed.is_file() else ""
    text += ("" if not text or text.endswith("\n") else "\n") + row + "\n"
    listed.parent.mkdir(exist_ok=True)
    # The game may be reading the list, so it changes in one go.
    fresh = listed.with_name(listed.name + ".tmp")
    fresh.write_bytes(text.encode("utf-8"))
    os.replace(fresh, listed)


def copy_to_games(stamp: Path, picture: Path, name: str, profiles: list[Path]) -> str:
    """Put a stamp in these game folders, with its picture and a name to say; returns that name.

    What is there already stays: a build with the same file name or spoken name gives this one a number.
    """
    category = stamp.parent.name
    for profile in profiles:
        if not (profile / "schematics").is_dir():
            raise ValueError(f"There is no schematics folder in {profile}.")
    rows = [row for profile in profiles for row in listed_rows(profile)]
    # A category's own name opens the whole category.
    used = {spoken(row[2]) for row in rows} | {spoken(category), spoken(category).removesuffix("s")}
    say = free(spoken(name) or spoken(stamp.name), used.__contains__)
    files = {row[0].lower() for row in rows}
    stem = free(stamp.name, lambda stem: f"{category}/{stem}.schem".lower() in files
                or any((profile / "schematics" / category / f"{stem}.schem").exists() for profile in profiles)).replace(" ", "-")
    x, y, z = anchor(stamp / "schematic.schem")
    for profile in profiles:
        copy_files(stamp, picture, stem, profile)
        add_row(profile, f"{category}/{stem}.schem\t{category}\t{say}\t{x}\t{y}\t{z}")
    return say
