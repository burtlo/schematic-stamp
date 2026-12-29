"""Give the game a copy of a stamp, where the BuildPrint Voice mod lists it at once: "show me rings"."""
from __future__ import annotations

import os
import re
import shutil
from pathlib import Path

import numpy as np

from schem_io import load_schem

AIR = {"minecraft:air", "minecraft:cave_air", "minecraft:void_air", "minecraft:structure_void"}
NAMES = Path("config/buildprintvoice-catalog.tsv")


def spoken(name: str) -> str:
    """A name as the voice mod compares it: lower case letters and numbers with single spaces."""
    return re.sub(r"[^a-z0-9]+", " ", name.lower()).strip()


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


def copy_to_games(stamp: Path, picture: Path, name: str, profiles: list[Path]) -> str:
    """Put a stamp in these game folders, with its picture and a name to say; returns that name.

    What is there already stays: a build with the same file name or spoken name gives this one a number.
    """
    category = stamp.parent.name
    for profile in profiles:
        if not (profile / "schematics").is_dir():
            raise ValueError(f"There is no schematics folder in {profile}.")
    names = {profile: (profile / NAMES).read_bytes().decode("utf-8") if (profile / NAMES).is_file() else "" for profile in profiles}
    rows = [line.split("\t") for text in names.values() for line in text.splitlines() if line.count("\t") == 5]
    # A category's own name opens the whole category.
    used = {spoken(row[2]) for row in rows} | {spoken(category), spoken(category).removesuffix("s")}
    say = free(spoken(name) or spoken(stamp.name), used.__contains__)
    files = {row[0].lower() for row in rows}
    stem = free(stamp.name, lambda stem: f"{category}/{stem}.schem".lower() in files
                or any((profile / "schematics" / category / f"{stem}.schem").exists() for profile in profiles)).replace(" ", "-")
    x, y, z = anchor(stamp / "schematic.schem")
    for profile in profiles:
        drawn = profile / "schematic-stamp" / category / stem
        drawn.mkdir(parents=True, exist_ok=True)
        if picture.is_file():
            shutil.copyfile(picture, drawn / "preview_0.png")
        build = profile / "schematics" / category / f"{stem}.schem"
        build.parent.mkdir(exist_ok=True)
        shutil.copyfile(stamp / "schematic.schem", build)
        text = names[profile]
        text += ("" if not text or text.endswith("\n") else "\n") + f"{category}/{stem}.schem\t{category}\t{say}\t{x}\t{y}\t{z}\n"
        listed = profile / NAMES
        listed.parent.mkdir(exist_ok=True)
        # The game may be reading the list, so it changes in one go.
        fresh = listed.with_name(listed.name + ".tmp")
        fresh.write_bytes(text.encode("utf-8"))
        os.replace(fresh, listed)
    return say
