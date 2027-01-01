"""Silver call: the silver button brewer (redstone-brewing-tower-button) with a sculk call button near the ground.

A calibrated sculk sensor, tuned to frequency 10 (a button press) by a lectern and comparator behind it, sits on top of
the block the counter button already powers. When it hears the call button it strongly powers that block, so the hold
torch on it goes out for a moment and the brewer loads one batch, exactly as a counter press does. The call button is
low on the back face, about 12 blocks straight below the sensor; vibrations pass through stone and machinery, only wool
stops them. Two white wool blocks on the counter shield the sensor from the brewer's own frequency 10 sounds: opening the
potion chest, and the top dispenser firing with no bottles left. Edits the schematic in place, so block entities and the
glow item frames are kept. Run from the repo root: python tools/silver_call.py"""
from brewer_setup import SETUP, block_notes
import json
import shutil
import sys
from pathlib import Path

import nbtlib

sys.path.insert(0, str(Path(__file__).resolve().parent))
from schem_io import decode_blockdata, generated, materials_for_schem  # noqa: E402

SRC = Path("library/redstone/redstone-brewing-tower-button")
OUT = Path("library/redstone/redstone-silver-call")
FREQUENCY = 10
SENSOR = (2, 13, 11)
HOLD_TORCH = (1, 12, 11)
COUNTER_BUTTON = (2, 12, 10)
CALL = (2, 1, 12)
POTION_CHEST = (3, 10, 9)
DISPENSER = (3, 4, 7)
FIRST_DROPPER = (2, 5, 3)
SHIELD = [(2, 11, 10), (3, 11, 10)]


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
    return nbtlib.Compound({
        "id": nbtlib.String("minecraft:writable_book"), "count": nbtlib.Int(1),
        "components": nbtlib.Compound({"minecraft:writable_book_content": nbtlib.Compound({
            "pages": nbtlib.List[nbtlib.Compound]([nbtlib.Compound({"raw": nbtlib.String(f"Frequency {i + 1}")}) for i in range(pages)]),
        })}),
    })


root = nbtlib.load(SRC / "schematic.schem")
w, h, l = int(root["Width"]), int(root["Height"]), int(root["Length"])
palette = {int(v): str(k) for k, v in root["Palette"].items()}
old = decode_blockdata(bytes(root["BlockData"]), w, h, l)
cells = {(x, y, z): palette[old[x + z * w + y * w * l]] for y in range(h) for z in range(l) for x in range(w)}
bes = list(root["BlockEntities"])


def put(p, state, entity=None):
    have = cells.get(p, "minecraft:air")
    assert have == "minecraft:air", (p, have, state)
    cells[p] = state
    if entity is not None:
        entity["Pos"] = nbtlib.IntArray(list(p))
        bes.append(entity)


assert cells[HOLD_TORCH].startswith("minecraft:redstone_wall_torch[facing=west"), cells[HOLD_TORCH]
assert cells[COUNTER_BUTTON].startswith("minecraft:stone_button"), cells[COUNTER_BUTTON]
put(SENSOR, "minecraft:calibrated_sculk_sensor[facing=north,power=0,sculk_sensor_phase=inactive,waterlogged=false]",
    nbtlib.Compound({"Id": nbtlib.String("minecraft:calibrated_sculk_sensor")}))
sx, sy, sz = SENSOR
put((sx, sy, sz + 1), "minecraft:comparator[facing=south,mode=compare,powered=true]",
    nbtlib.Compound({"Id": nbtlib.String("minecraft:comparator"), "OutputSignal": nbtlib.Int(FREQUENCY)}))
put((sx, sy - 1, sz + 1), "minecraft:smooth_stone")
put((sx, sy, sz + 2), "minecraft:lectern[facing=south,has_book=true,powered=false]",
    nbtlib.Compound({"Id": nbtlib.String("minecraft:lectern"), "Book": lectern_book(FREQUENCY), "Page": nbtlib.Int(FREQUENCY - 1)}))
put((sx, sy - 1, sz + 2), "minecraft:smooth_stone")
cx, cy, cz = CALL
put((cx, cy, cz - 1), "minecraft:smooth_stone")
put((cx, cy - 1, cz - 1), "minecraft:smooth_stone")
put(CALL, "minecraft:stone_button[face=wall,facing=south,powered=false]")
for p in SHIELD:
    put(p, "minecraft:white_wool")

