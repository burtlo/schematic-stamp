#!/usr/bin/env python3
"""
What the game's light engine knows about each block state, from tools/block_light.json.

The numbers live in the game's code, not in its data files, so the table is made by asking the game's own classes
(tools/java/BlockLight.java) and kept in the repo. Make it again after a Minecraft update:

  py -3.13 tools/block_light.py

That needs Java 25 and the unobfuscated client jar with its libraries, both of which a launcher or Gradle has downloaded.
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
from functools import cache
from pathlib import Path
from typing import NamedTuple

import stamp_config

TABLE = Path(__file__).with_name("block_light.json")
SOURCE = Path(__file__).parent / "java" / "BlockLight.java"


class Light(NamedTuple):
    glow: int = 0
    """Light given off, 0 to 15."""
    dim: int = 0
    """Light lost passing through: 0 for air and glass, 1 for leaves and water, 15 for solid blocks."""
    dark: int = 0
    """1 when the block darkens the corners beside it."""
    faces: int = 0
    """Quarters of each face that stop light, for slabs, stairs and the like: 4 bits each for down, up, north, south, west, east."""
    bright: int = 0
    """1 when the block is drawn at full brightness wherever it is."""


def parse_state(state: str) -> tuple[str, dict[str, str]]:
    base, _, rest = state.partition("[")
    return base, dict(part.split("=", 1) for part in rest.rstrip("]").split(",") if "=" in part)


@cache
def _table() -> dict[str, list]:
    return json.loads(TABLE.read_text(encoding="utf-8"))["blocks"]


def light_of(state: str) -> Light:
    """A state's light numbers. Settings it leaves out count as the block's usual ones; an unknown block is like air."""
    base, props = parse_state(state)
    rows = _table().get(base)
    if rows is None:
        return Light()
    names, usual, values = rows
    if not names:
        return Light(*values)
    key = ",".join(props.get(name, usual[i]) for i, name in enumerate(names))
    return Light(*values.get(key, values[",".join(usual)]))


def compact(dump: str, usual: dict[str, dict[str, str]]) -> dict[str, list]:
    """Per block: the settings its light depends on, their usual values, and the numbers for each combination."""
    states: dict[str, list[tuple[dict[str, str], tuple[int, ...]]]] = {}
    for line in dump.splitlines():
        state, *numbers = line.split("\t")
        base, props = parse_state(state)
        states.setdefault(base, []).append((props, tuple(map(int, numbers))))
    blocks: dict[str, list] = {}
    for base, found in sorted(states.items()):
        names = list(found[0][0])
        for name in list(names):
            rest = [other for other in names if other != name]
            seen: dict[tuple, tuple] = {}
            if all(seen.setdefault(tuple(props[n] for n in rest), light) == light for props, light in found):
                names = rest
        if not names:
            if found[0][1] != tuple(Light()):
                blocks[base] = [[], [], list(found[0][1])]
            continue
        values = {",".join(props[n] for n in names): list(light) for props, light in found}
        blocks[base] = [names, [usual[base][n] for n in names], values]
    return blocks


def libraries(jar: Path) -> list[str]:
    """The jars the client needs, as the launcher's version file beside it lists them."""
    home = next((p for p in jar.parents if (p / "libraries").is_dir()), None)
    listing = jar.with_suffix(".json")
    if home is None or not listing.is_file():
        raise SystemExit(f"No launcher version file and libraries folder found for {jar}")
    paths = [
        home / "libraries" / library["downloads"]["artifact"]["path"]
        for library in json.loads(listing.read_text(encoding="utf-8"))["libraries"]
        if library.get("downloads", {}).get("artifact", {}).get("path")
    ]
    return [str(path) for path in paths if path.is_file()]


def main() -> None:
    from photos import java_home

    parser = argparse.ArgumentParser(description="Read every block's light numbers from the game.")
    parser.add_argument("--jar", type=Path, default=stamp_config.minecraft_jar())
    args = parser.parse_args()
    java = Path(java_home()) / "bin" / ("java.exe" if os.name == "nt" else "java")
    classpath = os.pathsep.join([str(args.jar), *libraries(args.jar)])
    run = subprocess.run([str(java), "-cp", classpath, str(SOURCE)], capture_output=True, text=True, encoding="utf-8",
                         cwd=stamp_config.REPO / "build")
    states = [line for line in run.stdout.splitlines() if line.startswith(("state\t", "usual\t"))]
    if run.returncode or not states:
        raise SystemExit(f"The game's classes did not run:\n{run.stderr[-3000:] or run.stdout[-3000:]}")
    usual = dict(parse_state(line.split("\t")[1]) for line in states if line.startswith("usual"))
    blocks = compact("\n".join(line.removeprefix("state\t") for line in states if line.startswith("state")), usual)
    rows = ",\n".join(f"    {json.dumps(base)}: {json.dumps(row, separators=(',', ':'))}" for base, row in blocks.items())
    TABLE.write_text(f'{{\n  "game": {json.dumps(args.jar.stem)},\n  "blocks": {{\n{rows}\n  }}\n}}\n', encoding="utf-8")
    print(f"Wrote {TABLE} ({len(blocks)} blocks)")


if __name__ == "__main__":
    main()
