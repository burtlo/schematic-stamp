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
  A cell can follow one block state property with `"prop"`: `{"name": "dust#2.power", "x": 2, "y": 1, "z": 0,
  "prop": "power"}` reads the dust's 0–15 power, `"lit"` a lamp's on/off, `"delay"` a repeater's delay. Without
  `prop` it reads on/off the way a port does. `"hidden": true` keeps a watch recorded but off the viewer's timeline.
- `breakpoints`: moments where the bench records every port's and watched cell's value and a snapshot of every block
  that has state. Each takes an optional `name`, and one of:
  - `{"at": 120}`: a tick;
  - `{"when": {"H": 0}}`: the first tick a condition holds (again each time it starts holding). Values can compare:
    `{"when": {"Q": ">0", "P": ">=8"}}` (`=`, `!=`, `>`, `>=`, `<`, `<=`); every condition must hold;
  - `{"changes": "D"}`: every change of a port or watched cell;
  - `{"when": {"L1": 1}, "every": true}`: every tick the condition holds, not only when it starts to hold.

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

Open a redstone stamp that has a test file: a **Circuit** toolbar appears at the bottom of the view, between the two
side columns. It has the last run's result, two workspaces (**Debugger** and **Test Builder**), a test picker, and
**▶ Run** and **Save**. Pick a workspace to open the panel:
- ▾ folds the panel down to the toolbar; the 3D view keeps showing the run.
- × stops debugging and shows the schematic as saved.
- Drag the panel's top edge to make it taller or shorter.
- The 3D view stays live above the panel and centres its picture in the space left.

Each workspace starts with a short help line (*Hide help* tucks it away; **?** brings it back).

The circuit's **inputs** are what you change (a lever, a button, a daylight detector, a chest) and its **outputs** are
what it does (a lamp, a piston). Each has a letter in the test file, and the debugger names them by their block too:
*Lever A*, *Daylight detector D*, *Lamp L1*.

The usual loop:

A test without a name in the file is called by its number and kind: the night light's built-in test is *Test 1:
truth table*. In the Debugger, the replay shows the running test's script under the step line, with the step at the
current tick highlighted; click a step to go to it.

1. **Test Builder.** The saved tests are listed at the left, each with its size, its planned length and ✓ or ✗ from
   the last run. **+ New** starts a test; pick one to open it. Its **Name** and **Description** are at the top (typing
   a name renames it), with **⧉ Duplicate** and **Delete**.

   A test is a sequence of instructions, one row each, numbered and coloured by type:
   - **SET** (blue) changes an input: turn *Lever A* on, make it *night*, put 3 items in *Chest C*, or switch the
     row to *press* for a button. **+ input** changes another input at the same moment;
   - **WAIT** (grey) lets ticks pass. Type ticks or seconds; each fills in the other (20 ticks is a second);
   - **EXPECT** (purple) checks an output: *Lamp L1 is on*, or a power from 0 to 15 for dust. **+ output** checks
     another at the same moment;
   - **NOTE** writes a line in the log. Rarer steps (`changed`, `count`, `mark`…) show in words with their JSON,
     editable in place.

   Every row is edited where it is: pick another input or output, change a value or the ticks. Drag ⠿ to move a row
   (or use ↑ ↓), ⧉ duplicates it and × deletes it. Hover between two rows and press **+** to insert a SET, WAIT,
   EXPECT or note there; the buttons under the sequence add one at the end. With a block selected they offer
   *+ SET* or *+ EXPECT* for it (any block can be checked, not just outputs: the test watches it), and after a run
   *+ EXPECT outputs as at tick N* checks every output as the replay has it. Each row shows when it starts
   (*+1.5 s*), and the summary above counts the instructions of each type and adds up the planned waits. A test
   with no EXPECT always passes, and the builder says so.

   A truth table shows as a table. **Edit as instructions** writes each row out as SET, WAIT, EXPECT, which the
   bench plays exactly as it played the table. Instructions are saved in the bench's own format (`set`, `press`,
   `run`, `expect`…), so tests written by hand or before the builder open and run unchanged.
2. **▶ Run test** plays the open test in a real Minecraft server in the background (nothing in your own world
   changes); **▶ Run** in the toolbar plays the test picked there, or all of them. It takes 15–30 seconds, and you
   stay in the workspace you are in. Afterwards each row shows the tick it ran at, and each EXPECT ✓ (green) or ✗
   (red); click the tick to see it in the Debugger. Green and red only ever mean a result. Editing a test clears its
   results until it runs again.
