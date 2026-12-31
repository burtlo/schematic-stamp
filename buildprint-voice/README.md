# BuildPrint Voice

Client-side Fabric companion for Minecraft 26.3 and BuildPrint 0.1.46+26.3.

Hold F8 while aiming at a block. Speak a command, pause about half a second, then keep talking with F8 held. For example, say “show boats,” pause for the book, then say “next page,” pause, and say “choose option two.” Release F8 to finish the last command. Each command uses the crosshair aim when the phrase ends. The book keeps the aim from when you opened it. The aim ray can pick distant blocks. From above water, it uses the surface when the ray reaches water first. Rebind the key under Controls. The same instructions work after /buildvoice in chat.

- Show a blueprint by file name without its extension, e.g. "show fishing pier here."
- "Move it here" moves the last preview you opened by voice. “Move it up three” and “move it down one block” shift the preview from its current position without needing an aim point.
- "Turn it left 90 degrees" rotates around Y. Supported turns are 90, 180, and 270 degrees.
- "Remove the blueprint" unloads the preview.
- "Make it real" opens BuildPrint's native paste dialog in creative. Choose what to do with existing blocks and schematic air, then confirm. Remove the preview after the paste completes.

Survival uses the same placement controls while you place blocks manually. Creative paste follows BuildPrint's world and server rules. Rotation around X and Z and Claude interpretation are outside this build.

The mod reads the absolute helper directory from config/buildprintvoice-helper.txt in the game directory, or from the buildprintvoice.helper JVM property. The helper uses the Windows Python virtual environment in this directory. Install its dependencies with `.venv\Scripts\python.exe -m pip install -r requirements.txt` from the project directory. The default speech recognizer is NVIDIA Parakeet TDT 0.6B v3 (ONNX INT8, CPU). To select faster-whisper base.en, create `speech-engine.txt` beside `transcribe.py` with `whisper` as its only line. Delete the file or set it to `parakeet` to return to the default. Model weights download on first use. A local worker preloads the model when you enter a world and reuses it across voice sessions. Restart Minecraft after changing the speech engine.

Voice and `/buildvoice` use the same fixed command grammar. Say “help” to see the actions. “Put a blueprint of woodland cabin here where I’m looking” and “turn it ninety degrees left” are supported. Unrecognized instructions leave the current build alone. The creative paste operation still opens BuildPrint’s confirmation panel. Rotation is around the vertical Y axis.

Run gradlew.bat build to compile. Run gradlew.bat runClient to open the isolated test instance or gradlew.bat -Psmoke runClient for the disposable local creative test. The smoke test uses Minecraft and BuildPrint APIs and creates a new world under test-instance/saves. The original mod inventory and SHA-256 hashes are in original-mod-list.json.

The Modrinth install is managed by profile.ps1. With Minecraft closed, run profile.ps1 -Action Restore from PowerShell to park the added JARs and helper configuration, put the original Fabric API back, and verify original JAR hashes. The complete original mod folder is also copied to profile-backup/original-mods.


Use gradlew.bat -Psmoke -Pcapture runClient to repeat the screenshot sequence in a new disposable single-player creative world.


## Blueprint book and placement

- “Show me boats”, “show me barrels”, or “show me blueprints” opens a paged thumbnail book. Hold F8 in the book to say “next page”, “previous page”, “choose option one”, “choose brave orca”, or “close book”. The mouse buttons work too. Aim at the intended block before opening the book so the selection uses that saved aim point.
- From above water, aim at the surface and use the regular show or move commands. The preview anchors at the waterline even if the normal crosshair reaches sand below. “On water” also works to explicitly request a water target.
- “Show boat ten” selects the visible slot in the boat book, or the tenth catalog entry when the book is closed. “Copper Plane” can also resolve the boat listed as Copper Planet.
- “Preview the boat brave orca here” places a specific design without opening the book. One word or two makes no difference: “water wheel” finds waterwheel. Say the category with the two-word nickname when a name appears in more than one category. “Show the full boat sheet here” explicitly loads the master sheet.
- The block adjacent to the aimed face is the planting point for the bottom center of occupied blocks. Move and quarter-turn preserve that point. BuildPrint measures what it actually loaded, including custom schematics added later.
- config/buildprintvoice-catalog.tsv stores relative filename, category, preferred nickname, and the audited local X, Y, Z anchor. blueprint-aliases.tsv stores edited nicknames, and catalog_build.py regenerates the metadata from Sponge schematic files. The book uses existing schematic-stamp preview PNGs on disk.

