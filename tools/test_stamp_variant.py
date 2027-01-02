#!/usr/bin/env python3
"""Unit tests for stamp_variant."""
from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

import nbtlib
import numpy as np

from litematic_to_schem import build_schem
from mc_block_models import MinecraftAssets
from redstone_lint import lint_stamp
from schem_io import DEFAULT_JAR, idx_xyz, load_schem
from solid_blocks import is_swap_target, solid_blocks
from stamp_variant import Furniture, Layers, make_variant, save_swapped

needs_jar = unittest.skipUnless(DEFAULT_JAR.is_file(), "needs the Minecraft client jar")


class MakeVariantTests(unittest.TestCase):
    def test_crop_and_swap_keep_block_entities_in_range(self) -> None:
        names = ["minecraft:air", "minecraft:stone", "minecraft:shulker_box[facing=up]"]
        vol = np.zeros((1, 1, 4), dtype=np.int64)
        vol[0, 0, 1] = 2
        vol[0, 0, 2] = 1
        vol[0, 0, 3] = 2
        entities = nbtlib.List[nbtlib.Compound](
            [
                nbtlib.Compound({"Id": nbtlib.String("minecraft:shulker_box"), "Pos": nbtlib.IntArray([1, 0, 0]),
                                 "Items": nbtlib.List[nbtlib.Compound]()}),
                nbtlib.Compound({"Id": nbtlib.String("minecraft:shulker_box"), "Pos": nbtlib.IntArray([3, 0, 0])}),
            ]
        )
        src = build_schem(vol, names, entities, data_version=4556, name="t", author="", created_by="test")
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "src.schem"
            src.save(path, gzipped=True)
            out = make_variant(path, (1, 0, 0, 2, 0, 0), [("minecraft:shulker_box", "minecraft:barrel[facing=up,open=false]")])
            out_path = Path(tmp) / "out.schem"
            out.save(out_path, gzipped=True)
            w, _h, l, arr, palette = load_schem(out_path)

        self.assertEqual((w, l), (2, 1))
        self.assertEqual(palette[arr[idx_xyz(0, 0, 0, w, l)]], "minecraft:barrel[facing=up,open=false]")
        self.assertEqual(palette[arr[idx_xyz(1, 0, 0, w, l)]], "minecraft:stone")
        self.assertEqual(len(out["BlockEntities"]), 1)
        entity = out["BlockEntities"][0]
        self.assertEqual(str(entity["Id"]), "minecraft:barrel")
        self.assertEqual(list(entity["Pos"]), [0, 0, 0])
        self.assertNotIn("Items", entity)


