"""Import the downloaded Cubiq circuit library into library/redstone. Run from tools/ with
PYTHONPATH=. and argv[1] = the download folder (default ../import/cubiq, fetched from
https://launcher.cubiq.studio/v1/circuits/<id>/export?format=nbt and format=json)."""
import json
import sys
from pathlib import Path

import nbtlib

from extract_library import DEFAULT_DEST
from litematic_to_schem import save_stamp
from schem_io import DEFAULT_JAR, generated, materials_for_schem
from structure_to_schem import convert

SRC = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("../import/cubiq")
LIB = DEFAULT_DEST / "redstone"
DIFFICULTY = {1: "easy", 2: "medium", 3: "tricky"}
CATEGORY = {"basics": "logic", "clocks": "clock", "memory": "memory", "pulse": "pulse", "doors": "piston door",
            "farms": "farm", "displays": "display"}
OUTPUT_TAGS = ("Q", "C", "P", "L")
NICKNAMES = {
    "not_gate": "not gate", "or_gate": "or gate", "and_gate": "and gate", "xor_gate": "xor gate",
    "repeater_chain": "repeater chain", "torch_tower": "torch tower", "observer_clock": "observer clock",
    "repeater_clock": "repeater clock", "comparator_clock": "comparator clock", "rs_latch": "rs latch",
    "t_flipflop": "flip flop", "t_flipflop_copper": "copper flip flop", "d_latch": "d latch",
    "monoflop": "monoflop", "edge_observer": "edge detector", "falling_edge": "falling edge",
    "pulse_extender": "pulse extender", "piston_door_2x2": "piston door", "hidden_stairs": "hidden stairs",
    "sugarcane_observer": "sugar cane cell", "item_filter": "item filter", "auto_smelter": "auto smelter",
    "item_elevator": "item elevator", "comparator_fill": "fill display", "night_light": "night light",
}


def ports(meta: dict, shift: int) -> list[dict]:
    out = []
    for y, layer in enumerate(meta["layers"]):
        for z, row in enumerate(layer):
            for x, ch in enumerate(row):
                state = meta["palette"].get(ch, "")
                if "@" not in state:
                    continue
                tag = state.split("@", 1)[1]
                out.append({"name": tag, "kind": "output" if tag.startswith(OUTPUT_TAGS) else "input",
                            "x": x, "y": y + shift, "z": z, "block": state.split("@", 1)[0].split("[", 1)[0]})
    return out


for meta_path in sorted(SRC.glob("*.json")):
    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    cid = meta["id"]
    root, shift = convert(SRC / f"{cid}.nbt")
    en = meta["texts"]["en"]
    name = en["name"].replace("×", "x")
    stamp_id = "redstone-" + cid.replace("_", "-")
    root["Metadata"]["Name"] = nbtlib.String(name)
    root["Metadata"]["Author"] = nbtlib.String("Cubiq Team")
    page = f"https://launcher.cubiq.studio/circuits/{cid}"
    description = en["desc"] + " From the Cubiq redstone circuit library; smooth stone added under parts that need a floor."
    out = LIB / stamp_id
    save_stamp(root, out, stamp_id, "redstone", DEFAULT_JAR, name=name, description=description,
               author="Cubiq Team", source=page)
    stamp_path = out / "stamp.json"
    stamp = json.loads(stamp_path.read_text(encoding="utf-8"))
    stamp.update({
        "tags": ["redstone", "circuit", CATEGORY[meta["category"]]],
        "nickname": NICKNAMES[cid],
        "circuit": {"library": "cubiq", "id": cid, "category": meta["category"],
                    "difficulty": DIFFICULTY[meta["difficulty"]], "ports": ports(meta, shift)},
    })
    stamp_path.write_text(json.dumps(stamp, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    generated(out, "materials.json", create=True).write_text(
        json.dumps({"items": materials_for_schem(out / "schematic.schem", DEFAULT_JAR, roles=True)}, indent=2) + "\n",
        encoding="utf-8")
