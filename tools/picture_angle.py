"""Where the drawn pictures of a build look from: its front first, then a quarter turn on for each of the others.

Headings are in degrees around the build: 0 looks at its south side, 90 at its east side.
"""
from __future__ import annotations

import math

from schem_io import parse_state

VIEWS = 4
# A little to the side of straight on: the front is what you see, and the wall beside it still gives depth.
TURN = 32
# Looking down on it, in degrees. A flat build is seen from higher up, where there is more of it to see.
DOWN, DOWN_FLAT = 22, 38
# A long lens, from far away: the near corner does not swell, and upright walls stay upright.
LENS = 18.0
# Changing where pictures look from redraws them all: count this up.
VERSION = 2


def front_side(width: int, length: int, cells, palette: dict[int, str]) -> int:
    """The side with the front door, the door nearest the outside. Without a door, the longer of south and east."""
    doors = {}
    for number, state in palette.items():
        base, props = parse_state(state)
        if base.endswith("_door") and props.get("half") == "lower":
            doors[number] = props.get("facing", "north")
    furthest, side = 0.0, 0 if width >= length else 90
    if doors:
        for i, number in enumerate(cells):
            if number not in doors:
                continue
            x, z = (i % width + 0.5) * 2 / width - 1, (i // width % length + 0.5) * 2 / length - 1
            # A door stands across the way it faces, so it opens outward on that line, on the side it is on.
            across = doors[number] in ("east", "west")
            out = x if across else z
            if abs(out) > furthest:
                furthest, side = abs(out), (90 if out > 0 else 270) if across else (0 if out > 0 else 180)
    return side


def looks_from(size: tuple[int, int, int], side: int) -> list[tuple[float, float, float]]:
    """For each picture, the direction from the build to the camera as x, y and z."""
    width, height, length = size
    flat = min(1.0, max(0.0, (0.5 - height / max(width, length)) / 0.4))
    down = math.radians(DOWN + (DOWN_FLAT - DOWN) * flat)
    # South and north turn to the east, east and west to the south: the side pictures were always drawn from.
    first = side + (TURN if side in (0, 270) else -TURN)
    around = [math.radians(first + 360 / VIEWS * n) for n in range(VIEWS)]
    return [(math.sin(a) * math.cos(down), math.sin(down), math.cos(a) * math.cos(down)) for a in around]
