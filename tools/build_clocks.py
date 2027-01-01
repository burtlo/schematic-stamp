"""Redstone clocks side by side: how fast they run, whether you can change that, how hard they are on the
game, and how much noise they make.

Builds the hand-made clocks into library/redstone with their ports and bench tests, then writes a short
"facts" table onto every clock stamp (Cubiq's clocks too), which the viewer shows beside the stamp.
Run from tools/ with PYTHONPATH=., then check them in game:
  buildprint-voice> gradlew.bat runBench --offline -PbenchOnly=redstone-torch-clock,redstone-copper-bulb-clock
"""
import json
import tempfile
from pathlib import Path

from build_circuits import LIB, WIKI, build_one

CHECKED = " Checked in game on the redstone bench."

CLOCKS = [
    dict(
        id="redstone-torch-clock", name="Torch clock (adjustable, with an off switch)", nickname="torch clock",
        tags=["clock"], source=WIKI + "/Clock_circuit",
        # Bottom layer, rows north to south, west to east: lamp; lever, block, torch, dust; the loop back.
        layers=[["..M..", "aSt-.", ".r.-.", ".-R-."]],
        palette={
            "a": "minecraft:lever[face=wall,facing=west]",
            "t": "minecraft:redstone_wall_torch[facing=east]",
            "r": "minecraft:repeater[facing=south,delay=4]",
            "R": "minecraft:repeater[facing=east,delay=4]",
        },
        desc="A redstone torch on a block, with its own signal run back into that block through two"
             " repeaters: the torch turns itself off, the signal fades, it turns back on, forever. The lamp"
             " beside the torch blinks with it. Set the repeaters to change the speed: each tick of delay"
             " slows it down, and more repeaters in the loop slow it further. Flip the lever on the block to"
             " stop it with the lamp off. Keep it slow: a torch that switches more than about eight times in"
             " three seconds burns out (it hisses, smokes and stays off for a while).",
        ports=[
            dict(name="A", kind="input", x=0, y=1, z=1, facing="west", block="lever",
                 description="lever: on stops the clock, off lets it run", join="replace", attach="east", drives="east"),
            dict(name="Q", kind="output", x=2, y=1, z=0, facing=None, block="redstone_lamp",
                 description="redstone lamp: blinks with the clock", join="replace", attach=None, drives=None),
        ],
        signals=["Turn A on; Q stays off.", "Turn A off; Q blinks 6 to 16 times in 200 ticks.", "Turn A on again; Q stops, off."],
        tests=[{"steps": [
            {"set": {"A": 1}}, {"run": 60}, {"expect": {"Q": 0}},
            {"set": {"A": 0}}, {"count": {"out": "Q", "ticks": 200, "toggles": [6, 16]}},
            {"set": {"A": 1}}, {"run": 60}, {"expect": {"Q": 0}},
        ]}],
    ),
    dict(
        id="redstone-copper-bulb-clock", name="Copper bulb clock (the light is the clock)", nickname="bulb clock",
        tags=["clock"], source=WIKI + "/Copper_Bulb",
        # Bulb, observer watching it, dust from the observer's back; the loop round to a repeater under the bulb.
        layers=[["LO-", "r.-", "---"]],
        palette={
            "L": "minecraft:waxed_copper_bulb[lit=false,powered=false]",
            "O": "minecraft:observer[facing=west]",
            "r": "minecraft:repeater[facing=south,delay=1]",
        },
        desc="A copper bulb switches on or off each time it gets a new signal. The observer watches the bulb,"
             " so every change makes it send a pulse round the loop and back into the bulb, which changes it"
             " again: the bulb itself is the light that blinks. Bump the observer (or place it last) to start"
             " it; break the dust to stop it. Turn the repeater up to slow it. The bulb is waxed so it never"
             " dims with age. Every switch clicks, so it is loud next to a bed.",
        ports=[
            dict(name="S", kind="input", x=1, y=1, z=0, facing="west", block="observer",
                 description="observer: bump it (or place it) to start the clock", join="none", attach=None, drives=None),
            dict(name="Q", kind="output", x=0, y=1, z=0, facing=None, block="waxed_copper_bulb",
                 description="waxed copper bulb: the blinking light", join="none", attach=None, drives=None),
        ],
        signals=["Bump S; Q blinks 5 to 60 times in 100 ticks."],
        tests=[{"steps": [{"bump": "S"}, {"count": {"out": "Q", "ticks": 100, "toggles": [5, 60]}}]}],
    ),
]

# Speed, can you change it, how hard it is on the game, and how loud: short enough for a table row.
FACTS = {
    "redstone-observer-clock": [
        ["Speed", "Fastest: 5 pulses a second"],
        ["Adjust", "No"],
        ["Lag", "Highest here: a block update every 2 ticks, forever"],
        ["Noise", "Silent (what it drives may click)"],
        ["Start / stop", "Starts when placed; break an observer"],
    ],
    "redstone-comparator-clock": [
        ["Speed", "Very fast flicker"],
        ["Adjust", "Barely: longer dust gives longer pulses"],
        ["Lag", "Medium: comparators update every pulse"],
        ["Noise", "Silent"],
        ["Start / stop", "Lever"],
    ],
    "redstone-repeater-clock": [
        ["Speed", "1 pulse every 1.6 s as built"],
        ["Adjust", "Yes: repeater delays, more repeaters"],
        ["Lag", "Low"],
        ["Noise", "Silent"],
        ["Start / stop", "Button starts it; break dust to stop"],
    ],
    "redstone-torch-clock": [
        ["Speed", "1 blink every 1.8 s as built"],
        ["Adjust", "Yes: repeater delays, more repeaters"],
        ["Lag", "Low"],
        ["Noise", "Silent (a burnt-out torch hisses)"],
        ["Start / stop", "Lever on the block"],
    ],
    "redstone-copper-bulb-clock": [
        ["Speed", "Fast: about 3 blinks a second"],
        ["Adjust", "Yes: turn up the repeater"],
        ["Lag", "Low"],
        ["Noise", "Loud: the bulb clicks every switch"],
        ["Start / stop", "Bump the observer; break dust to stop"],
    ],
}


def write_circuit(folder: Path, clock: dict) -> None:
    stamp_path = folder / "stamp.json"
    stamp = json.loads(stamp_path.read_text(encoding="utf-8"))
    ports = ", ".join(f"{p['kind'][:2] if p['kind'] == 'input' else 'out'} {p['name']} ({p['block'].replace('_', ' ')})"
                      for p in clock["ports"])
    stamp["description"] = (clock["desc"] + CHECKED + f" Ports: {ports}. Signals (20 ticks is 1 second): "
                            + " ".join(clock["signals"]))
    stamp["circuit"] = {"library": "buildprint", "ports": clock["ports"], "signals": clock["signals"], "tests": clock["tests"]}
    stamp_path.write_text(json.dumps(stamp, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def write_facts(lib: Path = LIB) -> None:
    for stamp_id, facts in FACTS.items():
        stamp_path = lib / stamp_id / "stamp.json"
        if not stamp_path.exists():
            print(f"skip facts for {stamp_id}: not in the library")
            continue
        stamp = json.loads(stamp_path.read_text(encoding="utf-8"))
        stamp["facts"] = facts
        tags = stamp.get("tags") or []
        if "clock" not in tags:
            stamp["tags"] = [*tags, "clock"]
        stamp_path.write_text(json.dumps(stamp, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        for clock in CLOCKS:
            out = build_one(clock, Path(tmp), "")
            write_circuit(out, clock)
            print(f"built {clock['id']}")
    write_facts()
