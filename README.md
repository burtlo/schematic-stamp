# Schematic Stamp

Tools for building Minecraft schematics you own: a browser stamp book with a 3D viewer, shopping lists and hand-settings lists; a pipeline that imports schematics from many formats and renders previews; a Fabric client mod that ghosts a stamp in the world; and a voice companion for BuildPrint.

No one else's schematics are included. The repository holds the code and a list of sources (`import/sources.json`) saying who made each and where it came from; `npm run stamp -- fetch` downloads the ones that offer downloads and tells you where to get the rest (`CREDITS.md`). A few redstone circuits are drawn in code (`npm run stamp -- generate`), and our drawings of Klausmond's item elevators are in `import/handbuilt/`.

The code is CC0: use it however you like.

## Get it running

Requirements: Python 3.11+ (3.13 tested), Node.js 22+, and a Minecraft Java client jar (the tools read its block models, textures and names). JDK 25 only for the mods.

```
python -m venv .venv
.venv\Scripts\python -m pip install -r tools/requirements.txt     # macOS/Linux: .venv/bin/python
npm install --prefix web
copy stamp.config.example.json stamp.config.json                 # then set minecraftJar
npm run stamp -- doctor
```

Then bring in schematics and build:

```
npm run stamp -- sources        # what is known, on disk and imported
npm run stamp -- fetch          # what to download; `fetch <id>` or `fetch --all` downloads
npm run stamp -- import         # import/<source>/ -> library/
npm run stamp -- generate       # our own circuits (optional)
npm run stamp -- build          # previews, thumbnails, catalog, web assets
npm run dev                     # http://localhost:5174, or viewer.port in stamp.config.json
```

### After pulling an update

```
git pull
npm install --prefix web        # only does something when the packages changed
npm run stamp -- build          # new stamps, shopping lists, catalog and block models
npm run dev                     # restart it if it was running
```

Previews, shopping lists, the catalog and the block models are made on your machine and are not in Git, so a pull alone
does not update them. `npm run stamp -- doctor` says when a build is due. If an update changes how blocks are drawn, add
`--force` to the build once to redraw the previews too (slow for a large library).

`import/README.md` explains how to add a source and which formats are supported (Sponge `.schem`, Litematica, MCEdit `.schematic`, structure `.nbt`, showcase worlds, Cubiq exports, hand-drawn layouts). `docs/pipeline.md` describes every step, what it reads and writes, and what it redoes.

## Layout

| Folder | What | Committed |
|---|---|---|
| `import/` | your schematics as downloaded, one folder per source; `sources.json` lists them | only `README.md` and `sources.json` |
| `library/` | stamps: `<folder>/<id>/schematic.schem` and `stamp.json` | no |
| `build/library/` | generated previews, thumbnails, `materials.json` | no |
| `tools/` | the Python pipeline; `stamp.py` is the entry point | yes |
| `web/` | the stamp book and 3D viewer (Vite, TypeScript, three.js) | yes |
| `mod/` | Schematic Stamp, a Fabric client mod (ghost preview, stamp book, HUD) | yes |
| `photo/` | the small Fabric mod that photographs stamps in the game | yes |
| `buildprint-voice/` | voice commands for BuildPrint, and the redstone bench | yes |
| `examples/steps/` | example builds made in steps, as text layouts; see `docs/build-steps.md` | yes |
| `examples/redstone/` | example circuits with test files; copy them in with `stamp examples` | yes |
| `docs/` | pipeline, decisions, circuit tests | yes |

## Viewer

With no stamp open, the start page fills the view: the last stamps you had open, your favorites, photos from the game, what is new, and **Surprise me**, which opens any build. The house button (or `H`) goes back to it. A build opens facing its front, the way its picture shows it, and **Reset** (`R`) brings that view back.

On a phone the build has the top of the screen and one panel the bottom: tabs along the edge pick the stamps, the open build's lists, or the view alone, and **More** gives the panel the whole screen. Turn the build with one finger, zoom and slide with two.

