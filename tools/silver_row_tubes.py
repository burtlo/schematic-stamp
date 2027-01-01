"""Silver row with call tubes: the 3-brewer silver row (one shared lift), off by default, called from the floor above.

Each brewer's lever on the front powered one block of its lock ladder to stop it. Here a lit wall torch does that through
a repeater in the lever's spot, so every brewer waits by default. In front of each brewer a wool tube rises from that
torch to the floor above: a stone button at the top, a calibrated sculk sensor (tuned to 10, a button press) at the
bottom, standing on the block the torch hangs from. A press switches the torch off for half a second, the brewer loads
one batch, and the hold comes back. The tubes share walls, two blocks apart like the brewers. This checks every line from
the brewers' chests and dispensers and the other tubes' buttons to each sensor and adds the fewest wool blocks needed
to cut any that get through. Run from the repo root: python tools/silver_row_tubes.py"""
import copy
from brewer_setup import SETUP, block_notes
import json
import shutil
import sys
from pathlib import Path

import nbtlib

sys.path.insert(0, str(Path(__file__).resolve().parent))
from schem_io import decode_blockdata, generated, materials_for_schem  # noqa: E402

SRC = Path("library/redstone/redstone-brewing-row-3")
OUT = Path("library/redstone/redstone-silver-row-tubes")
AIR = "minecraft:air"
WOOL = "minecraft:white_wool"
STONE = "minecraft:smooth_stone"
FREQUENCY = 10
BAYS = "ABC"
NAMES = "123"
SENSOR_Y, BUTTON_Y, FLOOR_Y = 4, 12, 11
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
    out: dict[tuple[int, int, int], int] = {}
    for k in range(steps + 1):
        t = k / steps
        p = tuple(int((u + 0.5 + (v - u) * t) // 1) for u, v in zip(a, b))
        out[p] = out.get(p, 0) + 1
    return out


def solid_cells(a, b, share=0.3):
    """Cells the line between block centres a and b runs through for at least `share` of a block. The game blocks a
    vibration when the line touches any wool, so 0.05 tests for wool already in the way and 0.3 picks safe new spots."""
    length = sum((u - v) ** 2 for u, v in zip(a, b)) ** 0.5
    return {p for p, n in samples(a, b).items() if n >= share * 4000 / length}


root = nbtlib.load(SRC / "schematic.schem")
w, h, l = int(root["Width"]), int(root["Height"]), int(root["Length"])
palette = {int(v): str(k) for k, v in root["Palette"].items()}
data = decode_blockdata(bytes(root["BlockData"]), w, h, l)
cells = {(x, y, z): palette[data[x + z * w + y * w * l]] for y in range(h) for z in range(l) for x in range(w)}
cells = {p: s for p, s in cells.items() if s != AIR}
bes = [copy.deepcopy(be) for be in root["BlockEntities"]]
entities = [copy.deepcopy(e) for e in root.get("Entities", [])]


def put(p, state, replace=False):
    assert replace or cells.get(p, AIR) == AIR, (p, cells.get(p), state)
    cells[p] = state


tubes = [2 * k for k in range(3)]
for x in tubes:
    assert cells[(x, 3, 0)].startswith("minecraft:lever"), cells.get((x, 3, 0))
    del cells[(x, 3, 0)]

for x in range(-1, 6):
    for z in range(-5, 0):
        put((x, 0, z), STONE)
    for z in (-5, -4):
        put((x, FLOOR_Y, z), STONE)
    for y in range(1, BUTTON_Y + 1):
        if not (y == 3 and x in tubes):
            put((x, y, -1), WOOL)
    for y in range(1, FLOOR_Y + 1):
        if not (y == SENSOR_Y and x in tubes):
            put((x, y, -3), WOOL)
    put((x, BUTTON_Y + 1, -2), WOOL)
    if x not in tubes:
        for y in range(1, BUTTON_Y + 1):
            put((x, y, -2), WOOL)
    else:
        put((x, 1, -2), WOOL)
        put((x, 2, -2), WOOL)

sensors, buttons, holds = [], [], []
for k, x in enumerate(tubes):
    put((x, 2, 0), STONE)
    put((x, 3, 0), "minecraft:repeater[delay=1,facing=north,locked=false,powered=true]")
    put((x, 3, -1), "minecraft:redstone_wall_torch[facing=south,lit=true]")
    holds.append((x, 3, -1))
    put((x, 3, -2), STONE)
    sensor = (x, SENSOR_Y, -2)
    put(sensor, "minecraft:calibrated_sculk_sensor[facing=south,power=0,sculk_sensor_phase=inactive,waterlogged=false]")
    bes.append(nbtlib.Compound({"Id": nbtlib.String("minecraft:calibrated_sculk_sensor"), "Pos": nbtlib.IntArray(list(sensor))}))
    sensors.append(sensor)
    comp = (x, SENSOR_Y, -3)
    put(comp, "minecraft:comparator[facing=north,mode=compare,powered=true]")
    bes.append(nbtlib.Compound({"Id": nbtlib.String("minecraft:comparator"), "Pos": nbtlib.IntArray(list(comp)),
                                "OutputSignal": nbtlib.Int(FREQUENCY)}))
    lec = (x, SENSOR_Y, -4)
    put((x, SENSOR_Y - 1, -4), STONE)
    put(lec, "minecraft:lectern[facing=north,has_book=true,powered=false]")
    bes.append(nbtlib.Compound({"Id": nbtlib.String("minecraft:lectern"), "Pos": nbtlib.IntArray(list(lec)),
                                "Book": lectern_book(FREQUENCY), "Page": nbtlib.Int(FREQUENCY - 1)}))
    button = (x, BUTTON_Y, -2)
    put(button, "minecraft:stone_button[face=wall,facing=north,powered=false]")
    buttons.append(button)

chests = [p for p, s in cells.items() if s.startswith("minecraft:chest")]
dispensers = [p for p, s in cells.items() if s.startswith("minecraft:dispenser")]
noise = [("chest", p) for p in chests] + [("dispenser", p) for p in dispensers]
noise += [(BAYS[k], b) for k, b in enumerate(buttons)]
keep_clear = set()
for b, s in zip(buttons, sensors):
    keep_clear |= set(samples(b, s))
frames = {tuple(int(float(v) // 1) for v in e["Pos"]) for e in entities}
xs, ys, zs = zip(*cells)
box = (min(xs), max(xs), 0, BUTTON_Y + 1, min(zs), max(zs))


def usable(p):
    x, y, z = p
    if not (box[0] <= x <= box[1] and box[2] <= y <= box[3] and box[4] <= z <= box[5]):
        return False
    if cells.get(p, AIR) != AIR or p in keep_clear or p in frames:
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
        open_lines.append((name, a, BAYS[k]))
        options.append({p for p in solid_cells(a, s) if usable(p)})
        assert options[-1], f"no spot for wool between {name} {a} and sensor {BAYS[k]}"
shield = set()
left = set(range(len(open_lines)))
while left:
    best = max({p for k in left for p in options[k]}, key=lambda p: (sum(p in options[k] for k in left), -p[1]))
    shield.add(best)
    left = {k for k in left if best not in options[k]}
for p in shield:
    put(p, WOOL)

xs, ys, zs = zip(*cells)
ox, oy, oz = -min(xs), 0, -min(zs)
W, H, L = max(xs) + ox + 1, max(ys) + 1, max(zs) + oz + 1


def moved(p):
    return (p[0] + ox, p[1] + oy, p[2] + oz)


names = [AIR] + sorted(set(cells.values()) - {AIR})
index = {s: n for n, s in enumerate(names)}
grid = {moved(p): s for p, s in cells.items()}
blocks = [index[grid.get((x, y, z), AIR)] for y in range(H) for z in range(L) for x in range(W)]
for be in bes:
    be["Pos"] = nbtlib.IntArray(list(moved(tuple(int(v) for v in be["Pos"]))))
for e in entities:
    e["Pos"] = nbtlib.List[nbtlib.Double]([nbtlib.Double(float(e["Pos"][0]) + ox), nbtlib.Double(float(e["Pos"][1])),
                                           nbtlib.Double(float(e["Pos"][2]) + oz)])
    if "block_pos" in e:
        e["block_pos"] = nbtlib.IntArray(list(moved(tuple(int(v) for v in e["block_pos"]))))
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


def port(name, kind, p, block, description):
    x, y, z = moved(p)
    return {"name": name, "kind": kind, "x": x, "y": y, "z": z, "block": block, "description": description}


ports = []
for k, x in enumerate(tubes):
    n = NAMES[k]
    ports += [
        port(BAYS[k], "input", buttons[k], "stone_button", f"call button at the top of tube {BAYS[k]}: calls brewer {n}"),
        port(f"H{n}", "output", holds[k], "redstone_wall_torch",
             f"brewer {n} hold torch: lit while it waits, out for a moment to load a batch"),
        port(f"L{n}", "output", (x, 5, 1), "dropper", f"brewer {n} first ingredient dropper: fires once per batch"),
        port(f"D{n}", "input", (x + 1, 4, 5), "dispenser",
             f"brewer {n} top dispenser: noise source (empty fire is frequency 10); fires 3 times per batch"),
        port(f"U{n}", "input", (x, 2, 6), "hopper", f"brewer {n} hopper under the brewing stand"),
        port(f"I{n}", "input", (x, 5, 6), "chest", f"brewer {n} ingredient chest: noise source"),
    ]
ports += [port("P", "input", (5, 10, 7), "chest", "potion chest at the top of the shared lift"),
          port("Q", "input", (9, 0, 7), "hopper", "shared lift clock: put one item in this hopper pair once to start it")]
hold_names = [f"H{n}" for n in NAMES]


def only(i, ticks=80, extra=None):
    toggles = {hh: ([2, 2] if k == i else [0, 0]) for k, hh in enumerate(hold_names)}
    toggles.update(extra or {})
    return {"window": {"ticks": ticks, "toggles": toggles}}


def quiet(event, at):
    return [{"vibrate": event, "at": at}, {"window": {"ticks": 60, "toggles": {hh: [0, 0] for hh in hold_names}}}]


def batch(i):
    extra = {f"L{n}": ([2, 2] if k == i else [0, 0]) for k, n in enumerate(NAMES)}
    extra.update({f"D{n}": ([6, 6] if k == i else [0, 0]) for k, n in enumerate(NAMES)})
    return [{"press": BAYS[i]}, only(i, 300, extra), {"run": 200}]


calls = [[{"press": BAYS[i]}, only(i), {"run": 40}] for i in range(3)]
tests = [
    {"steps": [{"run": 40}, {"expect": {hh: 1 for hh in hold_names}}, {"window": {"ticks": 300, "toggles": {
        **{hh: [0, 0] for hh in hold_names}, **{f"L{n}": [0, 0] for n in NAMES}}}}]},
    {"steps": [{"run": 40}] + sum(calls, []) + sum(reversed(calls), [])},
    {"steps": [{"run": 40}] + sum((batch(i) for i in range(3)), [])},
    {"steps": [{"run": 40}] + sum((quiet("container_open", f"I{n}") + quiet("block_activate", f"D{n}") for n in NAMES), [])
              + quiet("container_open", "P") + quiet("block_deactivate", "A") + quiet("step", "B")
              + quiet("block_change", "C")},
    {"steps": [{"run": 40}, {"give": "minecraft:redstone", "at": "Q"}]
              + [{"give": "minecraft:splash_potion", "amount": 3, "at": f"U{n}"} for n in NAMES]
              + [{"items": {"P": [9, 9], **{f"U{n}": [0, 0] for n in NAMES}}, "ticks": 1200}]},
]
signals = ["nothing pressed → every brewer waits: hold torches lit, no dropper fires"]
signals += [f"{BAYS[i]} press → only H{NAMES[i]} goes out once: only brewer {NAMES[i]} loads a batch, its droppers once"
            " and its dispenser three times" for i in range(3)]
signals += ["a chest opened or a dispenser firing empty → every hold torch stays lit",
            "a button's release, footsteps in a tube or a block changing there → nothing, because of the tuning",
            "potions under any brewer's stand → all end up in the potion chest P"]
description = (
    "The 3-brewer silver row (brewers two blocks apart, one shared silver lift behind the last brewer) made off by"
    " default and called from the floor above by sculk. Each brewer's old OFF lever spot now holds a repeater fed by a"
    " lit wall torch, which powers the same lock ladder block the lever did, so every brewer waits until called. In"
    f" front of each brewer a wool tube rises {BUTTON_Y - SENSOR_Y} blocks from that torch to the floor above: a stone"
    f" button at the top, and at the bottom a calibrated sculk sensor tuned to frequency {FREQUENCY} (a button press)"
    " by the lectern and comparator in front of it, standing on the block the torch hangs from. A press switches the"
    " torch off for half a second; the brewer loads one batch of three potions and waits again. The tubes are two blocks"
    " apart like the brewers and share their wool walls, which keep each press in its own tube; the back wall keeps out"
    " the brewers' chests and dispensers (opening a chest or a dispenser firing empty is also frequency 10)."
    + (f" {len(shield)} extra wool blocks cut lines that would get through; keep them." if shield else "")
    + " Lift: put ONE item into its hopper pair (the sign marks it) to start the clock; it stops itself when no potions"
    " are coming. Keep the paper filler in the hopper above each brewing stand (19 in slot 2, 1 each in slots 3 to 5,"
    " slot 1 empty); fill all 9 slots of the top dispenser with glass bottles and blaze powder in the side hoppers; prime each brewer once"
    " with nether wart. The tubes cover the brewers' fronts, so reach the brewers from the sides and top. Proved on"
    " the redstone bench."
)
src = json.loads((SRC / "stamp.json").read_text(encoding="utf-8"))
stamp = {
    "id": OUT.name, "category": "redstone", "name": "Silver Row of 3 with Sculk Call Tubes",
    "description": description, "tags": sorted(set(src.get("tags", [])) | {"wireless", "brewer", "potion"}),
    "author": src.get("author", ""), "source": src.get("source", ""), "nickname": "silver row tubes",
    "circuit": {"library": "buildprint", "ports": ports, "signals": signals, "tests": tests},
}
stamp["setup"] = SETUP[OUT.name][1]
stamp["blockNotes"] = block_notes(OUT / "schematic.schem")
(OUT / "stamp.json").write_text(json.dumps(stamp, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
generated(OUT, "materials.json", create=True).write_text(
    json.dumps({"items": materials_for_schem(OUT / "schematic.schem", roles=True)}, indent=2) + "\n", encoding="utf-8")
print(f"{OUT.name}: {W}x{H}x{L}, offset {(ox, oy, oz)}, {len(open_lines)} open lines "
      f"{[(n, a, s) for n, a, s in open_lines]}, {len(shield)} shield wool at {sorted(moved(p) for p in shield)}")
