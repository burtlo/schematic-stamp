"""Silver call bank: brewers in a row, wired to one block of sculk call bays in front of them.

The brewers are the plain button brewer (redstone-brewing-tower-button) side by side with no gap and no sculk parts of
their own. In front of the middle one stands a single bank of call bays: wool tubes two blocks apart, each with a stone
button one block above the floor and, at the top, a calibrated sculk sensor tuned to 10 (a button press), every sensor
on the same level. Each sensor powers the stone under it; a repeater through the tube's back wall takes that out to a
redstone line along the front of the row, which ends in a repeater into the block behind its brewer's counter button,
so a call does exactly what a counter press does. Wool walls keep each press in its own tube; the back wall's repeater
holes are the only way in from the brewers' side, so this traces every line from the brewers' noisy parts (counter
buttons, potion chests, top dispensers) to every sensor and adds the fewest wool blocks that cut the ones that get
through. Run from the repo root: python tools/silver_call_bank.py [count]"""
import copy
from brewer_setup import SETUP, block_notes
import json
import shutil
import sys
from pathlib import Path

import nbtlib

sys.path.insert(0, str(Path(__file__).resolve().parent))
from schem_io import decode_blockdata, generated, materials_for_schem  # noqa: E402

SRC = Path("library/redstone/redstone-brewing-tower-button")
COUNT = int(sys.argv[1]) if len(sys.argv) > 1 else 3
OUT = Path(f"library/redstone/redstone-silver-call-bank-{COUNT}")
AIR = "minecraft:air"
WOOL = "minecraft:white_wool"
STONE = "minecraft:smooth_stone"
NAMES = "123456789"
BAYS = "ABCDEFGHI"
FREQUENCY = 10
CALL_BLOCK = (2, 12, 11)
WIRE_Y, WIRE_Z = 12, 13
WALL_Z, TUBE_Z, FRONT_Z = 14, 15, 16
SENSOR_Y = 13
SOURCES = {"K": (2, 12, 10), "N": (3, 10, 9), "D": (3, 4, 7)}
SIGNAL_PARTS = ("redstone_wire", "repeater", "comparator", "redstone_torch", "redstone_wall_torch", "lever", "button",
                "observer", "sculk_sensor", "redstone_block", "daylight_detector", "pressure_plate", "target", "lectern")


def encode(values) -> list[int]:
    out = []
    for v in values:
        while True:
            byte = v & 0x7F
            v >>= 7
            out.append(byte | (0x80 if v else 0))
            if not v:
                break
    return [b - 256 if b > 127 else b for b in out]


def lectern_book(page, pages=15):
    """A book and quill whose open page N makes a comparator read signal N."""
    return nbtlib.Compound({
        "id": nbtlib.String("minecraft:writable_book"), "count": nbtlib.Int(1),
        "components": nbtlib.Compound({"minecraft:writable_book_content": nbtlib.Compound({
            "pages": nbtlib.List[nbtlib.Compound]([nbtlib.Compound({"raw": nbtlib.String(f"Frequency {i + 1}")})
                                                   for i in range(pages)]),
        })}),
    })


