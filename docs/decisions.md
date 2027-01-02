# Decisions

Why things are the way they are. Gathered from the private repository's history (2026-08 to 2026-12) before the code moved to a fresh public repository.

## Library and data

- **Sources and generated files live apart.** `library/<category>/<id>/` holds only `schematic.schem` and `stamp.json`. Previews, `thumb.webp` and `materials.json` go to `build/library/<category>/<id>/` through `schem_io.generated()`. Anything outside the repo's `library/` (a scratch copy, a test library, an installed game folder) keeps the flat layout, so tests and the mod's installed library still work.
- **Nobody else's schematics are committed.** Raw downloads go in `import/<source>/`, which git ignores; `import/sources.json` records where each came from. Tests that need real schematics skip themselves when the files are not on disk.
- **A house in many palettes is one stamp in the viewer, but still one file each.** `tools/shapes.py` finds house-pack stamps that fill the same cells and the catalog gives them the same `shape`; the grid shows one tile, and Design lists the palettes. The library keeps every schematic, so any palette can be copied to the game as it is. Only numbered pack members start a group: rings and gradients also share outlines, but there each block is a stamp worth its own tile.
- **The palette a house stands in the library in varies.** Packs give every house the same palettes in the same order, so showing the first of each made whole pages of green roofs. `indexShapes` (`web/src/book/shapes.ts`) steps through the palettes from one house to the next instead, always the same way.
- **Every input format gets its own importer** (Sponge `.schem`, Litematica, MCEdit `.schematic`, structure `.nbt`, showcase worlds, Cubiq exports, hand-drawn layouts), all writing the same stamp layout. `world_to_schem` and `anvil` also supply the schematic encoding the other importers reuse.
- **Interchangeable blocks are marked, not replaced.** Materials split into blocks that must match exactly, plain solid blocks that touch redstone (`power`: any full solid block that carries power) and plain solid blocks that only give shape (`any`). The viewer's List keeps one row per block and says on it when any solid block works; printed guides keep summed counts.
- **Item frames load as pseudo-blocks** in both the Python reader and the viewer, so previews, the viewer and material lists all show them.
- **Hand settings come from the schematic, setup steps from `stamp.json`.** Non-default block states (repeater delay, comparator mode, lectern page, container contents) are counted from the schematic; steps that can't be read from it (prime the bottle, load paper) are `setup` and `blockNotes` in `stamp.json`, written by `tools/brewer_setup.py`.

## Redstone

- **A stamp's circuit is checked twice:** statically by `tools/redstone_lint.py` (unsupported parts, parts on pistons, fading signal, diodes facing nothing, observers in a piston's path, ports and tests that don't match), then in a real game by the redstone bench (`buildprint-voice`, `gradlew runBench`), a headless GameTest server that places each circuit and runs the `tests` in its `stamp.json`.
- **Designs are fixed until they work in game,** not kept as published. Hidden stairs and the sugar cane cell were redesigned. The brewers use a 1-tick clock repeater, a trapdoor holding the water and paper filler in the ingredient hopper. Parts with nothing under them get smooth stone (`add_supports.py`).
- **The brewer's 3-bottle cycle depends on the 4-tick repeater.** With a delay of 1–3 ticks or no repeater, the dispenser fires only twice (bench result). The repeater's delay is therefore shown as a hand setting.
- **Wires are routed to circuit ports:** `WireRouter` plans dust and repeaters from a new switch to a port and ends in a repeater when the port needs strong power. Ports declare how a wire may join; wireless ports need none.

## Voice companion

- **Voice phrasing is forgiving.** Filler words are ignored and misheard slot numbers are mapped. Commands queued while push-to-talk is held all run. House variants get speakable names ("calm mountain three").
- **Placement prefers the water surface when aiming from above,** with explicit waterline placement and relative vertical moves.

## Viewer

- **The stamp grid is virtual:** it starts with every build in the library, and keeping every tile in the DOM stalled the browser (its accessibility tree rebuilds for every node). Only rows near the viewport render.
- **Layout:** the left column chooses (Stamps panel, then Layers); the right column describes the open stamp (Visibility / Design / Block setup / List). The Block panel is part of Block setup only: elsewhere the lists already show which block is pointed at.
- **Tags, not categories:** the folders in `library/` are where files happen to lie, so the book does not show them. It starts with every stamp, and only tags, blocks and words narrow it. Favorites and collections are chosen like tags and add up with them. The games still use the folders for their files and saved names.
- **A texture ranks its noise instead of cutting it at fixed values.** Noise bunches around its middle, so fixed cuts would give far more of some blocks than the sliders say. Sorting the values and dealing them out by share makes 20% mean 20% in every pattern. The noise depends only on a block's place and the seed, so what is saved is what was shown.
- **Saving only the layers shown keeps gaps and crops the outside.** Hidden layers between shown ones become air, so what is left stays in place relative to the rest. Only layers are left out, not hidden kinds of block, which are hidden to look inside. Once blocks are gone the circuit tests go too: nothing short of the bench can say what part of a circuit does.
- **A build made in steps keeps one schematic per step, not a list of edits.** The stamp stays an ordinary schematic, the finished build, so previews, lists and the mods work unchanged, and any schematic tool can open or make a step. What to place, break or set is worked out by comparing neighbouring steps. What the game does by itself is a step of its own, because nothing is to be placed there and because the bench can then prove it.
- **Armour stands are kept beside the blocks, not drawn as one.** Item frames stand in for the empty cell they hang in, but the point of most armour stand tricks is a stand and a block in the same space. A stand has an exact spot and a pseudo block state that says how it is drawn, so it is baked into the atlas like any block.
- **Only settings a player makes in place can be changed.** A lamp's light, an iron door or which way a fence joins follows from the blocks around it, so the game would undo such a change after pasting. "Every one like it" goes by how the build was made, not by how it is now, so opening and closing them all always means the same blocks.
- **Arrow keys belong to the stamp grid,** so camera keys are WASD/QE.
- **The 3D view uses the game's own light, not three.js lights:** block and sky light are spread per block in `web/src/schem/light.ts` and turned into colors with the formula of Minecraft's lightmap shader. Texture, tint, shade and light are multiplied as sRGB values because the game does so; letting three.js convert them to linear makes shaded faces too light.
- **Pretty is a switch, off at first, with shaders of its own:** `web/src/viewer/prettyLight.ts` replaces the game's light rather than adding to it, so the accurate view can't drift. Its shadow map is drawn only when the build changes, and only moving water keeps it drawing. Its colors were tuned to photos of the game with Complementary Unbound; none of that pack's code is used. All of it is worked out while drawing the blocks, without extra passes, but for the glow.
