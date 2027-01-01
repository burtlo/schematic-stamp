"""Sculk call bays: three side-by-side bays, each with a button one block above the floor and a calibrated sculk
sensor at the top of a wool-lined shaft, tuned to frequency 10 (a button press) by a lectern and comparator. Each
sensor lights a lamp standing in for the brew trigger it would call. Wool walls between bays block each bay's press
from its neighbours' sensors, and the front wall blocks noise from the room (a chest opened, a piston, footsteps).
The bench tests prove it. Run from the repo root: python tools/sculk_bays.py"""
from brewer_setup import SETUP, block_notes
import json
import sys
from pathlib import Path

import nbtlib
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from extract_library import DEFAULT_DEST  # noqa: E402
from litematic_to_schem import build_schem, save_stamp  # noqa: E402
from redstone_wire import AIR  # noqa: E402
from schem_io import DEFAULT_JAR, generated, materials_for_schem  # noqa: E402

LIB = DEFAULT_DEST / "redstone"
STAMP = "redstone-sculk-call-bays"
S = "minecraft:smooth_stone"
WOOL = "minecraft:white_wool"
FREQUENCY = 10
BAYS = (("A", 1, 10), ("B", 3, 12), ("C", 5, 15))
TOP = max(h for _, _, h in BAYS) + 2

def lectern_book(page, pages=15):
    """A book and quill whose open page N makes a comparator read signal N."""
    return nbtlib.Compound({
        "id": nbtlib.String("minecraft:writable_book"), "count": nbtlib.Int(1),
        "components": nbtlib.Compound({"minecraft:writable_book_content": nbtlib.Compound({
            "pages": nbtlib.List[nbtlib.Compound]([nbtlib.Compound({"raw": nbtlib.String(f"Frequency {i + 1}")}) for i in range(pages)]),
        })}),
    })


states: dict[tuple[int, int, int], str] = {}
bes: list[nbtlib.Compound] = []
ports: list[dict] = []


def put(p, state, replace=False):
    assert replace or p not in states, (p, states.get(p), state)
    states[p] = state


def port(name, kind, p, block, description, facing=None):
    ports.append({"name": name, "kind": kind, "x": p[0], "y": p[1], "z": p[2], "facing": facing, "block": block,
                  "description": description})


for x in range(0, 8):
    for z in range(-3, 3):
        put((x, 0, z), S)
for x in (0, 2, 4, 6):
    for y in range(1, TOP):
        put((x, y, 0), WOOL)
for x in range(0, 7):
    for y in range(2, TOP):
        put((x, y, -1), WOOL)
    for y in range(1, TOP):
        put((x, y, 1), WOOL)

for name, x, height in BAYS:
    sensor_y = 1 + height
    put((x, 1, 0), "minecraft:stone_button[face=wall,facing=north,powered=false]")
    port(name, "input", (x, 1, 0), "stone_button", "stone button: press to call this bay", "north")
    put((x, sensor_y, 0), "minecraft:calibrated_sculk_sensor[facing=north,power=0,sculk_sensor_phase=inactive,waterlogged=false]")
    bes.append(nbtlib.Compound({"Id": nbtlib.String("minecraft:calibrated_sculk_sensor"), "Pos": nbtlib.IntArray([x, sensor_y, 0])}))
    put((x, sensor_y + 1, 0), "minecraft:redstone_lamp[lit=false]")
    port("Q" + name, "output", (x, sensor_y + 1, 0), "redstone_lamp", f"redstone lamp: lights when bay {name} is called")
    comp = (x, sensor_y, 1)
    put(comp, "minecraft:comparator[facing=south,mode=compare,powered=true]", replace=True)
    bes.append(nbtlib.Compound({"Id": nbtlib.String("minecraft:comparator"), "Pos": nbtlib.IntArray(list(comp)),
                                "OutputSignal": nbtlib.Int(FREQUENCY)}))
    lec = (x, sensor_y, 2)
    put(lec, "minecraft:lectern[facing=south,has_book=true,powered=false]")
    bes.append(nbtlib.Compound({"Id": nbtlib.String("minecraft:lectern"), "Pos": nbtlib.IntArray(list(lec)),
                                "Book": lectern_book(FREQUENCY), "Page": nbtlib.Int(FREQUENCY - 1)}))
    put((x, sensor_y - 1, 2), S)

put((3, 1, -3), "minecraft:chest[facing=north,type=single,waterlogged=false]")
bes.append(nbtlib.Compound({"Id": nbtlib.String("minecraft:chest"), "Pos": nbtlib.IntArray([3, 1, -3]), "Items": nbtlib.List[nbtlib.Compound]()}))
port("N", "input", (3, 1, -3), "chest", "chest in the room: noise source (opening it is frequency 10, like a button)")
port("P", "input", (1, 1, -1), "air", "where you stand to press bay A: noise source")
put((7, 9, 0), "minecraft:piston[extended=false,facing=east]")
port("M", "input", (7, 9, 0), "piston", "piston beside the bays, like brewer machinery: noise source")


