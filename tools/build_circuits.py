"""Hand-built classic circuits (ideas from Redstone Studio's examples and the Minecraft Wiki's
circuit pages). Each is drawn as layers (bottom up) of rows (north to south) of characters (west to
east), written to a structure file and passed through structure_to_schem, which adds the floor.
Run from tools/ with PYTHONPATH=."""
import json
import tempfile
from pathlib import Path

import nbtlib

from extract_library import DEFAULT_DEST
from litematic_to_schem import save_stamp
from schem_io import DEFAULT_JAR, generated, materials_for_schem
from structure_to_schem import convert

LIB = DEFAULT_DEST / "redstone"
WIKI = "https://minecraft.wiki/w/Redstone_circuits"
STUDIO = "https://redstonestudio.org/examples"

COMMON = {
    ".": None,
    "-": "minecraft:redstone_wire",
    "S": "minecraft:smooth_stone",
    "M": "minecraft:redstone_lamp",
    "A": "minecraft:lever[face=floor,facing=east]",
    "B": "minecraft:lever[face=floor,facing=west]",
    "_": "minecraft:smooth_stone_slab[type=top]",
}


def stairs_up(height: int) -> list[list[str]]:
    """Dust climbing a staircase of blocks one step east per layer."""
    width = height + 3
    layers = []
    for y in range(height):
        row = ["."] * width
        if y == 0:
            row[0] = "A"
        row[y + 1] = "-"
        if y + 2 < width:
            row[y + 2] = "S" if y < height - 1 else "M"
        layers.append(["".join(row)])
    return layers


def spiral(turns: int) -> list[list[str]]:
    """Dust spiralling up around a 2x2 core; one step per layer, one lap every four."""
    ring = [(1, 0), (2, 0), (2, 1), (1, 1)]
    steps = turns * 4
    layers = [[["."] * 3 for _ in range(2)] for _ in range(steps + 1)]
    for k in range(steps):
        x, z = ring[k % 4]
        layers[k][z][x] = "S"
        layers[k + 1][z][x] = "-"
    layers[0][0][0] = "S"
    layers[1][0][0] = "A"
    lx, lz = ring[(steps - 1) % 4]
    layers[steps][lz][0 if lx == 1 else 3 - 1] = "M"
    return [["".join(r) for r in layer] for layer in layers]


def slab_ladder(height: int) -> list[list[str]]:
    """Upside-down slabs in a zigzag: dust carries the signal up, but never back down."""
    layers = [["...."] for _ in range(height + 1)]
    for k in range(height):
        x = 1 + k % 2
        row = list(layers[k][0])
        row[x] = "_"
        layers[k][0] = "".join(row)
        row = list(layers[k + 1][0])
        row[x] = "-"
        layers[k + 1][0] = "".join(row)
    layers[0][0] = "S" + layers[0][0][1:]
    layers[1][0] = "A" + layers[1][0][1:]
    top_x = 1 + (height - 1) % 2
    row = list(layers[height][0])
    row[3 if top_x == 2 else 0] = "M"
    layers[height][0] = "".join(row)
    return layers


