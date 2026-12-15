"""Give every circuit stamp correct ports (what each connection point is, which way the signal
flows, and how a wire may join it) and its expected signal behaviour, then copy them into the voice
pack. Run from the repo root: python tools/circuit_ports.py [cubiq folder, default import/cubiq] [game profile to
update as well]."""
import json
import sys
from pathlib import Path

import nbtlib

sys.path.insert(0, "tools")
from schem_io import decode_blockdata, idx_xyz  # noqa: E402
from structure_to_schem import convert  # noqa: E402

SRC = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("import/cubiq")
PROFILE = Path(sys.argv[2]) if len(sys.argv) > 2 else None
LIB = Path("library/redstone")
PACKS = [Path("buildprint-voice/redstone-pack/schematics/redstone")] + ([PROFILE / "schematics/redstone"] if PROFILE else [])
FROM_CUBIQ = " From the Cubiq redstone circuit library; smooth stone added under parts that need a floor."

PORT_TEXT = {
    "lever": ("flip it on or off", "replace"),
    "stone_button": ("press it for a short pulse", "replace"),
    "stone_pressure_plate": ("step on it", "replace"),
    "observer": ("anything changing in front of it starts it", "none"),
    "chest": ("fill it with items; fuller sends a stronger signal", "none"),
    "hopper_in": ("the filter hopper; one extra matching item opens the output for a moment", "none"),
    "daylight_detector": ("inverted daylight sensor: on at night", "none"),
    "sugar_cane": ("the cane growing is what triggers it", "none"),
    "redstone_lamp": ("lights while the output is on", "replace"),
    "redstone_wire": ("the output line; extend it from here", "extend"),
    "sticky_piston": ("extends while the output is on", "beside"),
    "piston": ("extends while the output is on", "beside"),
    "hopper_out": ("sorted items come out here", "none"),
}


def schem_grid(path: Path):
    root = nbtlib.load(path)
    w, h, l = int(root["Width"]), int(root["Height"]), int(root["Length"])
    names = {int(v): str(k) for k, v in root["Palette"].items()}
    arr = decode_blockdata(bytes(root["BlockData"]), w, h, l)

    def at(x, y, z):
        if 0 <= x < w and 0 <= y < h and 0 <= z < l:
            return names[arr[idx_xyz(x, y, z, w, l)]]
        return "minecraft:air"

    cells = {(x, y, z): at(x, y, z) for y in range(h) for z in range(l) for x in range(w)}
    return at, cells


def bare(state: str) -> str:
    return state.split("[", 1)[0].removeprefix("minecraft:")


def facing(state: str):
    if "facing=" in state:
        return state.split("facing=", 1)[1].split(",", 1)[0].rstrip("]")
    return None


OPPOSITE = {"north": "south", "south": "north", "east": "west", "west": "east"}


def attach(state: str):
    """Side of the block a switch is mounted on, which is the block it powers hardest."""
    if "face=" not in state:
        return "down" if "pressure_plate" in state else None
    face = state.split("face=", 1)[1].split(",", 1)[0].rstrip("]")
    return {"floor": "down", "ceiling": "up"}.get(face) or OPPOSITE[facing(state)]


STEP = {"north": (0, 0, -1), "south": (0, 0, 1), "east": (1, 0, 0), "west": (-1, 0, 0)}
TAKES_POWER = ("redstone_wire", "redstone_lamp", "piston", "sticky_piston", "_bulb", "dispenser", "dropper",
               "note_block", "_door", "_trapdoor", "powered_rail", "activator_rail")