def press(bay, lit):
    return [{"press": bay}, {"seen": {f"Q{b}": int(b == lit) for b, _, _ in BAYS}, "ticks": 60}, {"run": 40}]


def noise(event, at):
    return [{"vibrate": event, "at": at}, {"seen": {f"Q{b}": 0 for b, _, _ in BAYS}, "ticks": 60}]


tests = [
    {"steps": [{"run": 20}] + press("A", "A") + press("B", "B") + press("C", "C") + press("A", "A")},
    {"steps": [{"run": 20}, {"press": "B"}, {"count": {"out": "QB", "ticks": 80, "toggles": [2, 2]}}]},
    {"steps": [{"run": 20}] + noise("container_open", "N") + noise("block_activate", "P") + noise("step", "P")
              + noise("block_activate", "M") + noise("block_deactivate", "M")},
    {"steps": [{"run": 20}] + noise("block_deactivate", "A") + noise("container_close", "B") + noise("step", "C")
              + noise("block_change", "A") + noise("block_place", "B")},
]
signals = [
    "A press → QA lights once; QB and QC stay dark",
    "B press → QB lights once; QA and QC stay dark",
    "C press → QC lights once; QA and QB stay dark",
    "chest opened in the room, a press or footsteps where you stand, a piston beside the bays → no lamp",
    "anything but a press at a button (its release, a step, a block changing) → no lamp, because of the tuning",
]

xs, ys, zs = zip(*states)
off = (-min(xs), -min(ys), -min(zs))
ox, oy, oz = off
W, H, L = max(xs) + ox + 1, max(ys) + oy + 1, max(zs) + oz + 1
palette, lookup = [AIR], {AIR: 0}
vol = np.zeros((H, L, W), dtype=np.int64)
for (x, y, z), s in states.items():
    if s not in lookup:
        lookup[s] = len(palette)
        palette.append(s)
    vol[y + oy, z + oz, x + ox] = lookup[s]
for be in bes:
    x, y, z = (int(v) for v in be["Pos"])
    be["Pos"] = nbtlib.IntArray([x + ox, y + oy, z + oz])
for p in ports:
    p["x"], p["y"], p["z"] = p["x"] + ox, p["y"] + oy, p["z"] + oz

description = (
    "Three call bays for brewers in a row, signalling with calibrated sculk sensors instead of wire. Each bay has a"
    " stone button one block above the floor and, at the top of its wool-lined shaft, a calibrated sculk sensor tuned"
    f" to frequency {FREQUENCY} (a button press) that lights a lamp; in a real build the lamp is the brewer's trigger."
    " The sensors sit 10, 12 and 15 blocks above their buttons: past a plain sensor's 8 but inside a calibrated"
    " sensor's 16. One wool column between bays is enough to keep each press out of the neighbours' shafts, and the"
    " wool front keeps out room noise: opening a chest or flipping a lever is also frequency 10, so a sensor must only"
    " see its own button. Tuning: the lectern behind each sensor holds a 15-page book and quill open at page"
    f" {FREQUENCY}; its comparator feeds that into the sensor's amethyst-free back side. The chest, the piston and the"
    " spot in front of bay A are only there for the bench's noise tests. Proved on the redstone bench."
)
base = nbtlib.load(LIB / "redstone-brewing-tower-floor" / "schematic.schem")
schem = build_schem(vol, palette, nbtlib.List[nbtlib.Compound](bes), data_version=int(base["DataVersion"]),
                    name="Sculk Call Bays", author="Buildprint", created_by="sculk_bays.py")
out = LIB / STAMP
save_stamp(schem, out, STAMP, "redstone", DEFAULT_JAR, name="Sculk Call Bays", author="Buildprint",
           source="https://minecraft.wiki/w/Calibrated_Sculk_Sensor", description=description)
stamp_path = out / "stamp.json"
stamp = json.loads(stamp_path.read_text(encoding="utf-8"))
stamp.update({"tags": ["redstone", "wireless", "test", "lamp", "brewer", "potion"], "nickname": "sculk bays",
              "circuit": {"library": "buildprint", "ports": ports, "signals": signals, "tests": tests}})
stamp["setup"] = SETUP[out.name][1]
stamp["blockNotes"] = block_notes(out / "schematic.schem")
stamp_path.write_text(json.dumps(stamp, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
generated(out, "materials.json", create=True).write_text(
    json.dumps({"items": materials_for_schem(out / "schematic.schem", DEFAULT_JAR, roles=True)}, indent=2) + "\n",
    encoding="utf-8")
print(f"{STAMP}: {W}x{H}x{L}, anchor {off}")
