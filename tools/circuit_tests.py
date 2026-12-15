"""
Circuit test files: tests that sit beside a schematic and run it in a real headless Minecraft server.

A schematic `name.schem` or `name.litematic` pairs with `name.circuit.json` in the same folder (a library stamp's is
`schematic.circuit.json`). The schematic stays untouched; the test file holds the ports, the tests and anything
else about how the circuit behaves. See docs/circuit-tests.md for the format.

    stamp test [paths...]          run every circuit test file found under the paths (default: library/redstone)
    stamp circuit new <schematic>  write a starter test file, with ports found from levers, buttons, lamps...
    stamp circuit split            write schematic.circuit.json for each library stamp from its stamp.json
    stamp examples                 copy the example circuits into library/redstone, never replacing a stamp
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

import stamp_config
from schem_io import idx_xyz, load_schem, parse_state

REPO = stamp_config.REPO
LIBRARY = REPO / "library"
EXAMPLES = REPO / "examples" / "redstone"
BENCH = REPO / "buildprint-voice"
WORK = REPO / "build" / "bench"
FORMAT = "stamp-circuit/1"
SCHEMATICS = (".schem", ".litematic")

INPUT_BLOCKS = {
    "lever": "lever: flip it on or off",
    "stone_button": "button: press it",
    "oak_button": "button: press it",
    "stone_pressure_plate": "pressure plate: stand on it",
    "oak_pressure_plate": "pressure plate: stand on it",
    "daylight_detector": "daylight sensor: day or night",
}
OUTPUT_BLOCKS = {
    "redstone_lamp": "redstone lamp: lights while the output is on",
    "piston": "piston: extends while the output is on",
    "sticky_piston": "sticky piston: extends while the output is on",
    "dispenser": "dispenser: fires when powered",
    "dropper": "dropper: drops when powered",
    "note_block": "note block: plays when powered",
}


def circuit_file(schematic: Path) -> Path:
    """The test file that goes with a schematic."""
    return schematic.with_name(schematic.stem + ".circuit.json")


def read_json(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def write_json(path: Path, data: dict) -> None:
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def stamp_circuit(stamp_dir: Path) -> dict | None:
    """A library stamp's circuit: its schematic.circuit.json, else the circuit kept in stamp.json."""
    file = circuit_file(stamp_dir / "schematic.schem")
    if file.is_file():
        return read_json(file)
    stamp = stamp_dir / "stamp.json"
    return read_json(stamp).get("circuit") if stamp.is_file() else None


def find(paths: list[Path]) -> list[tuple[str, Path, dict]]:
    """(id, schematic, circuit) for every schematic under the paths that has tests.

    Each test file is run once: a .schem and a .litematic beside one test file run as the .schem. Ids are unique; a
    name already taken gets its folder's name added (door, door-b), then a number.
    """
    found: list[tuple[str, Path, dict]] = []
    seen: set[Path] = set()
    names: set[str] = set()

    def unique(name: str, schematic: Path) -> str:
        if name in names:
            name = f"{name}-{schematic.parent.parent.name if schematic.name == 'schematic.schem' else schematic.parent.name}"
        base, n = name, 2
        while name in names:
            name, n = f"{base}-{n}", n + 1
        names.add(name)
        return name

    def add(schematic: Path, circuit: dict | None, name: str, tests_key: Path) -> None:
        key = tests_key.resolve()
        if key in seen or not circuit or not circuit.get("tests"):
            return
        seen.add(key)
        found.append((unique(name, schematic), schematic, circuit))

    def visit(path: Path) -> None:
        if path.is_file() and path.suffix.lower() in SCHEMATICS:
            stamp_dir = path.parent if path.name == "schematic.schem" else None
            if not stamp_dir:
                path = next(p for p in (path.with_suffix(s) for s in SCHEMATICS) if p.is_file())
            circuit = stamp_circuit(stamp_dir) if stamp_dir else (read_json(circuit_file(path)) if circuit_file(path).is_file() else None)
            add(path, circuit, stamp_dir.name if stamp_dir else path.stem, stamp_dir or circuit_file(path))
        elif path.is_file() and path.name.endswith(".circuit.json"):
            for suffix in SCHEMATICS:
                schematic = path.with_name(path.name[: -len(".circuit.json")] + suffix)
                if schematic.is_file():
                    visit(schematic)
                    return
            print(f"  no schematic beside {path}")
        elif (path / "schematic.schem").is_file():
            visit(path / "schematic.schem")
        elif path.is_dir():
            for child in sorted(path.iterdir()):
                if child.is_dir() or child.suffix.lower() in SCHEMATICS:
                    visit(child)

    for path in paths:
        if not path.exists():
            raise SystemExit(f"Not found: {path}")
        visit(path)
    return found