CIRCUITS = [
    dict(
        id="redstone-dust-staircase", name="Dust staircase (signal up or down)", nickname="dust staircase",
        tags=["transmission", "vertical signal"], source=STUDIO + "/vertical-wire",
        layers=stairs_up(5),
        desc="Redstone dust climbs the side of a block onto the dust on top of it, so a staircase of"
             " solid blocks carries a signal up one block per step. Flip the lever at the bottom and the"
             " lamp at the top lights. Dust works both ways, so the same staircase carries a signal down"
             " if you put the lever at the top. Every step must be a full solid block, and nothing solid"
             " may sit right above a dust that climbs, or the step is cut.",
    ),
    dict(
        id="redstone-dust-spiral", name="Dust spiral (signal up in a 2x2 column)", nickname="dust spiral",
        tags=["transmission", "vertical signal"], source=WIKI + "/Transmission",
        layers=spiral(2),
        desc="The staircase wound around a 2 by 2 column: each block sits one higher and a quarter turn"
             " on from the last, with dust on top, so the signal climbs eight blocks in a 2 by 2"
             " footprint. Flip the lever at the bottom; the lamp at the top lights. Works downward too."
             " Keep the spiral blocks solid and leave the middle of the column open.",
    ),
    dict(
        id="redstone-slab-ladder", name="Slab ladder (signal up only)", nickname="slab ladder",
        tags=["transmission", "vertical signal"], source=WIKI + "/Transmission",
        layers=slab_ladder(8),
        desc="Upside-down slabs in a two-wide zigzag with dust on each. Slabs are not solid for"
             " redstone, so they never cut the dust, and the signal climbs the zigzag; it cannot come"
             " back down, so the ladder is also a one-way valve. Flip the lever at the bottom and the"
             " lamp at the top lights. The slabs must be the upper half of the block.",
    ),
    dict(
        id="redstone-nor-gate", name="NOR gate", nickname="nor gate",
        tags=["logic"], source=WIKI + "/Logic",
        layers=[["A-....", ".--StM", "B-...."]],
        palette={"t": "minecraft:redstone_wall_torch[facing=east]"},
        desc="The lamp is on only while both levers are off. Either lever powers the shared line into the"
             " block, which switches off the torch on its far side. It is an OR gate followed by a NOT.",
    ),
    dict(
        id="redstone-nand-gate", name="NAND gate", nickname="nand gate",
        tags=["logic"], source=WIKI + "/Logic",
        layers=[["A-St-..", "....--M", "B-St-.."]],
        palette={"t": "minecraft:redstone_wall_torch[facing=east]"},
        desc="The lamp goes off only when both levers are on. Each lever switches off its own torch;"
             " the torches share the line to the lamp, so one lit torch is enough to keep it on.",
    ),
    dict(
        id="redstone-comparator-subtract", name="Comparator subtract mode", nickname="subtractor",
        tags=["logic"], source=STUDIO + "/comparator-subtractor",
        layers=[["Ac--------M", ".-.........", ".----B....."]],
        palette={"c": "minecraft:comparator[facing=west,mode=subtract]"},
        desc="A comparator in subtract mode outputs its back signal minus its side signal. The left"
             " lever feeds the back at full strength 15. The right lever reaches the side through five"
             " dust, arriving at 11. Back alone: 15 runs down eight dust and lights the lamp. Both on:"
             " 15 minus 11 is 4, which fades out before the lamp. Click the comparator so its front"
             " torch is lit (subtract mode).",
    ),
    dict(
        id="redstone-sticky-piston", name="Sticky piston", nickname="sticky piston",
        tags=["moving blocks"], source=STUDIO + "/piston-push",
        layers=[["A-pO"]],
        palette={"p": "minecraft:sticky_piston[facing=east]", "O": "minecraft:oak_planks"},
        desc="The simplest machine: the lever powers the dust, the dust points into the sticky piston,"
             " and the piston pushes the plank out. Turn the lever off and the sticky piston pulls the"
             " plank back. A plain piston would leave it behind.",
    ),
    dict(
        id="redstone-slime-platform", name="Slime platform", nickname="slime platform",
        tags=["moving blocks"], source=STUDIO + "/slime-platform",
        layers=[["....", "A-p.", "...."], ["..m.", "..m.", "..m."], ["..O.", "..O.", "..O."]],
        palette={"p": "minecraft:sticky_piston[facing=up]", "m": "minecraft:slime_block",
                 "O": "minecraft:oak_planks"},
        desc="Slime blocks stick to their neighbours, so a piston that pushes one slime block moves the"
             " whole row and whatever rests on it. The lever fires the sticky piston underneath the middle"
             " slime block and the three planks rise one block; switch off and they come back down."
             " Slime drags along any block touching it (except obsidian and a few others), so keep the"
             " sides and the underside of the outer slime blocks clear.",
    ),
]


def structure(layers: list[list[str]], palette: dict) -> nbtlib.File:
    sy, sz, sx = len(layers), len(layers[0]), max(len(r) for layer in layers for r in layer)
    states, index, blocks = [], {}, []
    for y, layer in enumerate(layers):
        for z, row in enumerate(layer):
            for x, ch in enumerate(row):
                state = palette[ch]
                if state is None:
                    continue
                if state not in index:
                    index[state] = len(states)
                    states.append(state)
                blocks.append(((x, y, z), index[state]))

    def entry(state: str) -> nbtlib.Compound:
        name, _, rest = state.partition("[")
        out = nbtlib.Compound({"Name": nbtlib.String(name)})
        if rest:
            out["Properties"] = nbtlib.Compound(
                {k: nbtlib.String(v) for k, v in (p.split("=") for p in rest[:-1].split(","))})
        return out

    return nbtlib.File({
        "DataVersion": nbtlib.Int(4903),
        "size": nbtlib.List[nbtlib.Int]([nbtlib.Int(sx), nbtlib.Int(sy), nbtlib.Int(sz)]),
        "palette": nbtlib.List[nbtlib.Compound]([entry(s) for s in states]),
        "blocks": nbtlib.List[nbtlib.Compound]([
            nbtlib.Compound({"pos": nbtlib.List[nbtlib.Int]([nbtlib.Int(v) for v in p]), "state": nbtlib.Int(i)})
            for p, i in blocks]),
        "entities": nbtlib.List[nbtlib.Compound]([]),
    }, root_name="")


def build_one(c: dict, tmp: Path, note: str = " Built from the classic design; not yet checked in game.") -> Path:
    """Write one circuit as a library stamp in library/redstone, with its tags, nickname and materials."""
    palette = {**COMMON, **c.get("palette", {})}
    src = tmp / f"{c['id']}.nbt"
    structure(c["layers"], palette).save(src, gzipped=True)
    root, _ = convert(src)
    root["Metadata"]["Name"] = nbtlib.String(c["name"])
    root["Metadata"]["Author"] = nbtlib.String("Buildprint")
    out = LIB / c["id"]
    save_stamp(root, out, c["id"], "redstone", DEFAULT_JAR, name=c["name"],
               description=c["desc"] + note, author="Buildprint", source=c["source"])
    stamp_path = out / "stamp.json"
    stamp = json.loads(stamp_path.read_text(encoding="utf-8"))
    stamp.update({"tags": ["redstone", "circuit", *c["tags"]], "nickname": c["nickname"]})
    stamp_path.write_text(json.dumps(stamp, indent=2) + "\n", encoding="utf-8")
    generated(out, "materials.json", create=True).write_text(
        json.dumps({"items": materials_for_schem(out / "schematic.schem", DEFAULT_JAR, roles=True)}, indent=2)
        + "\n", encoding="utf-8")
    return out


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        for circuit in CIRCUITS:
            build_one(circuit, Path(tmp))
