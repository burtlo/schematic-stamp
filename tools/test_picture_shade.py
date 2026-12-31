"""Shade in the drawn pictures falls where blocks close a spot in, and nowhere else."""
from __future__ import annotations

import unittest

import numpy as np

from picture_shade import LIFT, shade


class Shade(unittest.TestCase):
    def setUp(self) -> None:
        self.solid = np.zeros((11, 11, 11))
        self.solid[:, 0, :] = 1  # a floor

    def on_floor(self, x: float, z: float) -> float:
        return float(shade(self.solid, np.array([[x, 1.0, z]]), np.array([[0.0, 1.0, 0.0]]))[0])

    def test_an_open_floor_stays_as_bright_as_it_was(self) -> None:
        self.assertAlmostEqual(self.on_floor(5.5, 5.5) * LIFT, 1.05, delta=0.1)

    def test_it_is_darker_at_the_foot_of_a_wall_than_away_from_it(self) -> None:
        self.solid[8:, :, :] = 1
        self.assertLess(self.on_floor(7.9, 5.5), 0.85 * self.on_floor(3.5, 5.5))

    def test_it_is_darker_under_a_roof(self) -> None:
        open_floor = self.on_floor(5.5, 5.5)
        self.solid[2:9, 4, 2:9] = 1
        self.assertLess(self.on_floor(5.5, 5.5), open_floor)

    def test_nothing_goes_black(self) -> None:
        self.assertGreater(float(shade(np.ones((5, 5, 5)), np.array([[2.5, 2.5, 2.5]]), np.array([[0.0, 1.0, 0.0]]))[0]), 0.15)


if __name__ == "__main__":
    unittest.main()