def has_tests(stamp_dir: Path) -> bool:
    circuit = stamp_circuit(stamp_dir)
    return bool(circuit and circuit.get("tests"))


def as_schem(schematic: Path, name: str) -> Path:
    """A Sponge v2 copy of the schematic the bench can read (litematics are converted into build/bench)."""
    if schematic.suffix.lower() == ".schem":
        return schematic.resolve()
    from litematic_to_schem import convert

    root, _ = convert(schematic)
    out = WORK / "schems" / f"{name}.schem"
    out.parent.mkdir(parents=True, exist_ok=True)
    root.save(out, gzipped=True)
    return out.resolve()


def gradle() -> list[str]:
    return [str(BENCH / ("gradlew.bat" if os.name == "nt" else "gradlew"))]


def parse_watch(text: str) -> str | dict:
    """--watch: a port name, "x,y,z", or "name=x,y,z"."""
    name, _, where = text.rpartition("=") if "=" in text else ("", "", text)
    parts = where.split(",")
    if len(parts) == 3 and all(p.strip().lstrip("-").isdigit() for p in parts):
        x, y, z = (int(p) for p in parts)
        return {"name": name or f"{x},{y},{z}", "x": x, "y": y, "z": z}
    return text


def parse_break(text: str) -> dict:
    """--break: "120" (a tick), "Q=1" or "Q>=8" (when it starts to hold; several joined by "&"), or "~Q" (every change).

    A trailing "#2" fires on the second hit only, "#2-4" on the second to the fourth.
    """
    text, _, hits = text.partition("#")
    bp: dict = {"name": text}
    if hits:
        low, _, high = hits.partition("-")
        bp["hits"] = [int(low), int(high)] if high else int(low)
    if text.isdigit():
        bp["at"] = int(text)
    elif text.startswith("~"):
        bp["changes"] = text[1:]
    else:
        when = {}
        for part in text.split("&"):
            for op in (">=", "<=", "!=", ">", "<", "="):
                if op in part:
                    port, value = part.split(op, 1)
                    when[port.strip()] = int(value) if op == "=" else op + value.strip()
                    break
            else:
                raise SystemExit(f"--break {text!r}: write a tick (120), a condition (Q=1, Q>=8) or ~Q for every change")
        bp["when"] = when
    return bp


def with_debug(circuit: dict, *, trace: bool = False, watch: list[str] = (), breaks: list[str] = (), logs: list[str] = ()) -> dict:
    """The circuit with extra debug settings from the command line, added to those in its test file."""
    if not (trace or watch or breaks or logs):
        return circuit
    debug = dict(circuit.get("debug", {}))
    if trace:
        debug["trace"] = True
    ports = {p["name"] for p in circuit.get("ports", [])}
    if watch:
        extra = [w for w in (parse_watch(w) for w in watch) if isinstance(w, dict) or w in ports]
        debug["watch"] = [*debug.get("watch", []), *extra]
    known = ports | {w if isinstance(w, str) else w["name"] for w in debug.get("watch", [])}

    def applies(bp: dict) -> bool:
        """A command-line breakpoint applies to the circuits that have every port it names."""
        named = set(bp.get("when", {})) | ({bp["changes"]} if "changes" in bp else set())
        return named <= known

    if breaks or logs:
        extra = [bp for bp in [*(parse_break(b) for b in breaks), *({**parse_break(b), "log": True} for b in logs)] if applies(bp)]
        debug["breakpoints"] = [*debug.get("breakpoints", []), *extra]
    return {**circuit, "debug": debug}


