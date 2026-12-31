"""
Plays builds made in steps through in a real headless Minecraft server.

The first step is placed as drawn. After that only what a player would do is done: the blocks that differ in a step are
broken or placed, and the game does the rest. Whenever everything has come to rest, the world must match the step's
schematic, so a "watch" step that says a piston extends is proven by the piston extending.

    stamp steps [paths...]   layout files, stamp folders, or folders of either (default: examples/steps)
    --wait SECONDS           how long to watch that the animals of a finished build stay where they are drawn
"""
from __future__ import annotations

import json
import subprocess
from pathlib import Path

from circuit_tests import BENCH, WORK, gradle, online_first, read_json
from layout_to_stamp import parse_layout, schem_of, step_stands, step_states
from schem_io import load_schem
from stamp_config import REPO

EXAMPLES = REPO / "examples" / "steps"


def layout_entry(path: Path) -> dict | None:
    """The steps of a layout file, drawn into build/bench."""
    layout = parse_layout(path.read_text(encoding="utf-8"))
    if not layout.steps:
        return None
    folder = WORK / "steps" / path.stem
    folder.mkdir(parents=True, exist_ok=True)
    rows = []
    for number, (step, states, stands) in enumerate(zip(layout.steps, step_states(layout), step_stands(layout)), start=1):
        file = folder / f"{number:02}.schem"
        schem_of(states, layout.header, stands).save(file, gzipped=True)
        rows.append({"title": step.title, "auto": step.auto, "schem": str(file.resolve())})
    return {"id": layout.header.get("id", path.stem), "steps": rows}


def stamp_entry(folder: Path) -> dict | None:
    steps = read_json(folder / "stamp.json").get("steps") if (folder / "stamp.json").is_file() else None
    if not steps:
        return None
    return {"id": folder.name, "steps": [
        {"title": step["title"], "auto": bool(step.get("auto")), "schem": str((folder / step["schem"]).resolve())} for step in steps]}


def find(paths: list[Path]) -> list[dict]:
    found = []
    for path in paths:
        if not path.exists():
            raise SystemExit(f"Not found: {path}")
        if path.is_file():
            entry = layout_entry(path)
        elif (path / "schematic.schem").is_file():
            entry = stamp_entry(path)
        else:
            found += find([p for p in sorted(path.iterdir()) if p.suffix == ".txt" or (p / "schematic.schem").is_file()])
            continue
        if entry:
            found.append(entry)
    return found


def problems(entry: dict) -> list[str]:
    """What can be told without the game: missing files, and steps that are not all one size."""
    missing = [step["schem"] for step in entry["steps"] if not Path(step["schem"]).is_file()]
    if missing:
        return [f"no file {file}" for file in missing]
    sizes = [load_schem(Path(step["schem"]))[:3] for step in entry["steps"]]
    return [f"step {n} is {'x'.join(map(str, size))}, step 1 is {'x'.join(map(str, sizes[0]))}"
            for n, size in enumerate(sizes, start=1) if size != sizes[0]]


def cmd_steps(paths: list[str], wait: int = 0) -> int:
    entries = find([Path(p) for p in paths] or [EXAMPLES])
    if not entries:
        print("No builds with steps found. docs/build-steps.md says how to write one.")
        return 1
    wrong = [f"{entry['id']}: {text}" for entry in entries for text in problems(entry)]
    if wrong:
        print("\n".join(wrong))
        return 1
    WORK.mkdir(parents=True, exist_ok=True)
    manifest, report = WORK / "steps.json", WORK / "steps-report.json"
    report.unlink(missing_ok=True)
    manifest.write_text(json.dumps(entries, indent=1), encoding="utf-8")
    command = [*gradle(), "runBench", f"-PbenchSteps={manifest.resolve()}", f"-PbenchReport={report.resolve()}", f"-PbenchAnimalSeconds={wait}", *online_first()]
    print(f"$ runBench ({len(entries)} builds with steps)", flush=True)
    result = subprocess.run(command, cwd=BENCH, capture_output=True, text=True, encoding="utf-8", errors="replace")
    if not report.is_file():
        raise SystemExit("The bench did not finish:\n" + "\n".join((result.stdout + result.stderr).strip().splitlines()[-30:]))
    runs = read_json(report)["builds"]
    for run in runs:
        print(f"{'FAIL' if run['failures'] else 'PASS'} {run['id']}  ({run['checked']} of {run['steps']} steps compared with the game)")
        for failure in run["failures"]:
            print(f"    {failure}")
    return 1 if any(run["failures"] for run in runs) else 0
