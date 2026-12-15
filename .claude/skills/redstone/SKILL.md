---
name: redstone
description: Read, check, fix or design redstone circuits in this repo (library/redstone stamps, their ports and tests, and the voice mod's wire router). Use before changing a redstone stamp, adding a circuit, editing circuit.ports or circuit.tests, or touching WireRouter.
---

# Redstone work in schematic-stamp

Never trust a circuit you have not run. Lint first (seconds, no game), then run the bench: it runs every circuit's
tests in a real headless Minecraft 26.3 server, so a passing run is the evidence; a clean lint, a render or a
reading of the layout is not.

## The loop

1. **Read it as text.** `.venv/Scripts/python.exe tools/schem_layers.py library/redstone/<id>` prints the legend,
   the ports, and one grid per layer (x across, z down, layers bottom to top).
2. **Know what it should do.** The circuit test file beside the schematic (`schematic.circuit.json` in a stamp,
   `<name>.circuit.json` beside any `.schem`/`.litematic`) holds `ports` (name, kind, x/y/z, block, join, attach,
   drives), `tests` and optional `debug`; it wins over the older `circuit` section in `stamp.json`. Full format:
   `docs/circuit-tests.md`. Test forms:
   - `truth`: `in`, `out`, `rows` like `"01:1"`, one hex digit per port; optional `ticks` per row (default 30).
   - `steps`: `set` {port: value}, `run` n ticks, `expect` {port: value}, `press` port, `bump` port, `mark` port,
     `changed` {port: 0|1} (compared with the last mark), `count` {out, ticks, `on` [min,max] or `toggles` [min,max]}.
   - Values: levers, plates and the daylight sensor take 0/1; chests and hoppers take the comparator strength 0–15.
     Outputs read 1 for a lit lamp, an extended piston, powered dust, or an unlocked hopper.
3. **Lint it.** `.venv/Scripts/python.exe tools/redstone_lint.py library/redstone/<id>` (or `--category redstone`).
   Errors mean it cannot work as built; fix them before running anything:
   - `unsupported`: dust, a repeater, comparator, torch, switch or plate with nothing to stand or hang on
     (the bottom layer counts as standing on the ground).
   - `on-piston`: dust or a part on top of a piston; it pops off when the piston extends.
   - `port-block`, `port-kind`, `test-port`, `test-row`: ports that do not match the blocks, or tests that name
     ports the stamp lacks or have rows of the wrong length.
   Warnings are likely mistakes to look at: `signal-fades` (dust more than 15 from any source, assuming every
   source is on), `diode-input-empty` / `diode-output-empty` (a repeater or comparator facing nothing),
   `observer-sees-piston` (a piston pushes into the spot an observer watches, which can loop).
   The linter is a first pass: it assumes every source is on and does not model timing, so only the bench proves
   behaviour. Its rules are pinned in `tools/test_redstone_lint.py`; add a case when the bench teaches a new one.
4. **Run it.** `npm run stamp -- test library/redstone/<id>` (or any schematic, test file or folder; no path runs
   all of library/redstone, about 25 s). It skips the wire scenarios; for those run `./gradlew.bat runBench --offline`
   from `buildprint-voice/`. A new circuit gets a first test file from `npm run stamp -- circuit new <schematic>`.
5. **Read the report.** `build/bench/report.json` (`buildprint-voice/redstone-bench/report.json` for a direct
   `runBench`): per circuit `passed`, `failures` (tick, test name, message, and `blocks`, a snapshot of every stateful
   block at that moment in stamp coordinates), `outputs` (each output's changes as `tick:value`), `log` (each step
   with the tick it finished), and with `debug` set `watch`, `snapshots` (breakpoints) and `trace`. `wires.json` has
   the same for wires. To see it, run with `--trace` and open the stamp in the viewer: the circuit debugger steps
   through it tick by tick (it can also run the bench and save the test file under `npm run dev`).
6. **Fix and run again** until it passes, then re-render (`tools/render_ingame_preview.py --schem <dir>`,
   `tools/make_thumbs.py --category redstone --force`, `web: npm run generate-guides`).

To prove a check is live, break a copy and point the bench at it: `-PbenchLibrary=<folder with stamp dirs>`.

## How the bench builds things

- Each circuit sits on its own stone floor (nothing falls; sand and gravel need it), then every block reacts to its
  neighbours and the circuit settles for 60 ticks before the tests.
- Levers are pulled and buttons pressed the way a player would; a pressure plate gets an armour stand on it;
  containers are filled with cobblestone to the asked strength; daylight sets the time.
- `bump` on an observer fires it; on a plant port it grows the plant into that spot (a plant already there is
  silently taken away first).
- The wire test plans every wire with the voice mod's own `WireRouter` and builds it piece by piece, each piece shaped
  by its neighbours as a player's placement would be. It reruns the circuit's own tests through the wire for every
  switch input in the library, plus a few circuit-to-circuit wires.

## Rules the bench has taught (all seen failing in game)

- Dust on top of a piston pops off when the piston extends. Run the dust beside or behind it.
- An observer level with a piston it triggers sees the head come and go and loops forever. Watch a spot the head
  never enters (the sugar cane cell watches the third block).
- Dust joins other dust beside it and one block up or down, so a wire passing a circuit diagonally leaks into it.
- A wall switch powers the block it hangs on. A floor switch strongly powers the block under it; dust in its place
  only weakly powers that block, which is not enough to feed dust beyond it.
- Analog circuits (comparator subtract, item filter) depend on exact strengths. A wire standing in for a switch must
  deliver 15, so it ends in a repeater pointing at what the switch drove (`drives`).
- A repeater's power into a block also feeds any dust touching that block, so keep wires off it (loops).
- Strength: dust loses 1 per block; repeaters reset to 15. Repeater and comparator `facing` is the input side. A wall
  torch's `facing` points away from its support.
- Cubiq's tests drive a simulator. Where the real game behaves differently (the item filter drains the extra item at
  once), rewrite the test to what the game really does and say so in the description.

## Where things live

- Linter: `tools/redstone_lint.py` (+ `tools/test_redstone_lint.py`); text layers: `tools/schem_layers.py`.
- `tools/add_supports.py <stamp dirs> [--dry-run]` puts smooth stone under every `unsupported` part, keeps block
  entities, refreshes materials, and lists new blocks that sit next to parts that react to power so you can check them.
- Circuit sources: `tools/import_cubiq.py` (Cubiq downloads in `import/cubiq`), `tools/build_circuits.py`
  (hand-built gates), `tools/sculk_range.py`, and one-off redesigns `tools/fix_hidden_stairs.py`,
  `tools/fix_sugarcane.py`. `tools/circuit_ports.py` writes every circuit's ports (with `attach` and `drives`),
  signals and tests into `stamp.json` and the voice pack; pass a game profile folder as the second argument to
  update its pack too. Changes to a Cubiq circuit go in its `CHANGED` entry there, with a note for the description.

- Bench: `buildprint-voice/src/bench/` (`RedstoneBenchTests`, `CircuitRun`, `Schem`, `WireBenchTests`);
  run config `bench` in `buildprint-voice/build.gradle`.
- Router: `buildprint-voice/src/main/java/local/buildprintvoice/WireRouter.java` (plan, end, touchesDust), with
  pure-Java checks in `src/voiceCheck` (`./gradlew.bat checkVoiceCommands --offline`).
- Ports and tests are written into each `stamp.json` and the voice pack's `<nickname>.component.json`; keep both in
  step, and the pack `.schem`/`.png` in step with the library stamp.