def run_bench(entries: list[tuple[str, Path, dict]], *, wires: bool = False, offline: bool = True, trace: bool = False,
              watch: list[str] = (), breaks: list[str] = (), logs: list[str] = ()) -> dict:
    """Run the entries in the bench and return its report. trace records every block change of every circuit; watch,
    breaks and logs add watches, breakpoints and logpoints (see parse_watch and parse_break)."""
    entries = [(name, path, with_debug(circuit, trace=trace, watch=watch, breaks=breaks, logs=logs))
               for name, path, circuit in entries]
    WORK.mkdir(parents=True, exist_ok=True)
    manifest = WORK / "manifest.json"
    report = WORK / "report.json"
    report.unlink(missing_ok=True)
    manifest.write_text(json.dumps([{"id": name, "schem": str(as_schem(path, name)), "circuit": circuit}
                                    for name, path, circuit in entries], indent=1), encoding="utf-8")
    command = [*gradle(), "runBench", f"-PbenchManifest={manifest.resolve()}", f"-PbenchReport={report.resolve()}"]
    if offline:
        command.append("--offline")
    if wires:
        command.append("-PbenchWires=all")
    print(f"$ {' '.join(command[1:2])} ({len(entries)} circuits)", flush=True)
    result = subprocess.run(command, cwd=BENCH, capture_output=True, text=True, encoding="utf-8", errors="replace")
    if not report.is_file():
        tail = (result.stdout + result.stderr).strip().splitlines()[-30:]
        raise SystemExit("The bench did not finish:\n" + "\n".join(tail))
    return read_json(report)


def print_report(report: dict) -> bool:
    for circuit in report.get("circuits", []):
        print(("PASS " if circuit["passed"] else "FAIL ") + circuit["id"] + f"  ({circuit['ticks']} ticks)")
        failures = circuit.get("failures", [])
        for failure in failures[:5]:
            print(f"    tick {failure['tick']} ({failure.get('test', '')}): {failure['message']}")
        if len(failures) > 5:
            print(f"    ... {len(failures) - 5} more in the report")
        snaps = circuit.get("snapshots", [])
        for snap in snaps[:20]:
            values = " ".join(f"{k}={v}" for k, v in (snap.get("values") or {}).items())
            word = "log  " if snap.get("kind") == "log" else "break"
            print(f"    {word} tick {snap['tick']} ({snap.get('test', '')}): {snap['reason']}" + (f"  [{values}]" if values else ""))
        if len(snaps) > 20:
            print(f"    ... {len(snaps) - 20} more breakpoint hits in the report")
        if circuit.get("watch"):
            for name, changes in circuit["watch"].items():
                shown = ", ".join(c.split(" ")[0] for c in changes[:12])
                print(f"    watch {name}: {shown}" + (" ..." if len(changes) > 12 else ""))
    for skipped in report.get("skipped", []):
        print(f"SKIP {skipped['id']}: {skipped['reason']}")
    print(f"\n{report.get('passed', 0)} passed, {report.get('failed', 0)} failed. Report: {WORK / 'report.json'}")
    return not report.get("failed") and not any("could not" in s["reason"] for s in report.get("skipped", []))


def schematic_of(path: Path) -> tuple[str, Path]:
    """The id and schematic of one stamp folder, schematic or test file."""
    if path.is_dir():
        return path.name, path / "schematic.schem"
    if path.name.endswith(".circuit.json"):
        stem = path.name[: -len(".circuit.json")]
        for suffix in SCHEMATICS:
            if path.with_name(stem + suffix).is_file():
                schematic = path.with_name(stem + suffix)
                return (schematic.parent.name if schematic.name == "schematic.schem" else stem), schematic
        raise SystemExit(f"No schematic beside {path}")
    return (path.parent.name if path.name == "schematic.schem" else path.stem), path


def cmd_test(paths: list[str], wires: bool = False, trace: bool = False, watch: list[str] = (),
             breaks: list[str] = (), logs: list[str] = (), circuit: str | None = None) -> int:
    """Run circuits in the bench. circuit, a test file, replaces the tests of the one path given (the viewer runs
    unsaved edits this way)."""
    if circuit:
        if len(paths) != 1:
            raise SystemExit("--circuit needs exactly one stamp, schematic or test file")
        name, schematic = schematic_of(Path(paths[0]))
        if not schematic.is_file():
            raise SystemExit(f"Not found: {schematic}")
        entries = [(name, schematic, read_json(Path(circuit)))]
    else:
        entries = find([Path(p) for p in paths] or [LIBRARY / "redstone"])
    if not entries:
        print("No circuits with tests found. Write one with: npm run stamp -- circuit new <schematic>")
        return 1
    return 0 if print_report(run_bench(entries, wires=wires, trace=trace, watch=watch, breaks=breaks, logs=logs)) else 1


