"""Soft shade for the drawn pictures: darker where blocks meet, under eaves and in recesses.

Without it a build in colors of one brightness is a single flat patch: nothing tells its roof from its walls.
"""
from __future__ import annotations

import numpy as np

# How far from a face it is looked at, how wide around that, and how much a spot walled in on all sides loses.
NEAR = (0.5, 1, 0.55)
WIDE = (2.5, 2, 0.5)
# An open face loses about a quarter to the blocks around it: brighter by more than that, so that it is as bright as it was.
LIFT = 1.42


def _spread(solid: np.ndarray, reach: int) -> np.ndarray:
    """How full the cube of blocks around each block is, from 0 to 1."""
    out = solid
    for axis in range(3):
        out = sum(np.roll(out, step, axis) for step in range(-reach, reach + 1)) / (2 * reach + 1)
    return out


def _at(field: np.ndarray, points: np.ndarray) -> np.ndarray:
    """The field at points between the middles of its blocks."""
    low = np.floor(points).astype(int)
    part = points - low
    total = np.zeros(len(points), dtype="f4")
    for corner in np.ndindex(2, 2, 2):
        at = low + corner
        inside = np.all((at >= 0) & (at < field.shape), axis=1)
        weight = np.prod(np.where(corner, part, 1 - part), axis=1)
        total[inside] += (weight[inside] * field[tuple(at[inside].T)]).astype("f4")
    return total


def shade(solid: np.ndarray, corners: np.ndarray, normals: np.ndarray) -> np.ndarray:
    """What is left of the light at each corner of a face, from 0 to 1. `solid` is 1 where a full block is, by x, y and z."""
    room = NEAR[1] + WIDE[1] + 3
    padded = np.pad(solid.astype("f4"), room)
    light = np.ones(len(corners), dtype="f4")
    for away, reach, loss in (NEAR, WIDE):
        # An open face already has half of its surroundings filled by what it is a face of, less so further away.
        filled = _at(_spread(padded, reach), corners + normals * away + room - 0.5)
        light *= 1 - loss * np.clip(filled / 0.75, 0, 1)
    return light
