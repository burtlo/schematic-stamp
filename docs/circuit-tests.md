# Circuit tests

A circuit test file sits beside a schematic and says what the circuit should do. `stamp test` builds the schematic in
a real headless Minecraft server (the redstone bench), drives its inputs the way a player would, and checks its
outputs tick by tick. The schematic itself is never changed, so you can share or keep the tests separately.

```
my-door.litematic         the schematic, as Litematica or WorldEdit saved it
my-door.circuit.json      its tests: ports and tests
```

A library stamp's test file is `library/<category>/<id>/schematic.circuit.json`. When a stamp has one, it is used in
place of the `circuit` section that older stamps keep in `stamp.json`.

## Commands

| Command | What it does |
| --- | --- |
| `npm run stamp -- test` | Runs every redstone stamp in `library/redstone` that has tests (about 25 s for 60 circuits). |
| `npm run stamp -- test <paths>` | Runs schematics, `.circuit.json` files, stamp folders, or every schematic with tests in a folder. |
| `npm run stamp -- circuit new <schematic>` | Writes a starter test file. Finds levers, buttons, plates and daylight sensors (inputs) and lamps, pistons, droppers and dispensers (outputs), runs the circuit once, and records its state at rest as the first test. |
| `npm run stamp -- circuit split` | Writes `schematic.circuit.json` for each library stamp from its `stamp.json`. A file that is already there is kept. |
| `npm run stamp -- examples --list` | Lists the example circuits in `examples/redstone`. |
| `npm run stamp -- examples` | Copies the examples into `library/redstone`. A stamp already in your library is never replaced. |
| `npm run stamp -- check --bench` | All checks, with every circuit test. |

The bench needs Java 21+ and runs the Gradle build in `buildprint-voice/`; the first run downloads Minecraft and
Fabric (drop `--offline` from `circuit_tests.run_bench` if your Gradle cache is empty). The report is written to
`build/bench/report.json`.

## The file

```json
{
  "format": "stamp-circuit/1",
  "name": "NAND gate",
  "schematic": "schematic.schem",
  "description": "What it is for and how it works.",
  "ports": [
    { "name": "A", "kind": "input",  "x": 0, "y": 1, "z": 0, "block": "lever", "description": "lever: flip it on or off" },
    { "name": "B", "kind": "input",  "x": 0, "y": 1, "z": 2, "block": "lever" },
    { "name": "Q", "kind": "output", "x": 6, "y": 1, "z": 1, "block": "redstone_lamp" }
  ],
  "signals": ["A on, B on → Q off"],
  "tests": [
    { "name": "truth table", "description": "Every lever combination.",
      "truth": { "in": ["A", "B"], "out": ["Q"], "rows": ["00:1", "01:1", "10:1", "11:0"] } }
  ]
}
```

**Ports** are named blocks in schematic coordinates (x across, y up, z south, from the schematic's corner).
`kind` is `input` or `output`. Other keys (`facing`, `join`, `attach`, `drives`) are for the voice mod's wiring.

How the bench drives and reads them:

| Port block | As an input | As an output |
| --- | --- | --- |
| lever | 0/1: pulled the way a player would | 1 while on |
| button | `press` it | 1 while pressed |
| pressure plate | 0/1: an armour stand stands on it | 1 while pressed |
| daylight sensor | 0/1: the time is set to midnight or noon | |
| chest, hopper, barrel | 0–15: filled so a comparator reads that strength | |
| lamp | | 1 while lit |
| piston | | 1 while extended |
| dust, repeater, comparator, torch | | 1 while powered |
| hopper | | 1 while unlocked |

An output port with `"reads": "block"` reads 1 while any block is in that spot, whatever block it is, and 0 while it
is empty or a piston is still moving the block. Use it for the blocks of a piston door.

**Tests** run one after another on the same build, each after the one before. A test has a `name`, an optional
`description`, and a `truth` table or a list of `steps`.

- `truth`: `in` and `out` name ports; each row is `inputs:outputs`, one hex digit per port. `ticks` per row
  (default 30) is how long to wait before checking.
- `steps`, in order:

| Step | Meaning |
| --- | --- |
| `{"set": {"A": 1}}` | Put inputs into a value. |
| `{"run": 20}` | Let 20 ticks pass (20 ticks is a second). |
| `{"expect": {"Q": 1}}` | Outputs must have these values now. |
| `{"press": "B"}` | Press a button (or pull a lever, or step on a plate). |
| `{"bump": "O"}` | Fire an observer, or grow the plant at a plant port. |
| `{"mark": "Q"}` then `{"changed": {"Q": 1}}` | Q must have changed (1) or not (0) since the mark. |
| `{"count": {"out": "Q", "ticks": 100, "toggles": [2, 2]}}` | Over 100 ticks Q switches 2 times (`on` [min, max] counts ticks it was on). |
| `{"window": {"ticks": 80, "toggles": {"H1": [2, 2], "H2": [0, 0]}}}` | Several outputs over one window. |
| `{"seen": {"QA": 1, "QB": 0}, "ticks": 60}` | Within 60 ticks QA comes on at least once and QB never does. |
| `{"give": "minecraft:glass_bottle", "at": "D", "amount": 3}` | Put items into a container port. |
| `{"items": {"OUT": [3, 3]}, "ticks": 400}` | Within 400 ticks the container holds 3 items. A double chest counts as one, unless each half is a port of its own. |
| `{"vibrate": "container_open", "at": "N"}` | A vibration at a port (step, container_open/close, block_activate/deactivate, block_change, block_place). |
| `{"drops": "D"}` | Report loose items and container contents near a port (a debugging aid; it always fails, to show the list). |
| `{"note": "..."}` | A comment; does nothing. |

Before the tests, every block reacts to its neighbours and the circuit settles for 60 ticks, standing on a stone
floor so nothing falls.

## Writing tests for your own circuit

1. `npm run stamp -- circuit new my-door.litematic` finds the ports and records the circuit at rest.
2. Rename the ports (`IN1` → `button`), add `description`s, and delete ports that are not really inputs or outputs.
3. Write what the circuit should do as tests: a `truth` table for logic, `steps` with `press`, `count` and
   `seen` for anything with timing.
4. `npm run stamp -- test my-door.circuit.json`. A failure names the test, the tick and the values; the report holds
   a snapshot of every block at that moment.

The examples in `examples/redstone` show each kind of test; see its README.