W = max(x for x, _, _ in cells) + 1
H = max(y for _, y, _ in cells) + 1
L = max(z for _, _, z in cells) + 1
names = sorted({s for s in cells.values()} | {"minecraft:air"}, key=lambda s: (s != "minecraft:air", s))
index = {s: i for i, s in enumerate(names)}
blocks = [index[cells.get((x, y, z), "minecraft:air")] for y in range(H) for z in range(L) for x in range(W)]
root["Width"], root["Height"], root["Length"] = nbtlib.Short(W), nbtlib.Short(H), nbtlib.Short(L)
root["Palette"] = nbtlib.Compound({s: nbtlib.Int(i) for s, i in index.items()})
root["PaletteMax"] = nbtlib.Int(len(names))
root["BlockData"] = nbtlib.ByteArray(encode(blocks))
root["BlockEntities"] = nbtlib.List[nbtlib.Compound](bes)

if OUT.exists():
    shutil.rmtree(OUT)
OUT.mkdir(parents=True)
root.save(OUT / "schematic.schem", gzipped=True)


def port(name, kind, p, description):
    block = cells[p].split("[")[0].removeprefix("minecraft:")
    return {"name": name, "kind": kind, "x": p[0], "y": p[1], "z": p[2], "block": block, "description": description}


ports = [
    port("F", "input", CALL, "stone button near the ground: calls one batch by sculk"),
    port("K", "input", COUNTER_BUTTON, "counter button by the potion chest: calls one batch directly"),
    port("H", "output", HOLD_TORCH, "hold torch: lit while the brewer waits, goes out for a moment to load a batch"),
    port("N", "input", POTION_CHEST, "potion chest: noise source (opening it is frequency 10)"),
    port("D", "input", DISPENSER, "top dispenser: noise source (firing with no bottles is frequency 10); fires 3 times per batch"),
    port("L", "output", FIRST_DROPPER, "first ingredient dropper: fires once per batch"),
]


def pulse(press):
    return [{"press": press}, {"count": {"out": "H", "ticks": 80, "toggles": [2, 2]}}, {"run": 40}]


def batch(press):
    return [{"press": press}, {"count": {"out": "L", "ticks": 300, "toggles": [2, 2]}}, {"run": 200},
            {"press": press}, {"count": {"out": "D", "ticks": 300, "toggles": [6, 6]}}, {"run": 200}]


def quiet(event, at):
    return [{"vibrate": event, "at": at}, {"count": {"out": "H", "ticks": 60, "on": [60, 60]}}]


tests = [
    {"steps": [{"run": 40}, {"expect": {"H": 1}}] + pulse("F") + pulse("K") + pulse("F")},
    {"steps": [{"run": 40}] + batch("F") + batch("K")},
    {"steps": [{"run": 40}] + quiet("container_open", "N") + quiet("block_activate", "D") + quiet("container_close", "N")
              + quiet("block_deactivate", "F") + quiet("step", "F")},
]
signals = [
    "F press (near the ground) → H goes out once, then relights: one batch",
    "K press (counter) → H goes out once, then relights: one batch",
    "either press → the ingredient droppers fire once and the bottle dispenser three times",
    "potion chest opened or closed, top dispenser firing empty, F released or stepped on → H stays lit",
]

src = json.loads((SRC / "stamp.json").read_text(encoding="utf-8"))
call_text = (
    " Sculk call: a second stone button sits low on the back face, one block above the ground, under the potion chest"
    " corner. Pressing it calls a batch from below, about 12 blocks away, with no wire: a calibrated sculk sensor on top"
    " of the counter button's block hears it and powers that block for half a second, so the hold torch goes out just as"
    f" for a counter press. The sensor is tuned to frequency {FREQUENCY} (a button press) by the lectern behind it (a"
    f" 15-page book and quill open at page {FREQUENCY}) and its comparator; untuned, it would also fire on the button's"
    " release and call twice. Vibrations pass through stone and machinery and only wool stops them, so keep wool off the"
    " straight line from the call button up to the sensor. The two white wool blocks on the counter must stay: opening"
    " the potion chest and the top dispenser firing with no bottles left are also frequency 10 and would call a batch."
    " Proved on the redstone bench."
)
desc = src["description"].replace(" Not yet checked in game.", "")
stamp = {
    "id": OUT.name, "category": "redstone", "name": "Silver Brewer with Sculk Call", "description": desc + call_text,
    "tags": sorted(set(src.get("tags", [])) | {"wireless", "brewer", "potion"}), "author": src.get("author", ""),
    "source": src.get("source", ""), "nickname": "silver call",
    "circuit": {"library": "buildprint", "ports": ports, "signals": signals, "tests": tests},
}
stamp["setup"] = SETUP[OUT.name][1]
stamp["blockNotes"] = block_notes(OUT / "schematic.schem")
(OUT / "stamp.json").write_text(json.dumps(stamp, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
generated(OUT, "materials.json", create=True).write_text(
    json.dumps({"items": materials_for_schem(OUT / "schematic.schem", roles=True)}, indent=2) + "\n", encoding="utf-8")
print(f"{OUT.name}: {W}x{H}x{L}")