def drives(p: dict, cells: dict):
    """What a switch input really powers, so a wire replacing it can end in a repeater pointing there at full
    strength: the block a wall switch hangs on, the one part beside a floor switch that takes its signal, or
    "down" when nothing beside it does and the block underneath carries the signal on. None means several parts
    share it, and plain dust in its spot is the only stand-in."""
    if p["kind"] != "input" or p["join"] != "replace":
        return None
    if p["attach"] not in (None, "down", "up"):
        return p["attach"]
    takers = []
    for side, (dx, dy, dz) in STEP.items():
        near = cells.get((p["x"] + dx, p["y"] + dy, p["z"] + dz), "minecraft:air")
        base = bare(near)
        if any(t in base for t in TAKES_POWER):
            takers.append(side)
        elif base in ("repeater", "comparator") and facing(near) in (OPPOSITE[side],) + (
                () if base == "repeater" else tuple(d for d in STEP if d not in (side, OPPOSITE[side]))):
            takers.append(side)
    if len(takers) == 1:
        return takers[0]
    return "down" if not takers and p["attach"] == "down" else None


def port(name, kind, pos, state):
    block = bare(state)
    key = block if block != "hopper" else ("hopper_in" if kind == "input" else "hopper_out")
    text, join = PORT_TEXT[key]
    x, y, z = pos
    return {"name": name, "kind": kind, "x": x, "y": y, "z": z, "facing": facing(state), "block": block,
            "description": f"{block.replace('_', ' ')}: {text}", "join": join, "attach": attach(state)}


def on_off(value: str, port_block: str) -> str:
    if port_block in ("chest", "daylight_detector", "hopper") and value not in "01":
        return f"at strength {int(value, 16)}"
    if port_block == "chest":
        return f"at strength {int(value, 16)}" if value != "0" else "empty"
    if port_block == "hopper":
        return f"at strength {int(value, 16)}" if value != "0" else "empty"
    return "on" if value != "0" else "off"


def summarize(tests: list, blocks: dict) -> list[str]:
    lines = []
    for t in tests:
        if "truth" in t:
            tr = t["truth"]
            seen = []
            for row in tr["rows"]:
                ins, outs = row.split(":")
                text = ", ".join(f"{n} {on_off(v, blocks.get(n, ''))}" for n, v in zip(tr["in"], ins)) + " → " + \
                    ", ".join(f"{n} {'on' if v != '0' else 'off'}" for n, v in zip(tr["out"], outs))
                if text not in seen:
                    seen.append(text)
            lines.extend(seen)
            continue
        steps = []
        for s in t["steps"]:
            for k, v in s.items():
                if k == "set":
                    steps.append(", ".join(
                        f"fill {n} to strength {b}" if blocks.get(n) in ("chest", "hopper") and b else
                        f"empty {n}" if blocks.get(n) in ("chest", "hopper") else
                        f"turn {n} {'on' if b else 'off'}" for n, b in v.items()))
                elif k == "run":
                    steps.append(f"wait {v} ticks")
                elif k in ("expect",):
                    steps.append("then " + ", ".join(f"{n} is {'on' if b else 'off'}" for n, b in v.items()))
                elif k == "press":
                    steps.append(f"press {v}")
                elif k == "bump":
                    steps.append(f"bump {v}")
                elif k == "mark":
                    steps.append(f"note {v}")
                elif k == "changed":
                    steps.append(", ".join(f"{n} has {'' if b else 'not '}changed" for n, b in v.items()))
                elif k == "count":
                    if "toggles" in v:
                        a, b = v["toggles"]
                        steps.append(f"{v['out']} switches {a}–{b} times in {v['ticks']} ticks")
                    else:
                        a, b = v["on"]
                        steps.append(f"{v['out']} stays off" if b == 0 else
                                     f"{v['out']} is on for {a}–{b} of the next {v['ticks']} ticks")
        text = "; ".join(steps)
        lines.append(text[:1].upper() + text[1:] + ".")
    return lines


def text_block(ports: list, signals: list) -> str:
    ins = [f"{p['name']} ({p['block'].replace('_', ' ')})" for p in ports if p["kind"] == "input"]
    outs = [f"{p['name']} ({p['block'].replace('_', ' ')})" for p in ports if p["kind"] == "output"]
    out = ""
    if ports:
        out += f" Ports: in {', '.join(ins) or 'none'}; out {', '.join(outs) or 'none'}."
    if signals:
        out += " Signals (20 ticks is 1 second): " + " | ".join(signals)
        out += "" if out.endswith(".") else "."
    return out


