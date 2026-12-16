"""Tests for circuit test files: finding them, writing them, and the examples (no game needed)."""
from __future__ import annotations

import json
import shutil
import tempfile
import unittest
from pathlib import Path

import circuit_tests as ct
from redstone_lint import lint_stamp

EXAMPLES = ct.EXAMPLES
NAND = EXAMPLES / "redstone-nand-gate"


def circuit(tests: list | None = None) -> dict:
    return {"format": ct.FORMAT, "ports": [{"name": "A", "kind": "input", "x": 0, "y": 0, "z": 0}],
            "tests": [{"steps": [{"run": 1}]}] if tests is None else tests}


class FindTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)

    def test_test_file_sits_beside_its_schematic(self) -> None:
        self.assertEqual(ct.circuit_file(Path("a/door.litematic")), Path("a/door.circuit.json"))
        self.assertEqual(ct.circuit_file(Path("s/schematic.schem")), Path("s/schematic.circuit.json"))

    def test_finds_a_schematic_its_test_file_and_a_folder_of_them(self) -> None:
        (self.root / "door.litematic").write_bytes(b"")
        ct.write_json(self.root / "door.circuit.json", circuit())
        (self.root / "lonely.schem").write_bytes(b"")
        for path in (self.root / "door.litematic", self.root / "door.circuit.json", self.root):
            found = ct.find([path])
            self.assertEqual([(name, p.name) for name, p, _ in found], [("door", "door.litematic")], path)

    def test_stamp_test_file_wins_over_stamp_json(self) -> None:
        stamp = self.root / "redstone-x"
        stamp.mkdir()
        (stamp / "schematic.schem").write_bytes(b"")
        (stamp / "stamp.json").write_text(json.dumps({"circuit": circuit([{"name": "old"}])}), encoding="utf-8")
        self.assertEqual(ct.find([stamp])[0][2]["tests"], [{"name": "old"}])
        ct.write_json(stamp / "schematic.circuit.json", circuit([{"name": "new"}]))
        found = ct.find([self.root])
        self.assertEqual([(name, c["tests"]) for name, _, c in found], [("redstone-x", [{"name": "new"}])])

    def test_one_run_per_test_file_and_unique_ids(self) -> None:
        for folder in ("a", "b"):
            (self.root / folder).mkdir()
            (self.root / folder / "door.schem").write_bytes(b"")
            (self.root / folder / "door.litematic").write_bytes(b"")
            ct.write_json(self.root / folder / "door.circuit.json", circuit())
        found = ct.find([self.root])
        self.assertEqual([(name, p.suffix, p.parent.name) for name, p, _ in found],
                         [("door", ".schem", "a"), ("door-b", ".schem", "b")])

    def test_circuits_without_tests_are_left_out(self) -> None:
        (self.root / "door.schem").write_bytes(b"")
        ct.write_json(self.root / "door.circuit.json", circuit([]))
        self.assertEqual(ct.find([self.root]), [])


class DebugOptionTests(unittest.TestCase):
    def test_watch_takes_a_port_or_a_cell(self) -> None:
        self.assertEqual(ct.parse_watch("Q"), "Q")
        self.assertEqual(ct.parse_watch("3,1,2"), {"name": "3,1,2", "x": 3, "y": 1, "z": 2})
        self.assertEqual(ct.parse_watch("torch=3,1,2"), {"name": "torch", "x": 3, "y": 1, "z": 2})

    def test_break_takes_a_tick_a_condition_or_a_change(self) -> None:
        self.assertEqual(ct.parse_break("120")["at"], 120)
        self.assertEqual(ct.parse_break("Q=1")["when"], {"Q": 1})
        self.assertEqual(ct.parse_break("QA>0&QB=0")["when"], {"QA": ">0", "QB": 0})
        self.assertEqual(ct.parse_break("Q>=8")["when"], {"Q": ">=8"})
        self.assertEqual(ct.parse_break("~D")["changes"], "D")
        self.assertEqual(ct.parse_break("~D#2")["hits"], 2)
        self.assertEqual(ct.parse_break("Q=1#2-4")["hits"], [2, 4])
        with self.assertRaises(SystemExit):
            ct.parse_break("lamp on")

    def test_command_line_debug_adds_to_the_file_and_skips_missing_ports(self) -> None:
        c = {**circuit(), "debug": {"watch": ["A"], "breakpoints": [{"at": 5}]}}
        debug = ct.with_debug(c, trace=True, watch=["A", "Z", "1,2,3"], breaks=["A=1", "Z=1"], logs=["~A"])["debug"]
        self.assertTrue(debug["trace"])
        self.assertEqual(debug["watch"], ["A", "A", {"name": "1,2,3", "x": 1, "y": 2, "z": 3}])
        self.assertEqual([bp.get("when") or bp.get("changes") or bp.get("at") for bp in debug["breakpoints"]], [5, {"A": 1}, "A"])
        self.assertTrue(debug["breakpoints"][-1]["log"])
        self.assertIs(ct.with_debug(c), c)