def detect_ports(schematic: Path) -> list[dict]:
    """Inputs (levers, buttons, plates, daylight sensors) and outputs (lamps, pistons...) found in the schematic."""
    path = as_schem(schematic, schematic.stem) if schematic.suffix.lower() != ".schem" else schematic
    width, height, length, blocks, palette = load_schem(path)
    ports: list[dict] = []
    counts = {"input": 0, "output": 0}
    for y in range(height):
        for z in range(length):
            for x in range(width):
                name, props = parse_state(palette.get(blocks[idx_xyz(x, y, z, width, length)], "minecraft:air"))
                block = name.split(":")[-1]
                kind = "input" if block in INPUT_BLOCKS else "output" if block in OUTPUT_BLOCKS else None
                if not kind:
                    continue
                counts[kind] += 1
                label = ("IN" if kind == "input" else "OUT") + str(counts[kind])
                ports.append({"name": label, "kind": kind, "x": x, "y": y, "z": z, "block": block,
                              "facing": props.get("facing"),
                              "description": (INPUT_BLOCKS if kind == "input" else OUTPUT_BLOCKS)[block]})
    return ports


REST_TICKS = 20


def rest_steps(ports: list[dict]) -> list[dict]:
    """Every input off, then a short wait: the circuit at rest."""
    inputs = [p["name"] for p in ports if p["kind"] == "input" and p.get("block") != "daylight_detector"]
    return ([{"set": {i: 0 for i in inputs}}] if inputs else []) + [{"run": REST_TICKS}]


def record_rest(circuits: list[tuple[str, Path, dict]]) -> None:
    """Runs each circuit at rest in the bench and writes what its outputs then show as its first test, "at rest"."""
    probes = []
    for name, schematic, circuit in circuits:
        if any(p["kind"] == "output" for p in circuit.get("ports", [])):
            probes.append((name, schematic, {**circuit, "tests": [{"name": "record", "steps": rest_steps(circuit["ports"])}]}))
    if not probes:
        return
    report = run_bench(probes)
    states = {c["id"]: c.get("outputs", {}) for c in report.get("circuits", [])}
    for name, _, circuit in circuits:
        outputs = [p["name"] for p in circuit.get("ports", []) if p["kind"] == "output"]
        if name not in states or not outputs:
            continue
        last = {o: int(states[name].get(o, ["0:0"])[-1].split(":")[1]) for o in outputs}
        circuit["tests"] = [{"name": "at rest", "recorded": True,
                             "steps": rest_steps(circuit["ports"]) + [{"expect": last}]}] + [
            t for t in circuit.get("tests", []) if t.get("name") != "at rest"]


def starter(schematic: Path, ports: list[dict], name: str | None = None) -> dict:
    """A first test file: the ports found in the schematic; record_rest adds the "at rest" test."""
    return {
        "format": FORMAT,
        "name": name or schematic.stem.replace("-", " ").replace("_", " "),
        "schematic": schematic.name,
        "description": "",
        "ports": ports,
        "signals": [],
        "tests": [],
        "todo": "Rename the ports, check the recorded \"at rest\" test, and add tests for what the circuit should do.",
    }


def cmd_new(schematic: str, force: bool = False, record: bool = True) -> int:
    path = Path(schematic)
    if not path.is_file() or path.suffix.lower() not in SCHEMATICS:
        raise SystemExit(f"Give a .schem or .litematic file: {schematic}")
    out = circuit_file(path)
    if out.exists() and not force:
        raise SystemExit(f"{out} already exists (pass --force to replace it)")
    ports = detect_ports(path)
    circuit = starter(path, ports)
    if record:
        record_rest([(path.stem, path, circuit)])
    write_json(out, circuit)
    print(f"Wrote {out} with {len(ports)} ports and {len(circuit['tests'])} recorded tests.")
    print(f"Edit the tests, then run: npm run stamp -- test {out}")
    return 0