CHANGED = {
    "hidden_stairs": {
        "desc": "Three sticky pistons in a staircase, each pushing one step block out of the wall. Flip the lever and the "
                "steps slide out; flip it back and they pull into the wall. The dust climbs a stone staircase behind "
                "the pistons. Build the wall flush with the step blocks.",
        "note": " Changed from Cubiq: their dust sat on top of the pistons and pops off when they extend, so it moved behind them.",
    },
    "sugarcane_observer": {
        "desc": "An observer watches the spot where the third sugar cane block grows. As soon as it appears, the observer "
                "pulses and a piston breaks the second block, so the third falls with it; the bottom block keeps growing. "
                "Put hoppers or a water stream below to collect the drops and line up many cells side by side.",
        "note": " Changed from Cubiq: their observer watched the second block level with the piston, and the piston head "
                "going in and out retriggered it forever, so the observer moved up one block.",
        "move": {"G": 1},
        "tests": [{"steps": [
            {"expect": {"Q": 0}}, {"bump": "G"}, {"count": {"out": "Q", "ticks": 40, "on": [1, 12]}}, {"expect": {"Q": 0}},
        ]}],
    },
    "night_light": {
        "tag": {(2, 0, 0): "L2"},
        "tests": [{"truth": {"in": ["D"], "out": ["L1", "L2", "L3"], "rows": ["0:000", "f:111", "0:000"]}}],
        "note": " Changed from Cubiq: the middle lamp is port L2 too, so all three lamps are tested.",
    },
    "item_filter": {
        "tests": [{"steps": [
            {"set": {"F": 1}}, {"run": 30}, {"expect": {"Q": 0}},
            {"set": {"F": 2}}, {"count": {"out": "Q", "ticks": 40, "on": [1, 15]}}, {"expect": {"Q": 0}},
            {"set": {"F": 0}}, {"run": 30}, {"expect": {"Q": 0}},
        ]}],
        "note": " The test reads Q as on while the bottom hopper is unlocked and passing an item.",
    },
}


def cubiq(stamp: dict, folder: Path):
    meta = json.loads((SRC / f"{stamp['circuit']['id']}.json").read_text(encoding="utf-8"))
    change = CHANGED.get(stamp["circuit"]["id"], {})
    tests = change.get("tests") or meta.get("tests") or []
    ins, outs = set(), set()
    for t in tests:
        if "truth" in t:
            ins.update(t["truth"]["in"])
            outs.update(t["truth"]["out"])
        for s in t.get("steps", []):
            ins.update(s.get("set", {}))
            ins.update([s[k] for k in ("press", "bump") if k in s])
            outs.update(s.get("expect", {}))
            outs.update(s.get("changed", {}))
            if "mark" in s:
                outs.add(s["mark"])
            if "count" in s:
                outs.add(s["count"]["out"])
    at, _ = schem_grid(folder / "schematic.schem")
    marked = []
    for y, layer in enumerate(meta["layers"]):
        for z, row in enumerate(layer):
            for x, ch in enumerate(row):
                spec = meta["palette"].get(ch, "")
                name = spec.split("@")[1] if "@" in spec else change.get("tag", {}).get((x, y, z))
                if name:
                    marked.append(((x, y, z), name, spec.split("@")[0].split("[")[0].rstrip("?")))
    _, shift = convert(SRC / f"{stamp['circuit']['id']}.nbt")
    moved = change.get("move", {})
    marked = [((x, y + shift + moved.get(n, 0), z), n, b) for (x, y, z), n, b in marked]
    wrong = [(n, p, at(*p)) for p, n, b in marked if n not in moved and bare(at(*p)) != b]
    assert not wrong, (stamp["circuit"]["id"], wrong)
    ports = []
    for (x, y, z), name, b in marked:
        assert name in ins | outs, (stamp["circuit"]["id"], name)
        state = f"minecraft:{b}" if name in moved else at(x, y, z)
        ports.append(port(name, "input" if name in ins else "output", (x, y, z), state))
    blocks = {p["name"]: p["block"] for p in ports}
    desc = change.get("desc", meta["texts"]["en"]["desc"])
    return ports, summarize(tests, blocks), tests, desc + FROM_CUBIQ + change.get("note", "")