def samples(a, b, steps=4000):
    """How many of `steps` evenly spaced points on the line between block centres a and b fall in each cell."""
    out: dict[tuple[int, int, int], int] = {}
    for k in range(steps + 1):
        t = k / steps
        p = tuple(int((u + 0.5 + (v - u) * t) // 1) for u, v in zip(a, b))
        out[p] = out.get(p, 0) + 1
    return out


def solid_cells(a, b, share=0.3):
    """Cells the line between a and b runs through for at least `share` of a block. The game blocks a vibration when
    the line touches any wool at all (it nudges the line by 1e-5 only), so 0.05 is a safe test for wool already in the
    way, and 0.3 a safe choice for where to add some."""
    length = sum((u - v) ** 2 for u, v in zip(a, b)) ** 0.5
    return {p for p, n in samples(a, b).items() if n >= share * 4000 / length}


root = nbtlib.load(SRC / "schematic.schem")
w, h, l = int(root["Width"]), int(root["Height"]), int(root["Length"])
palette = {int(v): str(k) for k, v in root["Palette"].items()}
data = decode_blockdata(bytes(root["BlockData"]), w, h, l)
one = {(x, y, z): palette[data[x + z * w + y * w * l]] for y in range(h) for z in range(l) for x in range(w)}
src = json.loads((SRC / "stamp.json").read_text(encoding="utf-8"))
src_ports = {p["name"]: p for p in json.loads(Path("library/redstone/redstone-silver-call/stamp.json")
                                              .read_text(encoding="utf-8"))["circuit"]["ports"]}

cells: dict[tuple[int, int, int], str] = {}
bes, entities = [], []
for i in range(COUNT):
    dx = i * w
    for (x, y, z), s in one.items():
        if s != AIR:
            cells[(x + dx, y, z)] = s
    for be in root["BlockEntities"]:
        c = copy.deepcopy(be)
        px, py, pz = (int(v) for v in c["Pos"])
        c["Pos"] = nbtlib.IntArray([px + dx, py, pz])
        bes.append(c)
    for e in root.get("Entities", []):
        c = copy.deepcopy(e)
        c["Pos"][0] = nbtlib.Double(float(c["Pos"][0]) + dx)
        if "block_pos" in c:
            bx, by, bz = (int(v) for v in c["block_pos"])
            c["block_pos"] = nbtlib.IntArray([bx + dx, by, bz])
        entities.append(c)


def put(p, state):
    assert cells.get(p, AIR) == AIR, (p, cells[p], state)
    cells[p] = state


def repeater(p, facing="south"):
    put(p, f"minecraft:repeater[delay=1,facing={facing},locked=false,powered=false]")


def dust(p):
    put(p, "minecraft:redstone_wire[east=none,north=none,power=0,south=none,west=none]")


W = COUNT * w
middle = (COUNT // 2) * w + CALL_BLOCK[0]
tubes = [middle + 2 * (k - COUNT // 2) for k in range(COUNT)]
for x in range(tubes[0] - 1, tubes[-1] + 2):
    for z in range(WALL_Z, FRONT_Z + 3):
        put((x, 0, z), STONE)
    for y in range(1, SENSOR_Y + 1):
        put((x, y, WALL_Z), WOOL)
        if y >= 2:
            put((x, y, FRONT_Z), WOOL)
        if (x - tubes[0]) % 2:
            put((x, y, TUBE_Z), WOOL)

sensors, buttons = [], []
for k, x in enumerate(tubes):
    button = (x, 1, TUBE_Z)
    put(button, "minecraft:stone_button[face=wall,facing=south,powered=false]")
    buttons.append(button)
    sensor = (x, SENSOR_Y, TUBE_Z)
    put(sensor, "minecraft:calibrated_sculk_sensor[facing=north,power=0,sculk_sensor_phase=inactive,waterlogged=false]")
    bes.append(nbtlib.Compound({"Id": nbtlib.String("minecraft:calibrated_sculk_sensor"), "Pos": nbtlib.IntArray(list(sensor))}))
    sensors.append(sensor)
    put((x, SENSOR_Y - 1, TUBE_Z), STONE)
    comp = (x, SENSOR_Y, FRONT_Z)
    cells[comp] = "minecraft:comparator[facing=south,mode=compare,powered=true]"
    bes.append(nbtlib.Compound({"Id": nbtlib.String("minecraft:comparator"), "Pos": nbtlib.IntArray(list(comp)),
                                "OutputSignal": nbtlib.Int(FREQUENCY)}))
    lec = (x, SENSOR_Y, FRONT_Z + 1)
    put(lec, "minecraft:lectern[facing=south,has_book=true,powered=false]")
    bes.append(nbtlib.Compound({"Id": nbtlib.String("minecraft:lectern"), "Pos": nbtlib.IntArray(list(lec)),
                                "Book": lectern_book(FREQUENCY), "Page": nbtlib.Int(FREQUENCY - 1)}))
    put((x, SENSOR_Y - 1, FRONT_Z + 1), STONE)
    exit_ = (x, WIRE_Y, WALL_Z)
    cells[exit_] = f"minecraft:repeater[delay=1,facing=south,locked=false,powered=false]"

    target = k * w + CALL_BLOCK[0]
    entry = (target, WIRE_Y, CALL_BLOCK[2] + 1)
    put((target, WIRE_Y - 1, entry[2]), STONE)
    repeater(entry)
    if target == x:
        put((x, WIRE_Y - 1, WIRE_Z), STONE)
        repeater((x, WIRE_Y, WIRE_Z))
    else:
        step = 1 if target > x else -1
        for xx in range(x, target + step, step):
            put((xx, WIRE_Y - 1, WIRE_Z), STONE)
            dust((xx, WIRE_Y, WIRE_Z))
        assert abs(target - x) <= 14, "line too long for one run of dust"

H = SENSOR_Y + 1
L = FRONT_Z + 3

keep_clear = set()
for b, s in zip(buttons, sensors):
    keep_clear |= set(samples(b, s))
frames = {tuple(int(float(v) // 1) for v in e["Pos"]) for e in entities}
noise = [(f"{name}{NAMES[i]}", (x + i * w, y, z)) for i in range(COUNT) for name, (x, y, z) in SOURCES.items()]
noise += [(BAYS[k], b) for k, b in enumerate(buttons)]


def usable(p):
    x, y, z = p
    if not (0 <= x < W and 0 <= y < H and 0 <= z < L) or cells.get(p, AIR) != AIR or p in keep_clear or p in frames:
        return False
    if z >= FRONT_Z:
        return False
    for d in ((1, 0, 0), (-1, 0, 0), (0, 1, 0), (0, -1, 0), (0, 0, 1), (0, 0, -1)):
        n = cells.get((x + d[0], y + d[1], z + d[2]), AIR)
        if any(part in n for part in SIGNAL_PARTS):
            return False
    return True


open_lines, options = [], []
for k, s in enumerate(sensors):
    for name, a in noise:
        if name == BAYS[k] or sum((u - v) ** 2 for u, v in zip(a, s)) > 16 ** 2:
            continue
        if any(cells.get(p) == WOOL for p in solid_cells(a, s, 0.05)):
            continue
        through = solid_cells(a, s)
        open_lines.append((name, BAYS[k]))
        options.append({p for p in through if usable(p)})
        assert options[-1], f"no spot for wool between {name} and sensor {BAYS[k]}"
shield = set()
left = set(range(len(open_lines)))
while left:
    best = max({p for k in left for p in options[k]}, key=lambda p: (sum(p in options[k] for k in left), -p[1], -p[2]))
    shield.add(best)
    left = {k for k in left if best not in options[k]}
for p in shield:
    put(p, WOOL)

names = [AIR] + sorted(set(cells.values()) - {AIR})
index = {s: n for n, s in enumerate(names)}
blocks = [index[cells.get((x, y, z), AIR)] for y in range(H) for z in range(L) for x in range(W)]
out_root = copy.deepcopy(root)
out_root["Width"], out_root["Height"], out_root["Length"] = nbtlib.Short(W), nbtlib.Short(H), nbtlib.Short(L)
out_root["Palette"] = nbtlib.Compound({s: nbtlib.Int(n) for s, n in index.items()})
out_root["PaletteMax"] = nbtlib.Int(len(names))
out_root["BlockData"] = nbtlib.ByteArray(encode(blocks))
out_root["BlockEntities"] = nbtlib.List[nbtlib.Compound](bes)
out_root["Entities"] = nbtlib.List[nbtlib.Compound](entities)
if OUT.exists():
    shutil.rmtree(OUT)
OUT.mkdir(parents=True)
out_root.save(OUT / "schematic.schem", gzipped=True)

ports = []
for k, b in enumerate(buttons):
    ports.append({"name": BAYS[k], "kind": "input", "x": b[0], "y": b[1], "z": b[2], "block": "stone_button",
                  "description": f"call button in bay {BAYS[k]}: calls brewer {NAMES[k]} by sculk"})
for i in range(COUNT):
    for name in ("K", "H", "N", "D", "L"):
        p = src_ports.get(name)
        if p is None:
            continue
        ports.append(dict(p, name=f"{name}{NAMES[i]}", x=p["x"] + i * w,
                          description=f"brewer {NAMES[i]}: " + p["description"]))
have = {p["name"] for p in ports}
holds = [f"H{NAMES[i]}" for i in range(COUNT)]


def only(i, ticks=80, extra=None):
    toggles = {hh: ([2, 2] if k == i else [0, 0]) for k, hh in enumerate(holds)}
    toggles.update(extra or {})
    return {"window": {"ticks": ticks, "toggles": toggles}}


def call(button, i):
    return [{"press": button}, only(i), {"run": 40}]


def quiet(event, at):
    return [{"vibrate": event, "at": at}, {"window": {"ticks": 60, "toggles": {hh: [0, 0] for hh in holds}}}]


def batch(i):
    extra = {}
    for k in range(COUNT):
        if f"L{NAMES[k]}" in have:
            extra[f"L{NAMES[k]}"] = [2, 2] if k == i else [0, 0]
        if f"D{NAMES[k]}" in have:
            extra[f"D{NAMES[k]}"] = [6, 6] if k == i else [0, 0]
    return [{"press": BAYS[i]}, only(i, 300, extra), {"run": 200}]


tests = [
    {"steps": [{"run": 40}, {"expect": {hh: 1 for hh in holds}}]
              + sum((call(BAYS[i], i) for i in range(COUNT)), []) + sum((call(BAYS[i], i) for i in reversed(range(COUNT))), [])},
    {"steps": [{"run": 40}] + sum((call(f"K{NAMES[i]}", i) for i in range(COUNT)), [])},
    {"steps": [{"run": 40}] + sum((quiet("container_open", f"N{NAMES[i]}") + quiet("block_activate", f"D{NAMES[i]}")
                                   for i in range(COUNT)), [])
              + quiet("block_deactivate", BAYS[0]) + quiet("step", BAYS[COUNT // 2]) + quiet("block_change", BAYS[COUNT - 1])},
    {"steps": [{"run": 40}] + sum((batch(i) for i in range(COUNT)), [])},
]
signals = [f"{BAYS[i]} press → only H{NAMES[i]} goes out once: only brewer {NAMES[i]} loads a batch" for i in range(COUNT)]
signals += ["a counter press calls only its own brewer, and no bay hears it",
            "a call loads only its own brewer: its droppers fire once and its dispenser three times",
            "any potion chest opened or top dispenser firing empty → every hold torch stays lit",
            "a button's release, footsteps in a bay or a block changing there → nothing, because of the tuning"]
description = (
    f"{COUNT} plain button brewers side by side with no gap, called from one bank of sculk call bays in front of the"
    f" middle brewer: {COUNT} wool tubes two blocks apart, each with a stone button one block above the floor and a"
    f" calibrated sculk sensor {SENSOR_Y - 1} blocks up, all on the same level, tuned to frequency {FREQUENCY} (a"
    " button press) by the lectern and comparator on its front. Each sensor powers the stone under it; a repeater"
    " through the tube's back wall takes that onto a redstone line along the front of the row, ending in a repeater"
    " into the block behind that brewer's counter button, so a call is the same as a counter press. The tubes' wool"
    " keeps each press out of the other sensors, and the tuning ignores releases and footsteps. The repeater holes in"
    " the back wall are the only way in from the brewers, so"
    + (f" {len(shield)} extra wool blocks cut the lines from the brewers' counter buttons, potion chests and top"
       " dispensers that would get through them; keep them." if shield else
       " every line from the brewers' counter buttons, potion chests and top dispensers is checked: all already hit wool.")
    + " Each brewer is otherwise the button brewer: see it for stocking and priming. Proved on the redstone bench."
)
stamp = {
    "id": OUT.name, "category": "redstone", "name": f"Silver Brewer Row of {COUNT} with a Sculk Call Bank",
    "description": description, "tags": sorted(set(src.get("tags", [])) | {"wireless", "brewer", "potion"}),
    "author": src.get("author", ""), "source": src.get("source", ""),
    "nickname": "silver call bank" + (f" {COUNT}" if COUNT != 3 else ""),
    "circuit": {"library": "buildprint", "ports": ports, "signals": signals, "tests": tests},
}
stamp["setup"] = SETUP[OUT.name][1]
stamp["blockNotes"] = block_notes(OUT / "schematic.schem")
(OUT / "stamp.json").write_text(json.dumps(stamp, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
generated(OUT, "materials.json", create=True).write_text(
    json.dumps({"items": materials_for_schem(OUT / "schematic.schem", roles=True)}, indent=2) + "\n", encoding="utf-8")
print(f"{OUT.name}: {W}x{H}x{L}, tubes at x {tubes}, {len(open_lines)} open lines {open_lines}, "
      f"{len(shield)} shield wool at {sorted(shield)}")