Every category in the profile is browsable. For example, “show me cranes” opens the crane book, and “preview the crane <nickname> here” selects a design. For the miscellaneous collection, say “show me miscellaneous” or use “preview the miscellaneous <nickname> here.” “Show me full sheets” opens the separate full-sheet book, with sample collages for its thumbnails.

The catalog validation uses identical recorded phrases for the two-word individual names and the explicit full-sheet names. It checks that each Parakeet transcript travels through the Minecraft parser and resolves to exactly one intended file.

## Trimmed schematic library

The side-by-side trimmed-schematics folder contains the same 1,531 relative schematic paths. trimmed-blueprint-catalog.tsv has the matching local planting points and the existing voice names. The crop keeps up to one block of existing padding on each side of X and Y and on the positive Z side. It preserves occupied blocks and the world-relative Sponge offset, rebases block-entity positions, and checks the files by reading them back. The live profile still uses its original files and saved placements.

schematic-crop-audit.tsv lists old and new dimensions and the local crop offset for each file. placement-audit/placement-samples.tsv contains three samples from each of the 12 catalog categories, including the full-sheet category. The local Creative run loaded, moved, quarter-turned, and removed all 36 previews.

## Redstone starter collection

Hold F8 and say “show me redstone components.” To filter, say “show me redstone gates,” “show me redstone latches,” or “show me redstone adders.” Use “preview redstone <nickname> here” for a component and “show ports” over the loaded ghost. Green marks a mapped control or input, and orange marks a mapped output or display indicator. The display marker identifies the panel. These markers help locate the circuit’s controls and indicators for manual wiring.

The six starter nicknames are Copper Compass (torch NOT gate), Silver Rocket (four-tick pulse generator), Amber Latch (gated latch), Blue Counter (eight-bit counter), Golden Ladder (Don’s eight-bit adder), and Violet Pixel (plot-pixel display). The five imports retain credit and a source link in their component metadata. Copper Compass is a locally generated standard torch inverter. The upstream magnitude comparator is kept only as test evidence because its equality output failed in 26.3.

The catalog assets and source metadata are under redstone-pack. Test evidence is under redstone-audit. The voice checks used synthesized speech, and the redstone behavior checks used local single-player Creative.

## House packs

The Japanese, Modern, Medieval and Fantasy house packs (23,745 designs) repeat each building in many colour schemes. Each building is a family with a two-word nickname, and its colour variants are numbered: “Calm Mountain 1”, “Calm Mountain 2”, and so on.

- “Show me fantasy houses” opens the whole category. “Show me calm mountain” opens a book of just that building's variants.
- “Preview the fantasy house calm mountain three here” places one variant. The category is optional when the nickname is unique: “preview calm mountain number 3 here” also works. Numbers can be spoken as words up to “nine hundred ninety nine” or as digits.
- house-aliases.tsv holds the spoken names. schematic-stamp's tools/house_names.py regenerates it. That tool groups houses by identical (or 93%-overlapping) block occupancy, keeps existing family nicknames stable, and never reuses a nickname from the blueprint catalog. Pass both alias files to catalog_build.py: `--aliases blueprint-aliases.tsv --aliases house-aliases.tsv`.

## Personal nicknames, favorites, history, and snapshots

- With a preview open, say “call this pocket lamp” to save a nickname, “favorite this” to bookmark it, or “clear nickname” and “unfavorite this” to remove those preferences.
- “Show my favorites” and “show placement history” open books with the same keyboard, mouse, and voice selection controls as the catalog. Aim at a target before opening the book. History keeps the last 200 successful previews placed through BuildPrint Voice, including repeated uses. Hover an entry to see its original timestamp, dimension, and coordinates.
- “Show the last blueprint here” places the latest available history entry at the new aim point. The personal library is stored per Modrinth profile in config/buildprintvoice-personal.json.
- “Take a snapshot” saves the current view as a PNG in screenshots. “Save schematic snapshot as torch capture” saves a separate BuildPrint .litematic copy of the active blueprint in schematics. BuildPrint exports its source orientation.