3. **Debugger.** While you debug, the stamp's right column turns into a **Debug** panel holding the map and the
   inspector, with a **Selected** panel at the bottom right where the block info usually sits (the shopping list,
   settings and block info come back with **Exit debug**). That leaves the whole dock to
   the replay of the last run, as a timeline like a logic analyzer's:
   - one row per signal, grouped as **Inputs**, **Outputs**, **Watches** and the **Selected** block, with its value
     at the playhead beside its name. On/off blocks draw as a high or low line, redstone power as steps from 0 to 15,
     other numbers (a repeater's delay, a composter's level) as labelled steps. Hover an edge or a step for its tick
     and state. Comparing where the edges fall shows propagation delays: in the repeater clock the dust powers at
     tick 61, *Repeater #1* at 68, *Repeater #3* at 76 and *Repeater #4* at 84;
   - the **Test** row shows what the test did at each tick: ▶ a test starts, ◆ it changes an input, ✓ a check passed,
     ✗ a check failed (red, at the tick it failed, in words: "Lamp L1 should be off but is on"), ⏸ a pause point hit.
     Click one to jump there;
   - click or drag anywhere on the tracks to move the playhead; the 3D view, the map and the inspector follow it;
   - controls: ⏮ start, ◂◆ previous event, **−1** previous tick, ▶ play/pause, **+1** next tick, ◆▸ next event,
     ⏭ end, and the speed (¼× to 8×; 1× is the game's 20 ticks a second). Play stops at a pause point or a failed
     check, like a debugger's continue. **−** / **Fit** / **+** (or Ctrl + wheel) zoom the timeline;
   - the tick shows as *tick 76 / 259 · 3.80 s of 12.95 s*;
   - before the first test (tick 60) the bench has built the circuit and lets it settle. Every run starts at noon in
     clear weather, so a daylight detector reads the same each time;
   - picking a test in the toolbar jumps to where it starts; *All events* below lists every mark in words.

   The timeline uses what the bench already records (every block's state changes, the outputs' and watches' readings
   and the step log), so it needs no extra instrumentation.

   The **Circuit map**, at the top of the Debug panel, is the circuit drawn flat in 2D: each layer of blocks seen
   from above (north at the top) as redstone symbols, live at the playhead. Its cells grow to fill the panel's width:
   - pick a layer from the list (*Layer 3 of 18 (bottom)*), step with ▾ ▴, or choose **All layers**; all of them are
     tiled side by side in as many columns as fit, to take the least height; selecting a block elsewhere turns the
     map to its layer, and ★ marks its layer in the list;
   - dust glows and shows its power, daylight detectors and pressure plates their power, torches and lamps light up,
     repeaters show their delay and point the way the signal goes;
   - each block shows its id (*#2*), ports their name: inputs edged in blue, outputs in yellow; the selected block is
     outlined in yellow, a pink dot marks a watched block and an orange square one with a pause point (the key is
     under the map);
   - click a block to select it everywhere (3D view, inspector, timeline row), right-click it for watch and pause
     actions;
   - click **Circuit map** (or **Inspector**) to fold that section away; the choice is remembered.

   Keys: `,` `.` step, `[` `]` previous and next point, `Home` `End` the start and the end, `P` plays.
4. **Save** (in the Test Builder or the toolbar) writes the file.

**Every block has an id.** Each block that carries, makes or reacts to a signal (dust, torches, repeaters, lamps,
pistons, levers…) is numbered per kind from the saved schematic: `lamp#1`, `lamp#2`, `dust#3`, shown as *Lamp #2*.
Numbers go in reading order: bottom layer first, then north to south, then west to east. They don't change during
the replay. A port's block is always shown by its port name (*Lamp L1*, tagged *output*), never by its number,
so in the night light the lamps read *Lamp L1* to *Lamp L3*, while the dust, which has no ports, reads *Dust #1*
to *Dust #3*. A block that is not a port keeps its number (*Lamp #2*).

**One selection everywhere.** Click a block in the 3D view, on the map, in the Blocks list, or on a replay pill. It is
- outlined in yellow in the 3D view, with a tag hanging off its top corner naming it ("Lamp L1") and giving its state at the current tick;
- outlined in yellow in the 3D view;
- ringed on the map;
- highlighted in the lists;
- given a pill on the replay;
- offered as *+ SET* or *+ EXPECT* in the Test Builder.
Selecting never switches workspace, and **Esc** clears it. The selection card shows the block's id, its port if it
has one, where it is, and its state at the replay's tick ("lit", "power 11", "delay 2, locked").

**Watching and pausing** happens on the selected block, in the **Selected** panel at the bottom right.

- Select a block (3D view, map, timeline or the Blocks list). The Selected panel heads it like a row of the Blocks list: name, input or output, state, and position
  (x,y,z), the same four columns every block row uses. Below that it shows its state now,
  its state before its last change and the tick it changed (click it to go there).
- **Property** picks what to follow: a lamp's *lit*, dust's *power (0–15)*, a repeater's *powered* or *delay*.
  **Watch** is a toggle with an eye: closed (*Not watched*) or open (*Watching*), which adds it to the timeline as
  its own row under *Watches*. Property, Watch and Pause sit in fixed rows, so their controls stay in one place
  from block to block.
- **Pause** sets a pause point (a *breakpoint* in the test file) on that property: *when it changes*, *when it becomes*
  a value, *while it equals* one (every tick it does), *when it goes above* or *when it drops below* one. Its hits
  show as ⏸ on the timeline's Test row straight away, and ▶ play stops at them. The value starts from the block as
  it is at the playhead (for on/off, the other value, so it stops at the next change); **Add pause point** adds it.
  The block's own pause points are listed under it to edit or remove.
- Right-click a block in the 3D view or on the map for a quick menu: watch a property, pause when it changes, pause
  when it turns on (or gets power).
- *Watches* lists every watch: the eye (open or closed) shows or hides its row, ▲ ▼ reorder the rows, × removes it.
- *Pause points* lists every pause point (add them from the Selected panel), each editable in place: on/off, which block, the condition and the value,
  how many times it hit (click to go to the first), and under *more* a name, one test only, some hits only (`2`,
  `2-4`) or *log only* (notes the values without stopping). *Pause on a failed check* makes ▶ play stop at a failed
  check too (on by default).
- In the Test Builder, *+ EXPECT* works for any selected block, not just outputs: the test watches it and the bench
  checks it.
- **▶ Run** records the blocks at each pause point.

**Save** writes `schematic.circuit.json` with your tests, watches and pause points, and keeps the old file in
`build/bench/backups/`. Nothing is written until you save.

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