The left column chooses a stamp. It starts with every stamp; the name at its top opens the tags, Favorites and your collections. Each one you choose stays as a label beneath the search, adds up with the others, and is taken off by clicking it. Typing `tag:`, `has:` or any word narrows further, and the house shows everything again. The slider at its foot makes the pictures, or the rows of the list, smaller or larger; each keeps its own size. The corner button (or `O`) browses the same stamps full screen in one scroll, with its own size slider; drag the divider to give the details more or less room, or double-click it for the usual size. The page beside them tells about one build without leaving the gallery: its pictures, who made it, its description (click to edit), tags, setup notes, palettes, blocks and similar builds, each with **more** to open it in place. Another palette keeps the picture's angle and marks the blocks the one before did not have; a tag or a block narrows the gallery to stamps with it. The plus keeps the build in Favorites or a collection, and the cube puts it in the game or takes photos. The right column describes the open stamp in tabs: Visibility (hide layers, numbered from the top down, or kinds of block; click, drag for several, Alt+click for only one; it carries over to the next stamp until the page is reloaded; a number on the tab counts what is hidden), List (every block, from the most used to the least: how many to build, stack counts and tick-off rows; in Redstone stamps a row says when any solid block works), Block setup (what to do by hand after placing: a repeater's delay, container contents, lectern books, setup steps), and Design (mix other blocks into one, below). Pointing at a block marks its row in the open tab and its layer in Visibility; the foot of the panel names it and says how many there are. The cube beside that name puts the stamp in the game or takes photos of it, as in the full-screen page, and is there once `voiceProfiles` or `photoProfile` is set. In Block setup, the Block panel below describes it: where it is, how it is set, what it holds, and any notes. **Edit** sets a selected block another way, alone or with every one like it, and shows it in the view at once; **Keep** or **Discard** ends the edit (leaving the tab discards): gates, doors and trapdoors open or closed, a repeater's delay, a comparator's mode, a lever on or off, candles and campfires lit or out, and water in it or not (outlined in blue, as the water is not drawn). Undo and Save as work as for swaps, and a redstone copy is saved without its circuit tests. Click a block to select it, so it stays until you click another, right-click, or click empty space; zooming in brings it to the middle. Press `?` for keyboard shortcuts.

**Tags:** the plus after a stamp's tags, in the 3D view and in the gallery, opens them. The cross on a tag takes it off; typing finds one there is, or makes a new one, and Enter adds the first in the list. Every change is saved at once, for all the palettes of the build, in their `stamp.json`; importing the pack again keeps it. The games hear of it when their collections are next made.

**Rename** a stamp by clicking its name (or `F2`) and typing over it. The check, or Enter, saves it; the X, or Escape, keeps the old name. If it could not be saved, the reason is under the name and what you typed is still there. The name is kept in the stamp's `stamp.json` in your library. Its folder and links stay as they are, importing its pack again keeps your name, and in the game it still answers to the name it had there.