class ViewerRunTests(unittest.TestCase):
    def test_one_path_runs_with_another_test_file(self) -> None:
        self.assertEqual(ct.schematic_of(NAND), ("redstone-nand-gate", NAND / "schematic.schem"))
        self.assertEqual(ct.schematic_of(NAND / "schematic.circuit.json"), ("redstone-nand-gate", NAND / "schematic.schem"))
        with tempfile.TemporaryDirectory() as tmp:
            (Path(tmp) / "door.litematic").write_bytes(b"")
            (Path(tmp) / "door.circuit.json").write_text("{}", encoding="utf-8")
            self.assertEqual(ct.schematic_of(Path(tmp) / "door.circuit.json"), ("door", Path(tmp) / "door.litematic"))

    def test_only_new_bench_states_need_baking(self) -> None:
        from export_web_assets import missing_bench_states
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            report = out / "report.json"
            report.write_text(json.dumps({"circuits": [{"trace": {"0,0,0": ["1:redstone_lamp[lit=false]", "9:redstone_lamp[lit=true]", "12:air"]}}]}), encoding="utf-8")
            (out / "states.json").write_text(json.dumps({"states": {"minecraft:redstone_lamp[lit=false]": {}}}), encoding="utf-8")
            self.assertEqual(missing_bench_states(out, report), {"minecraft:redstone_lamp[lit=true]"})


class StarterTests(unittest.TestCase):
    def test_finds_levers_and_the_lamp(self) -> None:
        ports = ct.detect_ports(NAND / "schematic.schem")
        self.assertEqual(sorted((p["kind"], p["block"]) for p in ports),
                         [("input", "lever"), ("input", "lever"), ("output", "redstone_lamp")])
        self.assertEqual([p["name"] for p in ports if p["kind"] == "input"], ["IN1", "IN2"])

    def test_starter_turns_inputs_off_and_waits(self) -> None:
        ports = ct.detect_ports(NAND / "schematic.schem")
        self.assertEqual(ct.rest_steps(ports), [{"set": {"IN1": 0, "IN2": 0}}, {"run": ct.REST_TICKS}])
        file = ct.starter(NAND / "schematic.schem", ports)
        self.assertEqual((file["format"], file["schematic"], file["tests"]), (ct.FORMAT, "schematic.schem", []))


class ExampleTests(unittest.TestCase):
    def examples(self) -> list[Path]:
        return sorted(p for p in EXAMPLES.iterdir() if ct.circuit_file(p / "schematic.schem").is_file())

    def test_every_example_is_complete(self) -> None:
        self.assertGreaterEqual(len(self.examples()), 8)
        for example in self.examples():
            data = ct.read_json(ct.circuit_file(example / "schematic.schem"))
            ports = {p["name"] for p in data["ports"]}
            self.assertEqual(data["format"], ct.FORMAT, example.name)
            self.assertTrue(data["tests"], example.name)
            for test in data["tests"]:
                self.assertTrue(test.get("name") and test.get("description"), f"{example.name}: name and describe it")
            for watch in data.get("debug", {}).get("watch", []):
                if isinstance(watch, str):
                    self.assertIn(watch, ports, example.name)
            if (example / "schematic.schem").is_file():
                self.assertNotIn("circuit", ct.read_json(example / "stamp.json"), "tests live in the test file")
                stamp = ct.read_json(example / "stamp.json")
                self.assertTrue(stamp.get("license") == "CC0-1.0" or stamp.get("credit"), f"{example.name}: licence or credit")
                errors = [f for f in lint_stamp(example) if f.level == "error"]
                self.assertEqual(errors, [], example.name)
            else:
                self.assertIn("schematicNote", data, f"{example.name}: say why the schematic is not here")

    def test_examples_never_replace_a_stamp(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            library = Path(tmp)
            mine = library / "redstone" / "redstone-nand-gate"
            mine.mkdir(parents=True)
            (mine / "stamp.json").write_text('{"name": "my own"}', encoding="utf-8")
            ct.cmd_examples([], library=library)
            self.assertEqual((mine / "stamp.json").read_text(encoding="utf-8"), '{"name": "my own"}')
            self.assertFalse((mine / "schematic.circuit.json").exists())
            self.assertTrue((library / "redstone" / "redstone-nor-gate" / "schematic.circuit.json").is_file())
            self.assertTrue((library / "redstone" / "redstone-silver-call" / "schematic.schem").is_file())

    def test_tests_in_stamp_json_are_not_hidden_by_an_example(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            library = Path(tmp)
            stamp = library / "redstone" / "redstone-nand-gate"
            stamp.mkdir(parents=True)
            (stamp / "schematic.schem").write_bytes(b"mine")
            (stamp / "stamp.json").write_text(json.dumps({"circuit": circuit()}), encoding="utf-8")
            ct.cmd_examples(["redstone-nand-gate"], library=library)
            self.assertFalse((stamp / "schematic.circuit.json").exists())

    def test_a_stamp_without_tests_gets_the_example_test_file(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            library = Path(tmp)
            stamp = library / "redstone" / "redstone-silver-call"
            stamp.mkdir(parents=True)
            (stamp / "schematic.schem").write_bytes(b"mine")
            ct.cmd_examples(["redstone-silver-call"], library=library)
            self.assertEqual((stamp / "schematic.schem").read_bytes(), b"mine")
            self.assertTrue((stamp / "schematic.circuit.json").is_file())
            (stamp / "schematic.circuit.json").write_text("{}", encoding="utf-8")
            ct.cmd_examples(["redstone-silver-call"], library=library)
            self.assertEqual((stamp / "schematic.circuit.json").read_text(encoding="utf-8"), "{}")


if __name__ == "__main__":
    unittest.main()
