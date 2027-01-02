"""Writes the setup steps a player needs before a brewer or sculk call works into its stamp and component files.

The steps are checked on the redstone bench with a stocked brewer: a dispenser with empty slots keeps the water
bottles it fills (five calls with two stacks made 1, 1, 2, 2 and 1 potions), while a full one makes three every
call; one primed nether wart is enough, because each batch's own wart arrives last and waits for the next batch.
"""
import json
from pathlib import Path

import nbtlib

import stamp_config
from game_copy import component_file
from schem_io import idx_xyz, load_schem, parse_state

ROOT = Path(__file__).resolve().parent.parent
LIB = ROOT / "library" / "redstone"
PACKS = [ROOT / "buildprint-voice" / "redstone-pack" / "schematics" / "redstone"]
if stamp_config.profile_dir("schematics"):
    PACKS.append(stamp_config.profile_dir("schematics") / "redstone")

DISPENSER = ("Top dispenser: fill all 9 slots with glass bottles (9 stacks). A filled water bottle only drops to the"
             " brewing stand when the dispenser has no empty slot; with fewer stacks a batch makes 1 or 2 potions.")
WATER = "The open trapdoor in front of the top dispenser must hold water: empty a water bucket into it."
PAPER = ("Hopper above the brewing stand: slot 1 empty, 19 paper in slot 2, 1 paper each in slots 3 to 5. Its"
         " comparator locks the hopper under the stand while an ingredient waits.")
PRIME = ("Prime once: drop 1 nether wart into that hopper's empty slot so it falls into the stand. Each batch's own"
         " wart arrives last and waits for the next batch, so you never prime again.")
BLAZE = ("Blaze powder goes in the side hopper under the trapdoor. Water bottles queue behind it until the stand's"
         " fuel slot is full, so the first batch is slow.")
DROPPERS = ("Top droppers, from the torch end: nether wart, empty, gunpowder, redstone, then the effect ingredient"
            " (magma cream for fire resistance); the glow item frames show each one.")
LIFT = "Lift: put ONE item into its clock hopper (the sign marks it) once to start it; it stops itself when idle."
SHULKER = "Keep empty shulker boxes in the dispenser underneath to swap in when the potion box is full."
LECTERN = ("Each lectern: a book and quill with exactly 15 pages, open at page 10. The comparator then reads 10,"
           " which tunes the sensor to a button press; any other page count or page calls nothing.")


def brewer(*extra: str, each: bool = False) -> list[str]:
    lines = [DISPENSER, WATER, PAPER, PRIME, BLAZE, DROPPERS, *extra]
    return [("Each brewer. " + line) if each and line in (DISPENSER, PRIME) else line for line in lines]


SETUP = {
    "redstone-brewer-single": ("violet-brewer-1", brewer(SHULKER)),
    "redstone-brewer-double": ("violet-brewer-2", brewer(SHULKER, each=True)),
    "redstone-brewer-chest": ("violet-brewer-3", brewer(SHULKER)),
    "redstone-brewing-tower": ("silver-brewer", brewer(LIFT)),
    "redstone-brewing-tower-floor": ("silver-brewer-2", brewer(LIFT)),
    "redstone-brewing-tower-alarm": ("silver-alarm", brewer(LIFT)),
    "redstone-brewing-tower-button": ("silver-button", brewer(LIFT)),
    "redstone-brewing-row-2": ("silver-row-2", brewer(LIFT, each=True)),
    "redstone-brewing-row-3": ("silver-row-3", brewer(LIFT, each=True)),
    "redstone-brewing-row-4": ("silver-row-4", brewer(LIFT, each=True)),
    "redstone-silver-call": ("silver-call", brewer(LIFT, LECTERN)),
    "redstone-silver-call-row-3": ("silver-call-row", brewer(LIFT, LECTERN, each=True)),
    "redstone-silver-call-row-3-compact": ("silver-call-row-compact", brewer(LIFT, LECTERN, each=True)),
    "redstone-silver-call-row-3-shared-lift": ("silver-call-row-one-lift", brewer(LIFT, LECTERN, each=True)),
    "redstone-silver-call-bank-3": ("silver-call-bank", brewer(LIFT, LECTERN, each=True)),
    "redstone-silver-row-tubes": ("silver-row-tubes", brewer(LIFT, LECTERN, each=True)),
    "redstone-sculk-call-bays": ("sculk-bays", [LECTERN]),
}