**Back and forward** (`‹` `›` at the top, `[` and `]`, or your browser's own Back and Forward) go through the stamps you opened, and take the library back to where you opened them. Trying other palettes of one build, or walking past stamps with the arrow keys, does not add stops.

**Description and setup notes** are edited the same way. The description is under the name, one line of it with **more** for the rest; a stamp without one has **Add a description** there. Enter starts a new line there, and Ctrl+Enter or the check saves. The setup notes, what to do before a build works, are at the end of **Block setup**: click one to change it, empty it to take it out, or **Add a setup note**. If the stamp's file was changed somewhere else in the meantime, nothing is written over. Importing again keeps your texts.

**Favorites and collections** share one button, the plus beside the stamp's title (or `C`). The first press puts the stamp in Favorites and opens a list where you tick or untick Favorites and your own collections, or make a new one; a stamp can be in as many as you like. The plus is a check once the stamp is in any of them, and then only opens the list. `F` puts a stamp in Favorites, or takes it out, without the list. They sit at the top of the stamps and are kept in `library/collections.json`, so every browser that opens this book has the same ones. BuildPrint Voice gets them too, in the game folders listed under `voiceProfiles` in `stamp.config.json`: “show me benches” opens your Benches collection to page through, “show my favorites” your favorites. A stamp the game does not have yet is put there.

**Library file** (on the home page, and the box beside the photos button at the bottom of the gallery) saves your whole library as one `.stampbook` file: every stamp with its tags, steps and setup notes, favorites, collections, photos from the game, and the palettes, room names, floors and furniture your browser keeps. Use it as a backup or to take your library to another computer. The small pictures are optional: with them the file is about three times as large, and the other computer shows the book without drawing them first. Opening a file first tells you what would change. **Add what is missing** leaves everything of yours as it is; **Make this book the same as the file** also changes and takes out what differs, after copying it to `build/before-library-file/`. The index is then made again, and the large pictures are drawn in the background, which can take hours for a whole library. The file holds packs you bought too, so keep it to yourself; **Share** is for giving stamps to others. On a new computer without any stamps yet: `npm run library -- bring "Stamp library.stampbook"`, then `npm run stamp -- build`.

**Photos** (**Take in-game photos** at the bottom of the gallery, or the cube beside a stamp's name, there and in the 3D view) show stamps as they look in the game. A Minecraft of its own opens in the background, builds each stamp in a throwaway world with your shaders and resource packs, and photographs two sides by day and the lights at night. Every photo is kept as it is taken, so you can stop and go on later. Photos then stand in for the drawn pictures; the 3D view stays as it is. It needs Java 25 and `photoProfile` in `stamp.config.json`, the game folder whose look to use; that folder is only read. From a terminal: `npm run stamp -- photos --category rings`.

Colors, corner shading and light follow the plain game without shaders, at its usual brightness setting. Light from lamps spreads block by block, over the ground too, and hiding a layer lets light in, as taking it away would.

The top toolbar and the pictures/list switch show just icons; `M`, or the box in the shortcuts window (`?`), adds their names.

**Pretty** (the sparkle button, or `P`) trades the game's exact look for one like a shader pack's: soft sun shadows, a pale sky with haze, dark water with thin ripples, and lamps that glow in their own colors, blue for soul lanterns and red for redstone torches. Sunlight falls in beams through leaves and gaps, and there are clouds in the sky and in the water. Press it again for the accurate view. While it is on, the small arrow on the button opens its settings: a slider for each effect (sun rays, clouds, haze, lamp glow, ore and flower glow, shine, relief, reflections, contact shading, far blur), and switches for moving clouds, swaying plants and a day sky in dark mode. They are kept in your browser.

**Look inside** (the button under a house, or `U`) lifts off the roof and everything above one floor. Walls between you and the rooms pour down to table height and drop back in, block by block, as you turn. Floors higher up have their name in the air: point at it for their outline, click it to go there. Windows are blue with panes, and doors gold with stripes. Choose a floor in the bar or on the small drawing of the house in the right panel, or go up and down with Page Up and Page Down; **Back outside** puts the roof back on. **Plan** (`Y`) shows the floor from straight above with windows, doors, and all the open floor in colored rectangles with their size in blocks; point at a spot for the roomiest rectangle that fits there; trapdoors above the floor are left out. A key to the marks lies beside the house. **Side by side** in the right panel lays the plans of all floors out next to each other: click one to work on it, and **One at a time** goes back. The rulers lie at the height of the floor you look at. Floors are found from the blocks. **Change floors** in the right panel puts them right: drag a line on the drawing to where a floor is, or name, add or remove one; **As found** undoes it all. That holds for every palette of the house and is kept in your browser.

The tabs on the right follow what you look at: inside a house Design comes first, on its plan Rooms, and each mode opens on the tab you left it on. **Rooms** lists the rooms on the floor, each in its own color on the plan: a click on a plan always chooses a room, never a block, and from any other tab it opens Furnish for that room. Rooms gives its size, open floor, headroom, doors, windows and what is in it now, and type a name for it, which is kept in your browser. Rooms joined by a door or an opening up to two blocks wide are counted apart. **Furnish** puts stamps tagged `interior piece` or `interior set` into those rooms, without the floor and wall they were built on: click or drag one onto the plan, where it shows green if it fits, red with the reason if it cannot go there, and yellow with the reason if the room would not work with it there: a door or the way through is blocked, part of the room is closed off, a bed has no two blocks of air over it, a chest cannot open, or a bed, chest or workbench (also one that was there before) can no longer be reached. Yellow ones can be put there anyway, and stay marked on the plan and in the list. `R` turns it, `Esc` puts it away. Click a piece in the house to turn, move or remove it (`Delete`), or drag it somewhere else. Only what fits the chosen room is offered. **Make this room a…** furnishes the whole room at once as a bedroom, a kitchen and so on, from the tags of your furniture and only in spots with nothing against them; only kinds whose main piece has a place are offered. Then **Room idea** changes it to another, **Shuffle** does it another way, **Back** returns to the one before, and pieces you added, moved or turned yourself stay as they are. The furniture is kept in your browser, counts in List, and **Save as** makes a furnished copy. A house can have several **floor plans**, each with its own furniture and room names: over Rooms and Furnish, **New** starts an empty one, **Copy** starts from the one shown, the pencil names it, and the bin takes it away (**Bring back** undoes that until you close the page). The plan you pick is the one the house shows, counts and saves; swapped blocks are the same in every plan. There, **This floor** in Design and List swaps, textures and counts only the blocks of the floor you are on; **Whole house** is for every floor, and takes the place of what single floors had.

**Rulers** (the ruler button, or `G`) lie on the ground one block outside the build, with a tick for every block along X and Z, and one for the height stands at the corner on its left. The numbers match the layer numbers, and the last one is the build's size.

**Swap** (at the top of either list of blocks, or `X`) turns on Swap mode: click any block in Visibility or List and choose another to show in its place. Blocks of the same shape come first and keep every setting (stairs stay turned the same way, chests keep their items); a block of another shape keeps only its direction where that fits. Doors, beds and other blocks that fill two spaces can only become their own kind. The picker says when a swap could stop a build working. A swapped row says what it was, with **Undo**, and both lists share the same swaps. Turn Swap mode off and clicks hide blocks or tick off rows again, with your swaps still shown. In Design each block has its own swap button, and `X` swaps the chosen one.

In Redstone, a solid block chosen for the build's main solid block carries over to every stamp you open until you undo it; every other swap changes only the open build. Solid blocks touching a piston stay as built unless you tick the box in the picker, or every copy of that block touches one. If only solid blocks are on offer after an update, run `npm run export-web-assets --prefix web` once.

The List can be filtered by name, sorted (most, fewest, name, or what is not ticked yet first) and shown as a list or as pictures. On a picture the count is in stacks, as you carry it: the layers symbol with 7, then +38, is 7 full stacks and 38 more. Its tooltip has the name and the whole count. Raw resources are also found by what they are for: `fence` shows the logs for the fences.

**Steps.** A build that has to be made in order, like a block pushed into place by a piston that is then taken away, is tagged `requires setup` and has its steps in **Block setup**, one to a page with what to set by hand in it. It opens finished; **Start** (or `.`) shows step 1, and `,` and `.` go back and forth. In each step green outlines go in, red ones come out, amber ones are the same block set another way (a trapdoor opened), and violet is what the game does by itself. The List includes blocks only used on the way. Armour stands and what they wear are drawn and counted too, also inside a block. Three market stalls (plants, food, bakery) are included: run `node scripts/python.mjs tools/layout_to_stamp.py` on each file in `examples/steps/`, then `npm run stamp -- build`. `docs/build-steps.md` says how to write one, and `npm run stamp -- steps` plays them through in a headless Minecraft server.

**Raw resources**, at the top of the List, shows what to collect for the build instead of its blocks: logs for the stairs and fences, sand for the glass, iron ingots for the bars. It follows the game's own recipes for the whole build at once, so planks left over from the stairs go into the fences, and for the number of copies you set. Stone is counted as cut with a stonecutter. Where any wood will do, as for sticks and chests, it uses the wood the build has most of. Each row says what it is for and has its own tick. The recipes come with `npm run export-web-assets --prefix web`; until then only the blocks are listed.

**Visibility** and **Design** list the build's blocks as pictures or as a list, and the box beside that switch filters them as you type: "cop sta" finds every copper stair.

**Design** (the last tab, or `5`) gives a flat surface more life. It uses both sides while it is open: the block to texture on the right with its mix and pattern under it, and the palettes under the stamps on the left. Choose one of the build's blocks, in the list or by clicking it in the 3D view, then a palette: Rough stone mixes andesite, cobblestone and tuff into stone. The sliders set how much of each there is, and **Add a block** takes any other: the ones of the same shape come first, and searching finds the rest. **Save as palette** keeps a mix under a name of your own; it then comes first in the palettes of every block, in that block's shape where there is one, and in this browser only. **Color gradients** run from light to dark or through the hues, whatever the blocks are made of (the last twelve are softer blends found in the walls and roofs of the builds), and start as From below, darkest at the bottom, or on a row, floor or low wall as Side to side, along its longer way. **Color combinations** are colors that set each other off, collected from the palettes of the houses: mostly the first block, with the last ones as accents. The **Color Gradients** category has each gradient and combination as a row of blocks to place in the world (`npm run stamp -- generate gradients`). Point at any palette to delete it; **Bring back** returns the ready-made ones. A noise pattern decides which blocks change: patches, speckle, veins, layers, chunks, thickest at the bottom, or from one side to the other. **Size** spreads it out, **Rough edges** breaks up the borders, and **Shuffle** arranges it another way. Every block can take one: full blocks such as lodestone and glowstone mix with each other, and stairs, slabs and walls take palettes in their own shape and stay turned the same way. Each kind of block can have its own texture, the List counts what is shown, and blocks touching a piston stay as built. Textures last until the page is reloaded; **Save as** keeps them.

At the top of the palettes, **Whole build** puts a color combination on everything at once: the walls, roof and its ridges, posts, base and trim each take one of its blocks, and every stair, slab and door keeps its shape. A roof made of two or more blocks gets two that are close in color. Lights, glass, plants and furniture stay as they are, and so does a shape that none of the combination's blocks come in. Where the wall's new block has no stairs or slabs, the nearest color that has them stands in. Click the palette again to take it off; what you had changed before comes back, until the page is reloaded. Redstone stamps have none.

**Save as**, the disk beside the stamp's title, lights up once you have swapped, textured or set a block or hidden a layer, and opens into a panel that keeps what you see as a stamp of its own; the original does not change. The line under the title says **As built**, or what is different, and **Undo all**, the arrow beside the disk, goes back to the build as it was. What you changed and have not saved stays in this browser, so it is still there after a reload. Hidden layers are left out, along the axis you are cutting; if you have swapped blocks too, untick **Leave out hidden layers** to keep them. Kinds of block hidden in the Visibility list are always saved. If a swap or setting could change how a circuit works, the copy leaves out its circuit tests and its description says it has not been tested since. With `voiceProfiles` set in `stamp.config.json`, the new stamp also goes into those game folders under the name you gave it, and the panel then says what to say to BuildPrint Voice, for example “show me portal ring 2”.

A copy keeps the original's credit, circuit tests and setup notes. When layers are left out, hidden layers between shown ones stay as air, so the build keeps its shape, and the empty space around the result is cropped. Container contents, item frames, block notes and ports come along for the blocks that remain. If a hidden layer had blocks in it, circuit tests, signals and facts are left out, because part of a circuit may not work like the whole.

### Optional resource pack

Set `resourcePack` in your local `stamp.config.json` (see `stamp.config.example.json`), or set
`STAMP_RESOURCE_PACK`. Give a pack's file name, such as `"Redstone Tweaks 2.5.6.zip"`, to use it from your game
profile's `resourcepacks/` folder, or a full path to any ZIP with `assets/minecraft/` at its root. Leave it out or
empty for vanilla textures. The viewer's About panel (`I`) shows which pack it is using. The pack applies to everything that is rendered: the 3D
view, previews, thumbnails and shopping list icons. Run `npm run stamp -- build` after adding, changing or removing
the pack; previews made with a different pack are redone. The exporter reads static
blockstates, models and textures, falling back to the client JAR for missing files. Special entity models, animated frames and mod-specific pack options have limited support.
Keep generated assets local and use a pack you have permission to use.

## Mods

```
cd mod
gradlew build
gradlew installSurvival        # copies the jar and the library into gameProfile from stamp.config.json
```

See `buildprint-voice/README.md` for the voice companion and the redstone bench (`gradlew runBench`).

## Circuit tests

A schematic can carry its own tests in a file beside it (`my-door.litematic` with `my-door.circuit.json`).
`npm run stamp -- test` builds each one in a headless Minecraft server, drives its levers and buttons, and checks
its outputs tick by tick. `npm run stamp -- circuit new <schematic>` writes a first test file. `docs/circuit-tests.md` has the
format and `examples/redstone/` has worked examples.

## Checks

```
npm run stamp -- check         # redstone lint, Python tests, web tests
npm run stamp -- check --bench     # plus every circuit test in the headless server
npm run stamp -- check --browser   # plus Playwright browser tests (built library needed)
```

Minecraft is a trademark of Mojang Synergies AB. This project is not affiliated with Mojang or Microsoft. Block textures are read from your own game jar and are never distributed.
