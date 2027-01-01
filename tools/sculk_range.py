"""Sculk test range: one button in the middle, calibrated sculk sensors 8, 16 and 17 blocks away
left, right, up and down, each with a lamp in front and (when tuned) a lectern and comparator
behind. Run from tools/ with PYTHONPATH=."""
import json

import nbtlib
import numpy as np

from extract_library import DEFAULT_DEST
from litematic_to_schem import build_schem, save_stamp
from redstone_wire import AIR
from schem_io import DEFAULT_JAR, generated, materials_for_schem

LIB = DEFAULT_DEST / "redstone"
S = "minecraft:smooth_stone"
DISTANCES = (8, 16, 17)
PAGES = 15

STATE = {}


def put(p, state):
    states = STATE["states"]
    assert p not in states, (p, states[p], state)
    states[p] = state


def lectern_book(page):
    """A 15-page book: the comparator reads page N (counting from 1) as signal N."""
    return nbtlib.Compound({
        "id": nbtlib.String("minecraft:writable_book"),
        "count": nbtlib.Int(1),
        "components": nbtlib.Compound({
            "minecraft:writable_book_content": nbtlib.Compound({
                "pages": nbtlib.List[nbtlib.Compound]([
                    nbtlib.Compound({"raw": nbtlib.String(f"Frequency {i + 1}")}) for i in range(PAGES)
                ]),
            }),
        }),
    })


def sensor(p, tune, sideways=False):
    """The amethyst (input) side is the back: south, or west when `sideways` (used where the
    tuning gear behind would sit on the sensor below). The lamp sits in front, to the north."""
    x, y, z = p
    facing, back, comp = ("east", (-1, 0), "west") if sideways else ("north", (0, 1), "south")
    put(p, f"minecraft:calibrated_sculk_sensor[facing={facing},power=0,sculk_sensor_phase=inactive,waterlogged=false]")
    STATE["bes"].append(nbtlib.Compound({"Id": nbtlib.String("minecraft:calibrated_sculk_sensor"),
                                "Pos": nbtlib.IntArray([x, y, z])}))
    put((x, y, z - 1), "minecraft:redstone_lamp[lit=false]")
    if tune is None:
        return
    bx, bz = back
    c, lec = (x + bx, y, z + bz), (x + 2 * bx, y, z + 2 * bz)
    put(c, f"minecraft:comparator[facing={comp},mode=compare,powered=true]")
    STATE["bes"].append(nbtlib.Compound({"Id": nbtlib.String("minecraft:comparator"),
                                "Pos": nbtlib.IntArray(list(c)), "OutputSignal": nbtlib.Int(tune)}))
    put((c[0], y - 1, c[2]), S)
    put(lec, f"minecraft:lectern[facing={comp},has_book=true,powered=false]")
    STATE["bes"].append(nbtlib.Compound({"Id": nbtlib.String("minecraft:lectern"), "Pos": nbtlib.IntArray(list(lec)),
                                "Book": lectern_book(tune), "Page": nbtlib.Int(tune - 1)}))



TUNING = (
    " Tuning works by the lectern behind each tuned sensor: a comparator reads the open page of a"
    " 15-page book and feeds it into the sensor's amethyst side, so page N tunes the sensor to"
    " frequency N. Turn the pages to retune. A line of gray wool behind the bench gives you something"
    " to build against and stops vibrations from behind (wool blocks sound only on the straight line,"
    " so it never sits between the button and a sensor). The comparators need their smooth stone"
    " underneath. Not yet checked in game."
)
INTRO = (
    "A test bench for wireless redstone with calibrated sculk sensors. Press the stone button in the"
    " middle and watch which lamps light. Sensors sit 8, 16 and 17 blocks from the button, each with"
    " a redstone lamp on its front. A calibrated sculk sensor hears up to 16 blocks, so 17 is the"
    " out-of-range control."
)
DESIGNS = [
    dict(stamp="redstone-sculk-range-sideways", name="Sculk Range Sideways", nickname="sculk sideways", variant=1,
         arms=[((-1, 0), 10), ((1, 0), 9)], wall="x", books=6,
         text=" Left arm: tuned to frequency 10, which a button press makes (so do opening a chest,"
              " flipping a lever on, and a piston pushing); the 8 and 16 lamps should light on the press."
              " Right arm: tuned to 9, which the button release makes about a second later (also closing a"
              " chest, lever off)."),
    dict(stamp="redstone-sculk-range-vertical", name="Sculk Range Vertical", nickname="sculk vertical", variant=2,
         arms=[((0, 1), 10), ((0, -1), None)], wall="y", books=3,
         text=" Up arm: tuned to frequency 10 (button press), but a white wool block sits 12 blocks up,"
              " between the button and the 16 and 17 sensors; wool blocks vibrations on a straight line, so"
              " only the 8 lamp should light. Break the wool to compare. The top sensor faces sideways with"
              " its lectern to the left, because the gear behind it would sit on the sensor below. Down arm:"
              " no tuning, so these sensors hear everything, press and release alike, and also your"
              " footsteps."),
]
base = nbtlib.load(LIB / "redstone-brewing-tower-floor" / "schematic.schem")
for d in DESIGNS:
    STATE["states"], STATE["bes"] = {}, []
    states, bes = STATE["states"], STATE["bes"]
    put((0, 0, 0), "minecraft:stone_button[face=wall,facing=north,powered=false]")
    put((0, 0, 1), S)
    for (dx, dy), tune in d["arms"]:
        for dist in DISTANCES:
            sensor((dx * dist, dy * dist, 0), tune, sideways=dy != 0 and dist == DISTANCES[-1])
    if d["wall"] == "x":
        for x in range(-17, 18):
            put((x, 0, 3), "minecraft:gray_wool")
    else:
        put((0, 12, 0), "minecraft:white_wool")
        for y in range(-18, 18):
            put((0, y, 3), "minecraft:gray_wool")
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
    description = INTRO + d["text"] + TUNING + f" You need {d['books']} book and quills with 15 pages each."
    schem = build_schem(vol, palette, nbtlib.List[nbtlib.Compound](bes), data_version=int(base["DataVersion"]),
                        name=d["name"], author="Buildprint", created_by="sculk_range.py")
    out = LIB / d["stamp"]
    save_stamp(schem, out, d["stamp"], "redstone", DEFAULT_JAR, name=d["name"], author="Buildprint",
               source="https://minecraft.wiki/w/Calibrated_Sculk_Sensor", description=description)
    stamp_path = out / "stamp.json"
    stamp = json.loads(stamp_path.read_text(encoding="utf-8"))
    stamp.update({"tags": ["redstone", "wireless", "test", "lamp"], "nickname": d["nickname"],
                  "variant": d["variant"], "family_size": 2})
    stamp_path.write_text(json.dumps(stamp, indent=2) + "\n", encoding="utf-8")
    generated(out, "materials.json", create=True).write_text(
        json.dumps({"items": materials_for_schem(out / "schematic.schem", DEFAULT_JAR, roles=True)}, indent=2) + "\n",
        encoding="utf-8")
    print(f"{d['stamp']}: {W}x{H}x{L}, anchor {off}")