HAND = {
    "redstone-dust-staircase": ({"0:0", "1:1"}, None),
    "redstone-dust-spiral": ({"0:0", "1:1"}, None),
    "redstone-slab-ladder": ({"0:0", "1:1"}, "Q cannot drive A: the ladder only carries a signal up."),
    "redstone-nor-gate": (["00:1", "01:0", "10:0", "11:0"], None),
    "redstone-nand-gate": (["00:1", "01:1", "10:1", "11:0"], None),
    "redstone-comparator-subtract": (["00:0", "10:1", "01:0", "11:0"],
                                     "A gives the back 15, B gives the side 11, so both on leaves 4, too weak to reach Q."),
    "redstone-sticky-piston": (["0:0", "1:1"], None),
    "redstone-slime-platform": (["0:0", "1:1"], None),
}


def hand(stamp: dict, folder: Path):
    rows, note = HAND[stamp["id"]]
    rows = sorted(rows) if isinstance(rows, set) else rows
    _, cells = schem_grid(folder / "schematic.schem")
    levers = sorted((p for p, s in cells.items() if bare(s) == "lever"), key=lambda p: (p[2], p[0]))
    outs = [(p, s) for p, s in cells.items() if bare(s) in ("redstone_lamp", "sticky_piston")]
    assert len(outs) == 1, (stamp["id"], outs)
    names = "AB"
    ports = [port(names[i], "input", p, cells[p]) for i, p in enumerate(levers)]
    out_name = "P" if bare(outs[0][1]) == "sticky_piston" else "Q"
    ports.append(port(out_name, "output", outs[0][0], outs[0][1]))
    tests = [{"truth": {"in": list(names[:len(levers)]), "out": [out_name], "rows": rows}}]
    signals = summarize(tests, {p["name"]: p["block"] for p in ports}) + ([note] if note else [])
    desc = stamp["description"].split(" Ports:", 1)[0]
    return ports, signals, tests, desc


for stamp_path in sorted(LIB.glob("*/stamp.json")):
    stamp = json.loads(stamp_path.read_text(encoding="utf-8"))
    if "circuit" not in stamp.get("tags", []):
        continue
    stamp.setdefault("id", stamp_path.parent.name)
    folder = stamp_path.parent
    if isinstance(stamp.get("circuit"), dict) and stamp["circuit"].get("library") == "cubiq":
        ports, signals, tests, desc = cubiq(stamp, folder)
    else:
        ports, signals, tests, desc = hand(stamp, folder)
        stamp["circuit"] = {"library": "buildprint"}
    _, cells = schem_grid(folder / "schematic.schem")
    for p in ports:
        p["drives"] = drives(p, cells)
    stamp["circuit"].update({"ports": ports, "signals": signals, "tests": tests})
    stamp["description"] = desc + text_block(ports, signals)
    stamp_path.write_text(json.dumps(stamp, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    slug = stamp["nickname"].replace(" ", "-")
    for pack in PACKS:
        comp_path = pack / f"{slug}.component.json"
        if not comp_path.exists():
            continue
        comp = json.loads(comp_path.read_text(encoding="utf-8"))
        comp["ports"] = ports
        comp["signals"] = signals
        comp_path.write_text(json.dumps(comp, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"{stamp['nickname']:18} " + " ".join(f"{p['name']}:{p['kind'][0]}:{p['block']}" for p in ports))