class SaveSwappedTests(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.source = Path(tmp.name) / "redstone" / "lamp"
        self.source.mkdir(parents=True)
        names = ["minecraft:air", "minecraft:smooth_stone", "minecraft:lever[face=floor,facing=north,powered=false]", "minecraft:hopper[enabled=true,facing=down]"]
        vol = np.array([[[1, 1, 3]], [[2, 0, 0]]], dtype=np.int64)
        entities = nbtlib.List[nbtlib.Compound]([nbtlib.Compound({"Id": nbtlib.String("minecraft:hopper"), "Pos": nbtlib.IntArray([2, 0, 0])})])
        root = build_schem(vol, names, entities, data_version=4556, name="Lamp", author="Someone", created_by="test")
        root["Entities"] = nbtlib.List[nbtlib.Compound]([nbtlib.Compound({"Id": nbtlib.String("minecraft:item_frame"),
                                                                             "Pos": nbtlib.List[nbtlib.Double]([1.5, 1.0, 0.5])})])
        root.save(self.source / "schematic.schem", gzipped=True)
        (self.source / "stamp.json").write_text(json.dumps({
            "id": "lamp", "category": "redstone", "name": "Lamp", "author": "Someone", "nickname": "lamp", "setup": ["Flip it"],
        }), encoding="utf-8")
        (self.source / "schematic.circuit.json").write_text(json.dumps({"name": "Lamp", "tests": [1]}), encoding="utf-8")

    @needs_jar
    def test_saves_the_listed_cells_and_keeps_everything_else(self) -> None:
        out = save_swapped(self.source, [("minecraft:gray_concrete", [0])], "Lamp (Gray Concrete)", DEFAULT_JAR)
        self.assertEqual(out.name, "lamp--gray-concrete")
        w, h, l, arr, names = load_schem(out / "schematic.schem")
        self.assertEqual([names[i].split("[")[0] for i in arr[:3]],
                         ["minecraft:gray_concrete", "minecraft:smooth_stone", "minecraft:hopper"])
        root = nbtlib.load(out / "schematic.schem")
        self.assertEqual((len(root["BlockEntities"]), len(root["Entities"])), (1, 1))
        stamp = json.loads((out / "stamp.json").read_text(encoding="utf-8"))
        self.assertEqual((stamp["madeFrom"], stamp["author"], stamp["setup"]), ("lamp", "Someone", ["Flip it"]))
        self.assertNotIn("nickname", stamp)
        self.assertEqual(json.loads((out / "schematic.circuit.json").read_text(encoding="utf-8"))["tests"], [1])
        rows = json.loads((out / "materials.json").read_text(encoding="utf-8"))["items"]
        self.assertIn(("minecraft:gray_concrete", 1, "power"), [(r["id"], r["count"], r.get("role")) for r in rows])

    @needs_jar
    def test_a_saved_copy_can_be_swapped_again_and_never_overwrites(self) -> None:
        gold = save_swapped(self.source, [("minecraft:gold_block", [0, 1])], "Gold", DEFAULT_JAR)
        again = save_swapped(gold, [("minecraft:oak_log[axis=x]", [0])], "Oak", DEFAULT_JAR)
        self.assertEqual(again.name, "lamp--oak-log")
        self.assertEqual(save_swapped(self.source, [("minecraft:gold_block", [0])], "Gold", DEFAULT_JAR).name, "lamp--gold-block-2")

    @needs_jar
    def test_any_block_can_go_anywhere_but_loses_contents_and_tests(self) -> None:
        out = save_swapped(self.source, [("minecraft:barrel[facing=north,open=false]", [2]), ("minecraft:glass", [0])], "Barrel", DEFAULT_JAR)
        _, _, _, arr, names = load_schem(out / "schematic.schem")
        self.assertEqual([names[i].split("[")[0] for i in arr[:3]], ["minecraft:glass", "minecraft:smooth_stone", "minecraft:barrel"])
        self.assertEqual(len(nbtlib.load(out / "schematic.schem")["BlockEntities"]), 0)
        self.assertEqual(json.loads((out / "schematic.circuit.json").read_text(encoding="utf-8"))["tests"], [])

    @needs_jar
    def test_a_changed_circuit_no_longer_says_it_was_tested(self) -> None:
        on = [("minecraft:lever[face=floor,facing=north,powered=true]", [3])]
        said = lambda out: [json.loads((out / file).read_text(encoding="utf-8")).get("description") for file in ("stamp.json", "schematic.circuit.json")]
        for file, text in (("stamp.json", "Lights up. Checked in game on the redstone bench: 320 items, all exact. Ports: in A."), ("schematic.circuit.json", "Lights up. Proved on the redstone bench.")):
            path = self.source / file
            path.write_text(json.dumps({**json.loads(path.read_text(encoding="utf-8")), "description": text}), encoding="utf-8")
        # A swap that keeps it working keeps what is said of it.
        self.assertIn("Proved on the redstone bench.", said(save_swapped(self.source, [("minecraft:gray_concrete", [0])], "Gray", DEFAULT_JAR))[1])
        out = save_swapped(self.source, on, "On", DEFAULT_JAR)
        self.assertEqual(said(out), ["Changed from Lamp and not tested since. Lights up. Ports: in A.", "Changed from Lamp and not tested since. Lights up."])
        # A copy of a copy says so once.
        again = save_swapped(out, [("minecraft:lever[face=floor,facing=north,powered=false]", [3])], "Off", DEFAULT_JAR)
        self.assertEqual(said(again)[1], "Changed from On and not tested since. Lights up.")
        # Only circuits are ever tested.
        (self.source / "schematic.circuit.json").unlink()
        self.assertIn("Lights up. Checked", json.loads((save_swapped(self.source, on, "House", DEFAULT_JAR) / "stamp.json").read_text(encoding="utf-8"))["description"])

    def piece(self) -> Path:
        """Two wide and one deep: a chest to the south, a sign's worth of nothing, and a frame and a stand on it."""
        source = self.source.parent / "corner"
        source.mkdir()
        names = ["minecraft:air", "minecraft:oak_planks", "minecraft:chest[facing=south,type=single,waterlogged=false]", "minecraft:oak_stairs[facing=east,half=bottom,shape=straight,waterlogged=false]"]
        vol = np.array([[[1, 1]], [[2, 3]], [[0, 0]]], dtype=np.int64)
        items = nbtlib.List[nbtlib.Compound]([nbtlib.Compound({"Slot": nbtlib.Byte(0), "id": nbtlib.String("minecraft:bread"), "count": nbtlib.Int(3)})])
        root = build_schem(vol, names, nbtlib.List[nbtlib.Compound]([nbtlib.Compound({"Id": nbtlib.String("minecraft:chest"), "Pos": nbtlib.IntArray([0, 1, 0]), "Items": items})]),
                           data_version=4556, name="Corner", author="", created_by="test")
        spot = lambda *v: nbtlib.List[nbtlib.Double](v)
        root["Entities"] = nbtlib.List[nbtlib.Compound]([
            nbtlib.Compound({"Id": nbtlib.String("minecraft:armor_stand"), "Pos": spot(1.5, 2.0, 0.5), "Rotation": nbtlib.List[nbtlib.Float]([0.0, 0.0])}),
            nbtlib.Compound({"Id": nbtlib.String("minecraft:item_frame"), "Pos": spot(0.5, 2.03, 0.5), "Facing": nbtlib.Byte(1), "block_pos": nbtlib.IntArray([0, 2, 0])}),
            nbtlib.Compound({"Id": nbtlib.String("minecraft:item_frame"), "Pos": spot(1.5, 2.5, 0.03), "Facing": nbtlib.Byte(3), "block_pos": nbtlib.IntArray([1, 2, 0])}),
        ])
        root.save(source / "schematic.schem", gzipped=True)
        return source

    def room(self) -> Path:
        source = self.source.parent / "room"
        source.mkdir()
        vol = np.zeros((4, 4, 3), dtype=np.int64)
        vol[0] = 1
        build_schem(vol, ["minecraft:air", "minecraft:stone"], nbtlib.List[nbtlib.Compound](), data_version=4556, name="Room", author="", created_by="test").save(source / "schematic.schem", gzipped=True)
        (source / "stamp.json").write_text(json.dumps({"id": "room", "category": "redstone", "name": "Room"}), encoding="utf-8")
        return source

    def test_puts_furniture_in_turned_with_all_it_holds(self) -> None:
        # West after one turn: the chest is at the north end, the stairs to its south.
        blocks = [("minecraft:chest[facing=west,type=single,waterlogged=false]", [2]), ("minecraft:oak_stairs[facing=south,half=bottom,shape=straight,waterlogged=false]", [3])]
        out = save_swapped(self.room(), [], "Furnished", DEFAULT_JAR, None, [Furniture(self.piece(), 1, (2, 0, 1), blocks)])
        self.assertEqual(out.name, "room--furnished")
        w, h, l, arr, names = load_schem(out / "schematic.schem")
        at = lambda x, y, z: names[arr[idx_xyz(x, y, z, w, l)]].split("[")[0].removeprefix("minecraft:")
        self.assertEqual([at(2, 1, 1), at(2, 1, 2), at(2, 0, 1), at(1, 1, 1)], ["chest", "oak_stairs", "stone", "air"])
        root = nbtlib.load(out / "schematic.schem")
        self.assertEqual([(list(map(int, e["Pos"])), str(e["Items"][0]["id"])) for e in root["BlockEntities"]], [([2, 1, 1], "minecraft:bread")])
        stand, flat, hung = root["Entities"]
        self.assertEqual(([float(v) for v in stand["Pos"]], float(stand["Rotation"][0])), ([2.5, 2.0, 2.5], 90.0))
        self.assertEqual((int(flat["Facing"]), int(flat["ItemRotation"]), list(map(int, flat["block_pos"]))), (1, 2, [2, 2, 1]))
        self.assertEqual((int(hung["Facing"]), list(map(int, hung["block_pos"]))), (4, [2, 2, 2]))
        self.assertAlmostEqual(float(hung["Pos"][0]), 2.97)
        rows = {r["id"]: r["count"] for r in json.loads((out / "materials.json").read_text(encoding="utf-8"))["items"]}
        self.assertEqual((rows["minecraft:chest"], rows["minecraft:oak_stairs"], rows["minecraft:item_frame"]), (1, 1, 2))

    def test_refuses_furniture_that_is_something_else_or_sticks_out(self) -> None:
        room, corner = self.room(), self.piece()
        chest = "minecraft:chest[facing=south,type=single,waterlogged=false]"
        for offset, state in (((0, 0, 0), "minecraft:tnt[unstable=false]"), ((3, 0, 0), chest)):
            with self.assertRaises(ValueError):
                save_swapped(room, [], "No", DEFAULT_JAR, None, [Furniture(corner, 0, offset, [(state, [2])])])
        self.assertEqual([p.name for p in room.parent.glob("room--*")], [])

    @needs_jar
    def test_a_block_set_differently_keeps_its_contents_but_not_the_tests(self) -> None:
        out = save_swapped(self.source, [("minecraft:lever[face=floor,facing=north,powered=true]", [3])], "On", DEFAULT_JAR)
        _, _, _, arr, names = load_schem(out / "schematic.schem")
        self.assertEqual(names[arr[3]], "minecraft:lever[face=floor,facing=north,powered=true]")
        self.assertEqual(len(nbtlib.load(out / "schematic.schem")["BlockEntities"]), 1)
        self.assertEqual(json.loads((out / "schematic.circuit.json").read_text(encoding="utf-8"))["tests"], [])

    def test_refuses_cells_outside_the_build_and_states_that_do_not_exist(self) -> None:
        for swaps in ([("minecraft:stone", [99])], [("minecraft:oak_slab[type=sideways]", [0])], [("minecraft:oak_stairs[power=3]", [0])],
                      [("minecraft:barrier", [0])], [("minecraft:oak_door[half=lower]", [0])], [("minecraft:stone", [4])], [("../x", [0])], []):
            with self.subTest(swaps=swaps), self.assertRaises(ValueError):
                save_swapped(self.source, swaps, "No", DEFAULT_JAR)
        self.assertEqual([p.name for p in self.source.parent.iterdir()], ["lamp"])


class SaveLayersTests(unittest.TestCase):
    """A 5×4×3 build with an empty border along x: stone floor, a hopper with a clock, a gap, and a lamp and lever on top."""

    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.source = Path(tmp.name) / "redstone" / "tower"
        self.source.mkdir(parents=True)
        names = ["minecraft:air", "minecraft:smooth_stone", "minecraft:hopper[enabled=true,facing=down]",
                 "minecraft:redstone_lamp[lit=false]", "minecraft:lever[face=floor,facing=north,powered=false]", "minecraft:sugar_cane[age=0]"]
        vol = np.zeros((4, 3, 5), dtype=np.int64)
        vol[0, :, 1:4] = 1
        vol[1, 1, 2] = 2
        vol[1, 1, 3] = 5
        vol[2, 1, 1] = 1
        vol[2, 1, 2] = 3
        vol[3, 1, 1] = 4
        hopper = nbtlib.Compound({"Id": nbtlib.String("minecraft:hopper"), "Pos": nbtlib.IntArray([2, 1, 1]),
                                  "Items": nbtlib.List[nbtlib.Compound]([nbtlib.Compound({"id": nbtlib.String("minecraft:clock")})])})
        root = build_schem(vol, names, nbtlib.List[nbtlib.Compound]([hopper]), data_version=4556, name="Tower", author="Someone", created_by="test")
        root["Entities"] = nbtlib.List[nbtlib.Compound]([self.frame(2, 1, 2), self.frame(2, 2, 2)])
        self.root = root
        root.save(self.source / "schematic.schem", gzipped=True)
        ports = [self.port("A", "input", "lever", 1, 3, 1, drives="down"), self.port("H", "input", "hopper", 2, 1, 1),
                 self.port("K", "input", "sugar_cane", 3, 2, 1), self.port("Q", "output", "redstone_lamp", 2, 2, 1)]
        tests = [{"truth": {"in": ["A"], "out": ["Q"], "rows": ["0:0", "1:1"]}}]
        circuit = {"library": "own", "ports": ports, "signals": ["A on → Q on"], "tests": tests}
        self.write("stamp.json", {
            "id": "tower", "category": "redstone", "name": "Tower", "author": "Someone", "source": "https://example.com",
            "description": "A tower. Ports: in A (lever); out Q (redstone lamp).", "setup": ["Fill it"], "facts": [["Speed", "Fast"]],
            "blockNotes": [{"x": 2, "y": 1, "z": 1, "note": "One clock"}, {"x": 2, "y": 2, "z": 2, "note": "On the frame"},
                           {"x": 1, "y": 0, "z": 0, "note": "Corner"}], "circuit": circuit})
        self.write("schematic.circuit.json", {"format": "stamp-circuit/1", "name": "Tower", "description": "A tower.", **circuit, "debug": {"watch": ["Q"]}})

    @staticmethod
    def frame(x: int, y: int, z: int) -> nbtlib.Compound:
        return nbtlib.Compound({"Id": nbtlib.String("minecraft:item_frame"), "block_pos": nbtlib.IntArray([x, y, z]),
                                "Pos": nbtlib.List[nbtlib.Double]([x + 0.5, y + 0.5, z + 0.03])})

    @staticmethod
    def port(name: str, kind: str, block: str, x: int, y: int, z: int, **more) -> dict:
        return {"name": name, "kind": kind, "x": x, "y": y, "z": z, "block": block, **more}

    def write(self, name: str, data: dict) -> None:
        (self.source / name).write_text(json.dumps(data), encoding="utf-8")

    def save(self, axis: str, *shown: int, swaps=()) -> Path:
        return save_swapped(self.source, list(swaps), "Part", DEFAULT_JAR, Layers(axis, list(shown)))

    @staticmethod
    def blocks(stamp: Path) -> tuple[tuple[int, int, int], dict[tuple[int, int, int], str]]:
        w, h, l, arr, names = load_schem(stamp / "schematic.schem")
        cells = {(x, y, z): names[arr[idx_xyz(x, y, z, w, l)]].split("[")[0].removeprefix("minecraft:")
                 for y in range(h) for z in range(l) for x in range(w)}
        return (w, h, l), {pos: name for pos, name in cells.items() if name != "air"}

    @staticmethod
    def read(stamp: Path, name: str) -> dict:
        return json.loads((stamp / name).read_text(encoding="utf-8"))

    def port_errors(self, stamp: Path) -> list[str]:
        return [f.line() for f in lint_stamp(stamp) if f.code.startswith(("port", "test"))]

    def test_keeps_only_the_shown_layers_and_moves_everything_with_the_crop(self) -> None:
        self.assertEqual(self.port_errors(self.source), [])
        before = {f.name: f.read_bytes() for f in self.source.iterdir()}
        out = self.save("y", 1, 2)
        self.assertEqual(out.name, "tower--layers")
        size, blocks = self.blocks(out)
        self.assertEqual(size, (3, 2, 2))
        self.assertEqual(blocks, {(1, 0, 0): "hopper", (2, 0, 0): "sugar_cane", (0, 1, 0): "smooth_stone", (1, 1, 0): "redstone_lamp",
                                  (1, 0, 1): "item_frame", (1, 1, 1): "item_frame"})
        root = nbtlib.load(out / "schematic.schem")
        self.assertEqual([[int(v) for v in e["Pos"]] for e in root["BlockEntities"]], [[1, 0, 0]])
        self.assertEqual(str(root["BlockEntities"][0]["Items"][0]["id"]), "minecraft:clock")
        self.assertEqual([[int(v) for v in e["block_pos"]] for e in root["Entities"]], [[1, 0, 1], [1, 1, 1]])
        self.assertAlmostEqual(float(root["Entities"][0]["Pos"][2]), 1.03)
        self.assertEqual([int(v) for v in root["Offset"]], [0, 0, 0])

        stamp = self.read(out, "stamp.json")
        self.assertEqual((stamp["name"], stamp["madeFrom"], stamp["author"], stamp["source"], stamp["setup"]),
                         ("Part", "tower", "Someone", "https://example.com", ["Fill it"]))
        self.assertEqual(stamp["description"], "Layers Y 1–2 of Tower. A tower.")
        self.assertNotIn("facts", stamp)
        self.assertEqual([(n["note"], n["x"], n["y"], n["z"]) for n in stamp["blockNotes"]], [("One clock", 1, 0, 0), ("On the frame", 1, 1, 1)])
        for circuit in (stamp["circuit"], self.read(out, "schematic.circuit.json")):
            self.assertEqual([(p["name"], p["x"], p["y"], p["z"]) for p in circuit["ports"]], [("H", 1, 0, 0), ("K", 2, 1, 0), ("Q", 1, 1, 0)])
            self.assertEqual((circuit["tests"], circuit["signals"], "debug" in circuit), ([], [], False))
        self.assertEqual(self.port_errors(out), [])
        rows = {row["id"]: row["count"] for row in self.read(out, "materials.json")["items"]}
        self.assertEqual(rows, {"minecraft:hopper": 1, "minecraft:sugar_cane": 1, "minecraft:smooth_stone": 1, "minecraft:redstone_lamp": 1, "minecraft:item_frame": 2})
        self.assertEqual({f.name: f.read_bytes() for f in self.source.iterdir()}, before)

    def test_a_hidden_gap_stays_as_air_so_the_build_keeps_its_shape(self) -> None:
        size, blocks = self.blocks(self.save("y", 0, 3))
        self.assertEqual(size, (3, 4, 3))
        self.assertEqual({y for _, y, _ in blocks}, {0, 3})

    def test_cuts_along_x_and_z(self) -> None:
        size, blocks = self.blocks(self.save("x", 0, 1))
        self.assertEqual((size, set(blocks.values())), ((1, 4, 3), {"smooth_stone", "lever"}))
        size, blocks = self.blocks(self.save("z", 1))
        self.assertEqual((size, len(blocks)), ((3, 4, 1), 8))

    def test_a_plant_port_goes_with_the_plant_below_it(self) -> None:
        out = self.save("y", 2, 3)
        self.assertEqual([p["name"] for p in self.read(out, "stamp.json")["circuit"]["ports"]], ["A", "Q"])
        self.assertIsNone(self.read(out, "stamp.json")["circuit"]["ports"][0]["drives"])
        self.assertEqual(self.port_errors(out), [])

    def test_no_circuit_is_left_when_no_port_is(self) -> None:
        out = self.save("y", 0)
        self.assertNotIn("circuit", self.read(out, "stamp.json"))
        self.assertFalse((out / "schematic.circuit.json").exists())

    def test_hiding_only_empty_layers_keeps_the_tests(self) -> None:
        out = self.save("x", 1, 2, 3)
        circuit = self.read(out, "schematic.circuit.json")
        self.assertEqual((len(circuit["tests"]), circuit["signals"], circuit["ports"][0]["drives"]), (1, ["A on → Q on"], "down"))
        self.assertEqual(self.read(out, "stamp.json")["facts"], [["Speed", "Fast"]])
        self.assertEqual(self.port_errors(out), [])

    @needs_jar
    def test_swaps_and_layers_together(self) -> None:
        floor = 1  # (1, 0, 0), in a hidden layer
        out = self.save("y", 2, swaps=[("minecraft:gold_block", [floor]), ("minecraft:gray_concrete", [2 * 15 + 1 * 5 + 1])])
        self.assertEqual(out.name, "tower--gray-concrete-layers")
        self.assertEqual(set(self.blocks(out)[1].values()), {"gray_concrete", "redstone_lamp", "item_frame"})
        self.assertIn(("minecraft:gray_concrete", 1), [(r["id"], r["count"]) for r in self.read(out, "materials.json")["items"]])

    def test_a_copy_of_layers_does_not_count_the_gray_showcase_floor(self) -> None:
        self.root["Palette"] = nbtlib.Compound({k.replace("smooth_stone", "gray_concrete"): v for k, v in self.root["Palette"].items()})
        self.root.save(self.source / "schematic.schem", gzipped=True)
        again = save_swapped(self.save("y", 0, 1, 2), [], "Again", DEFAULT_JAR, Layers("y", [0, 1]))
        self.assertEqual(again.name, "tower--layers-2")
        for stamp in (self.source.parent / "tower--layers", again):
            self.assertNotIn("minecraft:gray_concrete", [r["id"] for r in self.read(stamp, "materials.json")["items"]])

    def test_a_paste_point_and_biomes_follow_the_crop(self) -> None:
        self.root["Offset"] = nbtlib.IntArray([-2, 0, -1])
        self.root["BiomeData"] = nbtlib.ByteArray(list(range(15)))
        self.root.save(self.source / "schematic.schem", gzipped=True)
        root = nbtlib.load(self.save("y", 3) / "schematic.schem")
        self.assertEqual([int(v) for v in root["Offset"]], [-1, 3, 0])
        self.assertEqual([int(v) for v in root["BiomeData"]], [6])

    def test_refuses_all_none_empty_and_unknown_layers(self) -> None:
        for axis, shown in (("y", [0, 1, 2, 3]), ("y", []), ("x", [0, 4]), ("y", [9]), ("y", [-1]), ("w", [0])):
            with self.subTest(axis=axis, shown=shown), self.assertRaises(ValueError):
                self.save(axis, *shown)
        self.assertEqual([p.name for p in self.source.parent.iterdir()], ["tower"])


@unittest.skipUnless(DEFAULT_JAR.is_file(), "Minecraft jar not installed")
class SolidBlockListTests(unittest.TestCase):
    def test_offers_building_blocks_and_nothing_that_falls_powers_or_does_not_conduct(self) -> None:
        assets = MinecraftAssets(DEFAULT_JAR)
        self.addCleanup(assets.close)
        solids = {state: (name, plain) for state, name, plain in solid_blocks(assets)}
        self.assertEqual(solids["minecraft:smooth_stone"], ("Smooth Stone", 1))
        self.assertEqual(solids["minecraft:gold_block"][1], 0)
        self.assertIn("minecraft:oak_log[axis=y]", solids)
        self.assertGreater(sum("concrete" in state for state in solids), 15)
        self.assertTrue(all(is_swap_target(state) for state in solids))
        bases = {state.split("[")[0].removeprefix("minecraft:") for state in solids}
        self.assertFalse(bases & {"sand", "gravel", "cyan_concrete_powder", "redstone_block", "target", "observer", "tnt",
                                  "glowstone", "sea_lantern", "copper_grate", "copper_bulb", "slime_block", "glass", "furnace"})


if __name__ == "__main__":
    unittest.main()