def from_stamp(stamp_dir: Path) -> dict | None:
    """A circuit test file made from what a library stamp's stamp.json already knows."""
    stamp = read_json(stamp_dir / "stamp.json")
    circuit = stamp.get("circuit")
    if not circuit:
        return None
    out = {"format": FORMAT, "name": stamp.get("name", stamp_dir.name), "schematic": "schematic.schem",
           "description": stamp.get("description", ""),
           "source": {k: stamp[k] for k in ("author", "source") if stamp.get(k)}}
    out.update({k: v for k, v in circuit.items() if k not in ("library", "id")})
    if not out.get("tests"):
        out["tests"] = []
        out["todo"] = "Check the recorded \"at rest\" test and add tests for what the circuit should do."
    return out


def cmd_split(category: str, force: bool = False, library: Path | None = None, record: bool = True) -> int:
    """Writes a test file beside every stamp in a library category; existing test files are kept unless forced."""
    folder = (library or LIBRARY) / category
    written: list[tuple[str, Path, dict]] = []
    kept = 0
    for stamp_dir in sorted(p for p in folder.iterdir() if (p / "stamp.json").is_file()):
        schematic = stamp_dir / "schematic.schem"
        if not schematic.is_file():
            continue
        if circuit_file(schematic).exists() and not force:
            kept += 1
            continue
        circuit = from_stamp(stamp_dir)
        if circuit is None:
            circuit = starter(schematic, detect_ports(schematic), read_json(stamp_dir / "stamp.json").get("name"))
            circuit["schematic"] = "schematic.schem"
        written.append((stamp_dir.name, schematic, circuit))
    starters = [entry for entry in written if not entry[2].get("tests")]
    if record and starters:
        record_rest(starters)
    for _, schematic, circuit in written:
        write_json(circuit_file(schematic), circuit)
    print(f"{len(written)} test files written ({len(starters)} starters with a recorded \"at rest\" test), {kept} kept")
    return 0


def cmd_examples(ids: list[str], list_only: bool = False, library: Path | None = None) -> int:
    """Copy examples into library/redstone. Nothing already there is replaced.

    An example becomes a new stamp. If a stamp of that id is already in the library, it is kept; when it has no tests
    at all (no test file, and none in its stamp.json), the example's test file is added beside its schematic. A tests-only example (no schematic) only does that.
    """
    target = (library or LIBRARY) / "redstone"
    examples = sorted(p for p in EXAMPLES.iterdir() if circuit_file(p / "schematic.schem").is_file())
    if list_only:
        for example in examples:
            circuit = read_json(circuit_file(example / "schematic.schem"))
            kind = "schematic + tests" if (example / "schematic.schem").is_file() else "tests only"
            here = "  (in your library)" if (target / example.name).exists() else ""
            print(f"  {example.name:34} {kind:18} {len(circuit.get('tests', []))} tests{here}")
            if circuit.get("schematicNote"):
                print(f"      {circuit['schematicNote']}")
        return 0
    copied = added = kept = 0
    target.mkdir(parents=True, exist_ok=True)
    for example in examples:
        if ids and example.name not in ids:
            continue
        dest = target / example.name
        tests = circuit_file(example / "schematic.schem")
        if dest.exists():
            kept += 1
            if (dest / "schematic.schem").is_file() and not circuit_file(dest / "schematic.schem").exists() and not has_tests(dest):
                shutil.copyfile(tests, circuit_file(dest / "schematic.schem"))
                added += 1
                print(f"  kept your {dest.name} and added the example's test file to it")
            else:
                print(f"  kept {dest.name}: already in the library")
            continue
        if not (example / "schematic.schem").is_file():
            print(f"  {example.name}: tests only; get the schematic first (stamp examples --list says how)")
            continue
        shutil.copytree(example, dest)
        copied += 1
    print(f"{copied} examples copied and {added} test files added in {target}; {kept} stamps left as they were.")
    if copied:
        print("Run: npm run stamp -- build --category redstone")
    return 0


if __name__ == "__main__":
    sys.exit(cmd_test(sys.argv[1:]))
