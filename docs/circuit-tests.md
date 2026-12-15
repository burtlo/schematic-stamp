# Circuit tests

A circuit test file sits beside a schematic and says what the circuit should do. `stamp test` builds the schematic in
a real headless Minecraft server (the redstone bench), drives its inputs the way a player would, and checks its
outputs tick by tick. The schematic itself is never changed, so you can share or keep the tests separately.

```
my-door.litematic         the schematic, as Litematica or WorldEdit saved it
my-door.circuit.json      its tests: ports, tests, and what to watch while debugging
```

A library stamp's test file is `library/<category>/<id>/schematic.circuit.json`. When a stamp has one, it is used in
place of the `circuit` section that older stamps keep in `stamp.json`.

## Commands

| Command | What it does |
| --- | --- |
| `npm run stamp -- test` | Runs every redstone stamp in `library/redstone` that has tests (about 25 s for 60 circuits). |
| `npm run stamp -- test <paths>` | Runs schematics, `.circuit.json` files, stamp folders, or every schematic with tests in a folder. |
| `npm run stamp -- test --trace <paths>` | Also records every block change on every tick, for the viewer's circuit debugger. |
| `npm run stamp -- test <path> --circuit FILE` | Runs one stamp or schematic with the tests in FILE instead of its own. |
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
  ],
  "debug": {
    "watch": ["Q", { "name": "torch", "x": 3, "y": 1, "z": 1 }],
    "breakpoints": [{ "name": "lamp goes out", "when": { "Q": 0 } }]
  }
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
| `{"items": {"OUT": [3, 3]}, "ticks": 400}` | Within 400 ticks the container holds 3 items. |
| `{"vibrate": "container_open", "at": "N"}` | A vibration at a port (step, container_open/close, block_activate/deactivate, block_change, block_place). |
| `{"drops": "D"}` | Report loose items and container contents near a port (a debugging aid; it always fails, to show the list). |
| `{"note": "..."}` | A comment; does nothing. |

Before the tests, every block reacts to its neighbours and the circuit settles for 60 ticks, standing on a stone
floor so nothing falls.

**Debug** is optional:

- `watch`: ports, or named cells `{name, x, y, z}`, whose value and block state are recorded every time they change.
- `breakpoints`: moments where the bench records every port's and watched cell's value and a snapshot of every block
  that has state. Each takes an optional `name`, and one of:
  - `{"at": 120}`: a tick;
  - `{"when": {"H": 0}}`: the first tick a condition holds (again each time it starts holding). Values can compare:
    `{"when": {"Q": ">0", "P": ">=8"}}` (`=`, `!=`, `>`, `>=`, `<`, `<=`); every condition must hold;
  - `{"changes": "D"}`: every change of a port or watched cell.

  and optionally `"test": "truth table"` (only during that test), `"hits": 2` (only the second time it is hit;
  `[2, 4]` for the second to the fourth) and `"log": true` (a logpoint: record the values, no block snapshot).
- `trace: true`: record every block change in the circuit's box, tick by tick (the same as `test --trace`).

`stamp test` prints each hit with the values at that moment, and each watch's changes; the report has the snapshots
in full.

To debug without editing the test file, add watches and breakpoints on the command line. They are added to those in
the file, and a breakpoint only applies to circuits that have the ports it names:

```
npm run stamp -- test my-door.circuit.json --watch Q --watch torch=3,1,1 --break "Q=1" --break "~D#2" --log "P>=8" --break 120
```

| Option | Means |
| --- | --- |
| `--watch Q`, `--watch 3,1,1`, `--watch torch=3,1,1` | Watch a port, or the block at x,y,z (named torch). |
| `--break 120` | Break at tick 120. |
| `--break "Q=1"`, `--break "Q>=8&P=0"` | Break when the condition starts to hold. |
| `--break "~D"` | Break every time D changes. |
| `...#2`, `...#2-4` | Only on the second hit, or the second to the fourth. |
| `--log ...` | The same, but only print the values. |

## The circuit debugger in the viewer

Open a redstone stamp that has a test file: a **Circuit debugger** bar appears at the bottom of the view. It works
like a code debugger, with the circuit's run in Minecraft as the program.

**Timeline.** The last bench run of the stamp, tick by tick.

- The slider and ◀ ▶| move a tick; ▶ plays at 20 ticks a second; ▶▶ *continues* to the next breakpoint or failure;
  ⏮ ⏭ jump to the previous or next mark.
- Marks are test starts (blue), breakpoints (amber), logpoints (purple) and failures (red), on the slider and listed
  below it.
- The pills show every output and watch at that tick; a lit pill is on.
- The 3D view shows the blocks as the game had them at that tick: powered dust, lit lamps, extended pistons.
- Keys: `,` and `.` step, `[` and `]` jump between marks, `P` plays or pauses, `C` continues.

**Breakpoints & watches.**

- **＋ Pick a block**, then click any block in the view: watch it, break when it changes, or break when it turns on.
  Watched and breakpoint blocks are outlined in pink.
- 👁 watches a port, ⏸ breaks on its change; **＋ Breakpoint** adds one to edit.
- Each breakpoint row:
  - an on/off box and a name;
  - *when* a port or watch meets a condition (`=`, `!=`, `>`, `>=`, `<`, `<=`), *on change of* one, or *at tick*;
  - the test it is limited to and which hits count (`2`, `2-4`);
  - *log*, to make it a logpoint;
  - a link to its first hit.
- The timeline shows where breakpoints hit as soon as you edit them, worked out from the last run. **Run on bench**
  then records the block snapshots of every hit.

**Build a test.** Name it, then add steps: set an input, press a button, run some ticks, add a note, or **expect the
outputs at tick N**. That last one turns what the run shows at the tick you are on into an `expect` step, so you can
step to the moment that is right and make it the test. **Add to the test file** keeps it; the list below shows the
file's tests (× removes one).

**Run on bench** runs the stamp in the headless server with your edits: the file's tests, then the test you are
building, with a trace. It takes 15–30 seconds. Then the timeline shows the new run, any new block models are baked,
and *Bench output* holds what `stamp test` printed. **Save** writes `schematic.circuit.json` with your tests, watches
and breakpoints, and keeps the old file in `build/bench/backups/`. Nothing is written until you save.

Run and Save need the dev server (`npm run dev` in `web/`). With the built viewer (`open_viewer.py`) the debugger
steps through the last run and edits breakpoints, but cannot run or save. A run from the command line
(`stamp test --trace`) shows up too; run `npm run stamp -- build --only web-assets` after it so the viewer has models
for every state it went through (the viewer's own runs do this for you).

## Writing tests for your own circuit

1. `npm run stamp -- circuit new my-door.litematic` finds the ports and records the circuit at rest.
2. Rename the ports (`IN1` → `button`), add `description`s, and delete ports that are not really inputs or outputs.
3. Write what the circuit should do as tests: a `truth` table for logic, `steps` with `press`, `count` and
   `seen` for anything with timing.
4. `npm run stamp -- test my-door.circuit.json`. A failure names the test, the tick and the values; the report holds
   a snapshot of every block at that moment.
5. Where it goes wrong, open the stamp in the viewer's circuit debugger: watch and break on blocks, step through the
   run, build the missing tests from what you see, run them and save. Or add a `debug` section by hand.

The examples in `examples/redstone` show each kind of test; see its README.
