"""Pictures of a build start at its front, and go around it."""
from __future__ import annotations

import math
import unittest

from picture_angle import front_side, looks_from


def house(door: tuple[int, int] | None, facing: str = "north", width: int = 5, length: int = 5):
    """A flat floor plan with a door at (x, z)."""
    palette = {0: "minecraft:stone", 1: f"minecraft:oak_door[facing={facing},half=lower]", 2: "minecraft:oak_door[facing=east,half=upper]"}
    cells = [0] * (width * length)
    if door:
        cells[door[1] * width + door[0]] = 1
    return width, length, cells, palette


class FrontSide(unittest.TestCase):
    def test_is_the_side_the_door_is_on(self) -> None:
        self.assertEqual(front_side(*house((2, 0), "south")), 180)
        self.assertEqual(front_side(*house((2, 4), "north")), 0)
        self.assertEqual(front_side(*house((0, 2), "east")), 270)
        self.assertEqual(front_side(*house((4, 2), "west")), 90)

    def test_a_door_opened_from_inside_is_on_the_same_side(self) -> None:
        self.assertEqual(front_side(*house((2, 0), "north")), front_side(*house((2, 0), "south")))

    def test_without_a_door_it_is_the_longer_side(self) -> None:
        self.assertEqual(front_side(*house(None, width=9)), 0)
        self.assertEqual(front_side(*house(None, length=9)), 90)


class LooksFrom(unittest.TestCase):
    def test_starts_at_the_front_and_goes_all_the_way_around(self) -> None:
        for side in (0, 90, 180, 270):
            views = looks_from((10, 10, 10), side)
            front = (math.sin(math.radians(side)), math.cos(math.radians(side)))
            toward = [x * front[0] + z * front[1] for x, _, z in views]
            self.assertEqual(max(toward), toward[0])
            self.assertEqual(min(toward), toward[2])

    def test_a_flat_build_is_seen_from_higher_up(self) -> None:
        self.assertGreater(looks_from((20, 1, 20), 0)[0][1], looks_from((10, 20, 10), 0)[0][1])


if __name__ == "__main__":
    unittest.main()
