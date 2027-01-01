# Pipeline

How a schematic becomes a stamp you can browse in the viewer and place in game, and what each step reads and writes. Every step is a script in `tools/`; `tools/stamp.py` runs them in order.

```
import/<source>/  --import-->  library/<category>/<id>/        --build-->  build/library/<category>/<id>/
                               schematic.schem, stamp.json                  preview_0..3.png, thumb.webp, materials.json
code in tools/   --generate-->  library/redstone/<id>/                      web/public/catalog.json, web/public/mc-assets/
                                                                            guides/ (printable lists)
```

## 1. Configure (once)

Copy `stamp.config.example.json` to `stamp.config.json` and set:

- `minecraftJar`: the client jar the tools read block models, textures and item names from. Your own copy; it is never committed. Without it the newest jar in the usual launcher folders is used.
- `gameProfile` (optional): the game folder holding `mods/` and `schematics/`. Used to install the mod and read item icons the mod dumps in game.
- `voiceProfiles` (optional): the game folders that also get every stamp made with **Save as**, with its picture and a spoken name for BuildPrint Voice.
- `viewer` (optional): what this folder's viewer is called (`name`), the port it always has (`port`) and its `color`. See [Two books side by side](local-viewer.md#two-books-side-by-side).
- `sources` (optional): paths for sources kept outside `import/`.

`npm run stamp -- doctor` checks all of this, and says when a build is due (after a pull, for example).

## 2. Fetch: `npm run stamp -- fetch`

With no ids it only lists each missing source and how to get it. `fetch <id>` (or `--all`) downloads the sources that offer their files (Cubiq exports, the computational-redstone primitives); paid packs and pages that need a person print instructions instead. Who made what is in `CREDITS.md`.

## 3. Import: `npm run stamp -- import`

Reads `import/sources.json` and each source's folder; writes `library/<category>/<id>/schematic.schem` (Sponge v2), `stamp.json` (id, name, category, tags, size, author, source) and the generated `materials.json`. Showcase worlds are cut into one stamp per build; house packs then get speakable names (`house_names.py`). Existing stamps are skipped. See `import/README.md` for formats.

## 4. Generate: `npm run stamp -- generate`

Our own stamps, made from code, in dependency order (`--list` shows it):

1. `build_circuits.py`, `sculk_range.py`: circuits drawn as text layers.
2. `fix_hidden_stairs.py`, `fix_sugarcane.py`: corrected Cubiq designs (need the Cubiq import).
3. `circuit_ports.py`: ports, signals and bench tests written into each circuit's `stamp.json`, and the voice pack.
4. `silver_call*.py`, `silver_row_tubes.py`, `sculk_bays.py`: brewer variants built on an imported brewer (skipped when the base brewer is not in the library).
5. `brewer_setup.py`: setup steps and block notes for every brewer.
6. `gradient_rows.py`: one row of blocks for each color gradient and color combination in the Design tab, in the Color Gradients category.
7. `trees.py`: seventeen kinds of tree in three sizes, in the Trees category. The yellow, orange and red poplar leaves need a 26.4 `minecraftJar`.
8. `wild_trees.py`: the same kinds with uneven outlines, drawn block for block in `tree_outlines.txt`. The file shows each tree from the south; change a letter there and generate again.

These rewrite their stamps. Run them after changing a generator, not routinely.

## 5. Build: `npm run stamp -- build`

| Step | Script | Writes | Redoes |
|---|---|---|---|
| previews | `render_ingame_preview.py --library --only-stale` | `build/library/.../preview_0..3.png` (in-game look with soft shade; the front first, then a quarter turn on for each: `picture_angle.py`, `picture_shade.py`) | stamps whose schematic is newer than its previews, and all of them after a change of resource pack or of `VERSION` in `picture_angle.py` |
| thumbnails | `make_thumbs.py` | `build/library/.../thumb.webp` (128 px) and `cover_<n>.webp` (384 px): the first preview, cut close around the build; `<n>` is the side that is the front, in quarter turns from the south | pictures older than their preview |
| catalog | `shopping_list.py --all` | `web/public/catalog.json`, `guides/`, and `materials.json` for stamps that have none | stamps whose files changed (`stamp_cache.py`) |
| web assets | `export_web_assets.py` | `web/public/mc-assets/` (block atlas with smaller copies for distance, one file of models and light per block, item icons) | everything (fast) |

How much light each block gives off, dims and stops is in the game's code, not in its data files, so it is kept in `tools/block_light.json`. After a Minecraft update, run `tools/block_light.py` to ask the new game for it again (needs Java 25).

`--category redstone` limits previews and thumbnails to one category; `--only catalog` runs one step; `--force` redraws everything. Rendering the whole library from scratch takes a while (six at a time; very roughly 1,000 small to middling builds a minute); after that, builds only touch what changed.

## 6. View: `npm run dev`

The Vite dev server at http://localhost:5174 serves `/library/...` from `build/library/` first and `library/` second, so the viewer sees sources and generated files in one tree.

## 7. Check: `npm run stamp -- check`

`redstone_lint.py` checks every redstone stamp's layout, then the Python and web tests run. `--browser` adds the Playwright tests in `web/e2e/` (also `npm run e2e`): they open the stamp book in headless Chromium and check navigation, scoped search, lists, builds and ticks, the settings list, hotkeys and that the 3D view draws the selected stamp. They need a built library and skip without one. Six run at once and draw with the graphics card, which takes about a minute; run the whole suite with this one command, not in parts side by side. `STAMP_WORKERS=2` leaves more of the computer free, and `STAMP_GL=software` draws without a graphics card. First time: `npx --prefix web playwright install chromium`. The in-game check is the redstone bench in `buildprint-voice/` (`gradlew runBench`): a headless game server places each circuit and runs the tests in its `stamp.json`.

## In game

- `mod/` (Schematic Stamp, Minecraft 26.3): `gradlew build`, then `gradlew installSurvival` copies the jar into `gameProfile`. The library is copied only when the profile has none yet; add `-PsyncLibrary` to copy it again.
- In-game check: copy some stamps into `mod/run/schematic-stamp/<category>/<id>/` (flat: `stamp.json`, `schematic.schem`, `materials.json`, `preview_*.png`), then `gradlew runClient -Psmoke` (optionally `-PsmokeStamp=<id>`, default `redstone-and-gate`). It opens a flat creative world, ghosts the stamp, locks and rotates it, builds it, checks the counts and the stamp book, saves screenshots to `mod/run/screenshots/`, logs `STAMP SMOKE PASSED` or `FAILED` in `mod/run/logs/latest.log`, and quits.
- `tools/slim_games.py`: BuildPrint checks every file in `schematics/` each time it opens, and every file of the open folder about twice a second, so the house packs make it slow. This moves all but one palette of each house to `schematics-set-aside/` in the `voiceProfiles` folders (`--apply`; without it, only says what would move; `--undo` moves them back). **Put in BuildPrint** in the viewer's Design tab brings single palettes back.
- `buildprint-voice/`: voice commands that drive BuildPrint; see its README.