FACING = {"north": (0, 0, -1), "south": (0, 0, 1), "west": (-1, 0, 0), "east": (1, 0, 0), "up": (0, 1, 0), "down": (0, -1, 0)}
SIDES = [FACING[k] for k in ("north", "south", "west", "east")]

NOTE_INGREDIENT = "Ingredient dropper: keep it stocked with {item}; the glow item frame on the hopper beside it shows which."
NOTE_EMPTY = "Leave this dropper empty: its empty frame marks the gap between nether wart and gunpowder."
NOTE_DISPENSER = ("Bottle dispenser: fill all 9 slots with glass bottles. With an empty slot it keeps the water bottles it"
                  " fills, and a batch makes 1 or 2 potions.")
NOTE_CLOCK = ("Must be 4 ticks. Its delay spaces the three dispenser shots; at 1 to 3 ticks, or without it, the dispenser"
              " fires twice and a batch makes 2 potions (bench-tested).")
NOTE_PAPER = ("Paper filler: slot 1 stays empty. Prime once by dropping 1 nether wart into it; its comparator locks the"
              " hopper under the stand while an ingredient waits.")
NOTE_LECTERN = "Put a book and quill with exactly 15 pages here, open at page 10 (comparator signal 10)."


def block_notes(schem: Path) -> list[dict]:
    """Notes for the blocks of a brewer a player sets up by hand, found from the schematic itself."""
    w, h, l, arr, pal = load_schem(schem)

    def at(x: int, y: int, z: int) -> tuple[str, dict[str, str]]:
        if not (0 <= x < w and 0 <= y < h and 0 <= z < l):
            return "minecraft:air", {}
        return parse_state(pal[arr[idx_xyz(x, y, z, w, l)]])

    root = nbtlib.load(schem)
    paper = set()
    for be in root.get("BlockEntities", []):
        items = be.get("Items", [])
        if any(str(i.get("id")) == "minecraft:paper" for i in items):
            paper.add(tuple(int(v) for v in be["Pos"]))
    notes: dict[tuple[int, int, int], str] = {}
    dispensers = []
    for y in range(h):
        for z in range(l):
            for x in range(w):
                base, props = at(x, y, z)
                if base.endswith("item_frame") and props.get("facing") == "up":
                    hx, hy, hz = x, y - 1, z
                    for dx, _, dz in SIDES:
                        nb, np = at(hx + dx, hy, hz + dz)
                        if nb == "minecraft:dropper" and FACING.get(np.get("facing", ""), None) == (-dx, 0, -dz):
                            item = props.get("item")
                            notes[(hx + dx, hy, hz + dz)] = (NOTE_INGREDIENT.format(item=item.replace("_", " "))
                                                             if item else NOTE_EMPTY)
                elif base == "minecraft:dispenser":
                    fx, fy, fz = FACING.get(props.get("facing", ""), (0, 0, 0))
                    fb, fp = at(x + fx, y + fy, z + fz)
                    if fp.get("waterlogged") == "true" or fb == "minecraft:water":
                        notes[(x, y, z)] = NOTE_DISPENSER
                        dispensers.append((x, y, z))
                elif base == "minecraft:lectern":
                    notes[(x, y, z)] = NOTE_LECTERN
                elif base == "minecraft:hopper" and (x, y, z) in paper:
                    notes[(x, y, z)] = NOTE_PAPER
    for x, y, z in dispensers:
        for dx, _, dz in SIDES:
            for d in range(2, 5):
                rb, rp = at(x + dx * d, y, z + dz * d)
                if rb == "minecraft:repeater" and rp.get("delay") == "4":
                    notes[(x + dx * d, y, z + dz * d)] = NOTE_CLOCK
    return [{"x": x, "y": y, "z": z, "note": n} for (x, y, z), n in sorted(notes.items())]


def write(path: Path, setup: list[str], notes: list[dict] | None = None) -> None:
    data = json.loads(path.read_text(encoding="utf-8"))
    # Notes changed in the viewer stay.
    if "setup" not in data.get("edited", []):
        data["setup"] = setup
    if notes is not None:
        data["blockNotes"] = notes
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def main() -> None:
    for stamp_id, (slug, setup) in SETUP.items():
        notes = block_notes(LIB / stamp_id / "schematic.schem")
        write(LIB / stamp_id / "stamp.json", setup, notes)
        for pack in PACKS:
            comp = component_file(pack, stamp_id, slug)
            if comp.is_file():
                write(comp, setup)
            else:
                print(f"missing {comp}")
        print(f"{slug:26} {len(setup)} steps, {len(notes)} block notes")


if __name__ == "__main__":
    main()