## Logic gate collection and textured previews

“Show me redstone gates” lists the original Copper Compass NOT gate plus six locally generated gate schematics based on the upstream logic reference. Ruby Branch is OR, Silver Stone is NOR, Amber Bridge is AND, Copper Tower is NAND, Violet Signal is XOR, and Golden Mirror is XNOR. “Preview redstone XOR gate here” also resolves by descriptive title. Each two-input gate has a mapped A and B lever, a full-strength output repeater, and a lamp for testing. The verification used every truth-table row in both 0° and 90° orientations after a native BuildPrint paste.

render_redstone_previews.py adapts the existing Schematic Stamp renderer to single-region Litematic data. The same block-model and texture pipeline renders the starter components and the new gate assets. The adapter supplies redstone dust tint from its saved power level.

## Repository layout and reproduction

This module lives in Schematic Stamp and builds independently. From this
directory, use Java 25 and put the BuildPrint Fabric 0.1.46+26.3 JAR at
`test-instance/mods/buildprint-fabric-0.1.46+26.3.jar`. Then run
`.\gradlew.bat build`. An isolated Minecraft run also needs compatible runtime
mods in the selected run directory. The profile installer targets the original
Survival with Audrey setup. Its existing live installation, helper path, and restore
backup are still managed from the pre-existing standalone folder.

- `src/` contains the mod and its command and in-game checks. The Python and
  PowerShell scripts beside it handle local speech, catalog generation, trimming,
  rendering, and profile setup.
- `redstone-pack/` and `redstone-gates/` hold the starter and gate assets
  and metadata. The catalog now also has 241 upstream entries. Their final
  nicknames and in-game anchors are in `redstone-full-pack/catalog-install.tsv`,
  and component metadata is beside the expected schematic paths.
- `full-redstone-audit/` preserves the import manifest with source hashes,
  final voice receipts from synthesized speech, and installed catalog rows.
  The 241 imports passed local creative preview placement, movement, Y rotation,
  and removal. The new upstream builds are cataloged as electrically unverified
  references. The comparator's failed equality check is recorded in its metadata.
- Downloaded upstream files, generated redstone thumbnails, large trimmed
  schematic exports, game instances, and profile backups are local artifacts.
  The installed copies are under the Modrinth profile. No speech models or
  personal nickname, favorites, or history data are required to build the mod.

Use a separate staging copy for regeneration so you can compare its output
against the checked-in, verified metadata and catalog. With the Python
dependencies from `requirements.txt` and `../tools/requirements.txt`, plus
`litemapy` and `nbtlib`, run `python fetch_redstone_catalog.py` then
`python prepare_full_redstone_catalog.py`. This fetches the pinned upstream
revision and stages the raw blueprints. For preview generation:

```powershell
python render_redstone_previews.py redstone-full-pack/schematics/redstone redstone-full-pack/previews --renderer ../tools --jar <Minecraft-client-jar>
```

The generated draft catalog uses initial aliases and measured anchors. Use
the checked-in install catalog for the final speech- and placement-tested rows.

## Memory and placement regression lab

Run `.\memory-lab.ps1 -Mode Minimal` for Fabric and BuildPrint, or
`.\memory-lab.ps1 -Mode Profile` to include the current Survival profile's
other mods, rendering options, shaders, and resource packs. Add
`-DisableShaders` to the profile command to disable Iris shaders in the test
copy for comparison. Run the modes one at a time with Minecraft closed. Both create a fresh Creative world with the
same seed and use the installed Brave Quarry schematic in a separate local
test directory. The live profile is only read.

Each run records an idle interval, then 12 moves and 24 quarter-turns through
the command parser. The test asserts that the anchor and rotation are correct
after each command, removes the preview, and records another idle interval.
The commands are scripted. Microphone capture and speech recognition are
outside this test.

Open `windows-memory.csv` for Windows commit and Java process measurements,
`gc.log` for heap use before and after collection, and `allocations.jfr` for
sampled Java allocations. `logs/latest.log` records the phase transitions and
command assertions. The test uses a 4 GiB Java heap ceiling with a 2 GiB soft
target. It attempts an early JFR checkpoint below 7 GiB of remaining Windows
commit and stops the isolated game below 5 GiB. A new test directory
preserves each run's evidence.
