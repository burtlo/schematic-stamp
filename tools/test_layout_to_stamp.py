#!/usr/bin/env python3
"""Unit tests for layout_to_stamp."""
from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from layout_to_stamp import build, parse_layout, save_steps, step_states
from schem_io import idx_xyz, load_schem

LAYOUT = """
# comment
name: Test
category: redstone
id: redstone-test
legend:
  D minecraft:dropper[facing=east,triggered=false]
  C minecraft:comparator[facing=west,mode=compare,powered=false]
  ~ minecraft:redstone_wire
layer 0:
  DC~
layer 2:
  .D
"""

STEPS = """
name: Test
category: details
id: steps-test
legend:
  W minecraft:stone
  P minecraft:piston[extended=false,facing=north]
  E minecraft:piston[extended=true,facing=north]
step: Wall
layer 1:
  WW
step: Piston
note: Mind: it moves
layer 0:
  P
watch: It extends
layer 0:
  E
step: Clear
layer 0:
  .
"""


class StepTests(unittest.TestCase):
    def test_layers_carry_over_and_every_step_is_one_size(self) -> None:
        wall, piston, extended, clear = step_states(parse_layout(STEPS))
        self.assertEqual({s.shape for s in (wall, piston, extended, clear)}, {(2, 1, 2)})
        self.assertTrue(all((s[1] == "minecraft:stone").all() for s in (wall, piston, extended, clear)))
        self.assertEqual(piston[0, 0, 0], "minecraft:piston[extended=false,facing=north]")
        self.assertEqual(clear[0, 0, 0], "minecraft:air")

    def test_saved_steps_end_with_the_stamp_itself(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            rows = save_steps(parse_layout(STEPS), Path(tmp))
            files = sorted(p.name for p in (Path(tmp) / "steps").iterdir())
        self.assertEqual(files, ["01.schem", "02.schem", "03.schem"])
        self.assertEqual(rows[1], {"title": "Piston", "schem": "steps/02.schem", "note": "Mind: it moves"})
        self.assertEqual(rows[2], {"title": "It extends", "schem": "steps/03.schem", "auto": True})
        self.assertEqual(rows[3]["schem"], "schematic.schem")

    def test_mistakes_are_reported(self) -> None:
        for text, message in [
            (STEPS + "step: Again\n", "changes nothing"),
            (STEPS.replace("step: Wall", "watch: Wall"), "first step"),
            (STEPS.replace("note:", "tip:"), "note:"),
            (STEPS.replace("step: Wall", "step:"), "title"),
        ]:
            with self.subTest(message), self.assertRaisesRegex(ValueError, message):
                step_states(parse_layout(text))


class LayoutTests(unittest.TestCase):
    def test_header_legend_and_layers(self) -> None:
        layout = parse_layout(LAYOUT)
        self.assertEqual(layout.header["id"], "redstone-test")
        self.assertEqual(layout.legend["~"], "minecraft:redstone_wire")
        self.assertEqual(sorted(layout.layers), [0, 2])

    def test_build_places_blocks_wires_and_block_entities(self) -> None:
        schem = build(parse_layout(LAYOUT))
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "t.schem"
            schem.save(out, gzipped=True)
            w, h, l, arr, names = load_schem(out)
        self.assertEqual((w, h, l), (3, 3, 1))
        self.assertEqual(names[arr[idx_xyz(1, 2, 0, w, l)]], "minecraft:dropper[facing=east,triggered=false]")
        self.assertEqual(names[arr[idx_xyz(0, 1, 0, w, l)]], "minecraft:air")
        self.assertEqual(
            names[arr[idx_xyz(2, 0, 0, w, l)]],
            "minecraft:redstone_wire[east=side,north=none,power=0,south=none,west=side]",
        )
        ids = sorted(str(e["Id"]) for e in schem["BlockEntities"])
        self.assertEqual(ids, ["minecraft:comparator", "minecraft:dropper", "minecraft:dropper"])

    def test_books_go_into_the_slots_drawn_as_taken(self) -> None:
        shelf = "minecraft:chiseled_bookshelf[facing=south," + ",".join(f"slot_{i}_occupied={str(i in (1, 4)).lower()}" for i in range(6)) + "]"
        (entity,) = build(parse_layout(f"name: x\nlegend:\n  X {shelf}\nlayer 0:\n  X\n"))["BlockEntities"]
        self.assertEqual([(int(item["Slot"]), str(item["id"])) for item in entity["Items"]], [(1, "minecraft:book"), (4, "minecraft:book")])


    def test_unknown_character_is_reported(self) -> None:
        with self.assertRaises(ValueError):
            build(parse_layout("legend:\nlayer 0:\n  X\n"))


if __name__ == "__main__":
    unittest.main()
