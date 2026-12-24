/**
 * Category / library HUD over a Three.js world. Picking a stamp loads it in 3D.
 */
import * as THREE from "three";
import { hydrateCatalog, mountStampHud, shownMaterials, type ListRowHover, type ListView, type Stamp } from "./book/stampBook";
import { blockSettingLabels, contentsLines, settingsSummary, stateSettings, titleCaseId } from "./schem/blockSettings";
import { itemIdFromState } from "./schem/itemId";
import { baseName } from "./schem/meshBuild";
import { idxXyz, type SchematicVolume } from "./schem/parseSchem";
import { pickVoxel } from "./viewer/blockPick";
import { createRulers } from "./viewer/rulers";
import { createRedstoneLabels } from "./viewer/redstoneLabels";
import { mountCameraToolbar } from "./viewer/cameraToolbar";
import { createHoverOutline } from "./viewer/hoverOutline";
import { cellXyz, createMarkOutline } from "./viewer/markOutline";
import { ITEM_ICON_DISPLAY } from "./book/itemIcons";
import { initScene, startLoop } from "./viewer/scene";
import {
  applySliceMask,
  disposeSchematic,
  lastLoadPhases,
  loadMcAssets,
  loadSchematicMesh,
  schematicFocus,
  type LoadedSchematic,
} from "./viewer/schematicMesh";
import { hiddenSlices, layerRanges, layersHoldBlocks, layersToSave, voxelHiddenBySlices } from "./viewer/slices";
import { blockRows, createBlockFilter, hiddenStates } from "./viewer/visibility";
import {
  chooseSwaps,
  readPreference,
  solidBlocks,
  swapCells,
  swappedRows,
  swapSources,
  swapVolume,
  swapWarning,
  takesPreference,
  withRecent,
  writePreference,
  type SolidBlock,
  type SwapChoice,
  type SwapSource,
} from "./viewer/solidSwap";
import { mountSlicesPanel, type LayerSave } from "./viewer/slicesPanel";
import { icon } from "./icons/icons";
import { installHotkeys, type Hotkey } from "./viewer/hotkeys";
import { closeOpenDialog, mountAbout, mountHotkeyHelp } from "./viewer/overlays";
import { bindSceneTheme, getTheme, onThemeChange, toggleTheme } from "./viewer/theme";

const world = document.getElementById("world")!;
const hudRoot = document.getElementById("hud-root")!;
const cameraRoot = document.getElementById("camera-root")!;
const statusEl = document.getElementById("status")!;

const ctx = initScene(world);
const RULERS_KEY = "schematic-stamp-rulers";
const rulers = createRulers(ctx.scene, ctx.renderer, localStorage.getItem(RULERS_KEY) === "on", getTheme());
onThemeChange((theme) => rulers.setTheme(theme));
const NUMBERS_KEY = "schematic-stamp-numbers";
const redstoneLabels = createRedstoneLabels(ctx.scene, localStorage.getItem(NUMBERS_KEY) !== "off");
const camera = mountCameraToolbar(cameraRoot, ctx.camera, ctx.controls, {
  numbersOn: redstoneLabels.enabled(),
  onNumbersToggle(on) {
    redstoneLabels.setEnabled(on);
    localStorage.setItem(NUMBERS_KEY, on ? "on" : "off");
  },
  rulersOn: rulers.enabled(),
  onRulersToggle(on) {
    rulers.setEnabled(on);
    localStorage.setItem(RULERS_KEY, on ? "on" : "off");
  },
});
const hoverOutline = createHoverOutline(ctx.scene, ctx.renderer);
const markOutline = createMarkOutline(ctx.scene, ctx.renderer);
/** Amber boxes on every block that needs a hand setting, while the Block setup tab is open. */
const settingsOutline = createMarkOutline(ctx.scene, ctx.renderer, 0xffb347, 0.7, 9);
let listView: ListView = "visibility";
bindSceneTheme(ctx.scene, ctx.ground);
startLoop(ctx);

const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();

let loaded: LoadedSchematic | null = null;
let viewingId = "";
let loadGen = 0;
const blockAssets = loadMcAssets();
/** Only the first stamp is framed; after that the camera holds still and only the model changes. */
let framed = false;
let assetsReady: Awaited<ReturnType<typeof loadMcAssets>> | null = null;
let hud: ReturnType<typeof mountStampHud> | null = null;
let slices: ReturnType<typeof mountSlicesPanel> | null = null;
let sliceRaf = 0;
/** Kinds of block shown in the view. Kept across stamps, forgotten when the page closes. */
const blockFilter = createBlockFilter();
/** Whether blockFilter hides each palette entry of the open stamp. */
let hiddenPalette: boolean[] = [];
/** Every solid block on offer, by id. */
let solids = new Map<string, SolidBlock>();
/** The open stamp's swappable blocks as built, and what each is shown as. */
let sources: SwapSource[] = [];
let swaps: SwapChoice = {};
/** Swaps picked in one stamp, kept while the page is open. */
const ownSwaps = new Map<string, SwapChoice>();
let preference = readPreference();
let sliceRebuilds = 0;
const loadTimings: { id: string; ms: number; fetchMs?: number; parseMs?: number; meshMs?: number }[] = [];

if (import.meta.env.DEV) {
  // Read-only probe for browser automation (perf + correctness checks); dev server only.
  (window as unknown as { __stampDebug: unknown }).__stampDebug = {
    snapshot() {
      const geometry = loaded?.display.geometry;
      if (geometry && !geometry.boundingBox) geometry.computeBoundingBox();
      const box = geometry?.boundingBox;
      const state = slices?.state();
      return {
        viewingId,
        selectedId: hud?.selected()?.id ?? "",
        status: statusEl.hidden ? "" : statusEl.textContent,
        vertices: geometry?.getAttribute("position")?.count ?? 0,
        minY: box ? box.min.y : null,
        maxY: box ? box.max.y : null,
        volume: loaded ? [loaded.volume.width, loaded.volume.height, loaded.volume.length] : null,
        camera: [...ctx.camera.position.toArray(), ...ctx.controls.target.toArray()].map((n) => Math.round(n * 100) / 100),
        slices: state
          ? {
              axis: state.axis,
              count: state.layers[state.axis].length,
              hidden: hiddenSlices(state),
            }
          : null,
        swaps,
        rulers: rulers.enabled(),
        hiddenBlocks: loaded ? [...new Set(loaded.volume.palette.filter((_, i) => hiddenPalette[i]).map(itemIdFromState))] : [],
        sliceRebuilds,
        gpu: { geometries: ctx.renderer.info.memory.geometries, textures: ctx.renderer.info.memory.textures },
        heapMB: (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory
          ? Math.round((performance as unknown as { memory: { usedJSHeapSize: number } }).memory.usedJSHeapSize / 1048576)
          : null,
      };
    },
    timings: () => loadTimings.slice(),
    hud: () => hud,
  };
  void import("./dev/stress").then((m) => m.installStress());
}

function hiddenVoxel(x: number, y: number, z: number): boolean {
  const state = slices?.state();
  if (state && voxelHiddenBySlices(state, x, y, z)) return true;
  if (!loaded || !blockFilter.active()) return false;
  const { blocks, width, length } = loaded.volume;
  return hiddenPalette[blocks[idxXyz(x, y, z, width, length)]] ?? false;
}

const emptyStates = () => new Set(assetsReady?.assets.empty ?? ["minecraft:air"]);

/** Shown over the view when layers and blocks hidden earlier leave nothing of this build to see. */
const allHiddenNote = document.createElement("div");
allHiddenNote.id = "all-hidden";
allHiddenNote.hidden = true;
allHiddenNote.innerHTML = `Everything in this build is hidden. <button type="button">Show everything</button>`;
allHiddenNote.querySelector("button")!.addEventListener("click", showEverything);
world.after(allHiddenNote);

function syncVisibility(): void {
  const state = slices?.state();
  hud?.syncVisibility(state ? hiddenSlices(state).length : 0);
  slices?.offerSave(layerSave());
  allHiddenNote.hidden = !loaded || !loaded.mesh.positions.length || loaded.display.geometry.getAttribute("position").count > 0;
}

/** What saving the layers shown would make, or null when no layer is hidden. */
function layerSave(): LayerSave | null {
  const state = slices?.state();
  const layers = state && layersToSave(state);
  const stamp = hud?.selected();
  if (!loaded || !state || !layers || !stamp || stamp.id !== viewingId) return null;
  const empty = emptyStates();
  if (!layersHoldBlocks(state, loaded.volume, (block) => empty.has(block) || empty.has(baseName(block)))) {
    return { problem: "The layers shown have no blocks in them, so there is nothing to save." };
  }
  const blocks = [...new Set(sources.flatMap(({ id }) => (swaps[id] && swaps[id] !== id ? solids.get(swaps[id])?.name ?? [] : [])))];
  const label = `layers ${layers.axis.toUpperCase()} ${layerRanges(layers.shown)}`;
  const note = [
    "Saves only the layers shown. Hidden layers between them stay empty.",
    blocks.length ? `Keeps ${blocks.join(", ")} as the solid block.` : "",
    hiddenPalette.includes(true) ? "Kinds of block hidden below are still saved." : "",
  ];
  return { name: `${stamp.name} (${[...blocks, label].join(", ")})`, note: note.filter(Boolean).join(" ") };
}

/** Save the layers shown, with any swaps, as a new stamp and open it. */
async function saveLayers(name: string): Promise<void> {
  const state = slices?.state();
  const layers = state && layersToSave(state);
  if (!layers || hud?.selected()?.id !== viewingId) throw new Error("Wait for the stamp to open, then save again.");
  await hud.saveAsNew(viewingId, name, layers);
}

function onBlocksChanged(): void {
  hiddenPalette = hiddenStates(loaded?.volume.palette ?? [], blockFilter);
  scheduleSliceRebuild();
}

function showEverything(): void {
  blockFilter.showAll();
  slices?.showAll();
  onBlocksChanged();
}

/** Work out a stamp's solid blocks and return the build to draw, with any swaps made. */
function withSwaps(stamp: Stamp, original: SchematicVolume): { sources: SwapSource[]; swaps: SwapChoice; volume: SchematicVolume } {
  const found = swapSources(original, (id) => (stamp.madeFrom ? solids.has(id) : solids.get(id)?.plain === true));
  const choice = chooseSwaps(original, found, ownSwaps.get(stamp.id) ?? {}, preference.block, stamp);
  return { sources: found, swaps: choice, volume: swapVolume(original, swapCells(original, found, choice, solids)) };
}

/** Tell the right panel what the open stamp is made of now. */
function showLists(stamp: Stamp): void {
  if (!loaded) return;
  const { volume, original } = loaded;
  const shown = (id: string) => solids.get(swaps[id]) ?? solids.get(id)!;
  hud?.setSolids(
    stamp.id,
    {
      stampName: stamp.name,
      sources: sources.map(({ id, cells }) => ({ id, name: solids.get(id)!.name, count: cells.length, shown: shown(id) })),
      solids: [...solids.values()],
      recent: preference.recent,
      warning: sources.map(({ id }) => (shown(id).id === id ? "" : swapWarning(original, shown(id).id))).find(Boolean) ?? "",
    },
    swappedRows(sources, swaps, solids),
  );
  hud?.setSettings(stamp.id, settingsSummary(volume.blocks, volume.palette, itemName, volume.contents, itemIdFromState), blockRows(volume.blocks, volume.palette, emptyStates()));
}

/** Draw the open stamp again after its swaps changed. */
function applySwaps(): void {
  const stamp = hud?.selected();
  if (!loaded || !stamp || stamp.id !== viewingId) return;
  const next = withSwaps(stamp, loaded.original);
  swaps = next.swaps;
  loaded.volume = next.volume;
  showLists(stamp);
  onBlocksChanged();
}

/** Show one of the open stamp's solid blocks as another. In place of the main one it becomes the preferred block. */
function pickSolid(from: string, to: string): void {
  const stamp = hud?.selected();
  if (!loaded || !stamp || stamp.id !== viewingId) return;
  const own = { ...ownSwaps.get(stamp.id) };
  delete own[from];
  const carries = from === sources[0]?.id && takesPreference(stamp) && !swapWarning(loaded.original, to);
  if (carries) preference = { ...preference, block: to === from ? null : to };
  if (to !== from) {
    if (!carries) own[from] = to;
    preference = withRecent(preference, to);
  }
  ownSwaps.set(stamp.id, own);
  writePreference(preference);
  applySwaps();
}

/** Show the open stamp as built, and stop putting the preferred block in others. */
function resetSolids(): void {
  const stamp = hud?.selected();
  if (!stamp) return;
  ownSwaps.delete(stamp.id);
  if (takesPreference(stamp)) {
    preference = { ...preference, block: null };
    writePreference(preference);
  }
  applySwaps();
}

function refreshRedstoneLabels(): void {
  redstoneLabels.set(loaded?.volume ?? null, loaded?.mesh ?? null, hiddenVoxel);
}

function scheduleSliceRebuild(): void {
  if (sliceRaf) return;
  sliceRaf = requestAnimationFrame(() => {
    sliceRaf = 0;
    const state = slices?.state();
    if (!loaded || !assetsReady || !state) return;
    applySliceMask(loaded, assetsReady.assets, hiddenVoxel);
    sliceRebuilds++;
    refreshRedstoneLabels();
    clearHover();
    syncVisibility();
  });
}

/** A load that finishes sooner than this shows no "Loading" note: the stamp's name already appears in its panel. */
const SLOW_LOAD_MS = 700;
let statusTimer = 0;

function setStatus(text: string, delayMs = 0): void {
  window.clearTimeout(statusTimer);
  const show = () => {
    statusEl.textContent = text;
    statusEl.hidden = !text;
  };
  statusEl.toggleAttribute("data-busy", Boolean(text) && delayMs > 0);
  if (delayMs > 0 && text) {
    statusEl.hidden = true;
    statusTimer = window.setTimeout(show, delayMs);
  } else show();
}

function itemName(itemId: string): string {
  const full = itemId.includes(":") ? itemId : `minecraft:${itemId}`;
  const stamp = hud?.selected();
  const row = stamp && shownMaterials(stamp).find((item) => item.id === full || item.id === itemId);
  return row ? row.name : titleCaseId(itemId);
}

const escHtml = (text: string) =>
  text.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);

/**
 * Block info panel contents, always in the same order: position, block, settings, contents, notes,
 * then any other blocks of the hovered list row.
 */
/** What the Block panel says about one block; `count` above 1 means a list row outlined that many, so no single position is shown. */
function blockInfoHtml(x: number, y: number, z: number, count = 1): string {
  if (!loaded) return "";
  const { width, length, palette, blocks, contents } = loaded.volume;
  const cell = idxXyz(x, y, z, width, length);
  const state = palette[blocks[cell]];
  const itemId = itemIdFromState(state);
  const settings = stateSettings(state, itemName);
  const held = contentsLines(contents?.get(cell), itemName);
  const notes = (hud?.selected()?.blockNotes ?? []).filter((n) => n.x === x && n.y === y && n.z === z).map((n) => n.note);
  const list = (title: string, lines: string[], empty?: string) =>
    lines.length || empty
      ? `<section><h3>${title}</h3>${lines.length ? `<ul>${lines.map((l) => `<li>${escHtml(l)}</li>`).join("")}</ul>` : `<p class="meta">${empty}</p>`}</section>`
      : "";
  const where =
    count > 1
      ? `<span><b>${count}</b> outlined in this build</span>`
      : `<span>X <b>${x}</b></span><span>Y <b>${y}</b></span><span>Z <b>${z}</b></span>`;
  return (
    `<div class="info-pos">${where}</div>` +
    `<div class="info-block"><canvas class="item-icon" data-item-icon="${escHtml(itemId)}" width="${ITEM_ICON_DISPLAY}" height="${ITEM_ICON_DISPLAY}"></canvas><div><b>${escHtml(itemName(itemId))}</b><code>${escHtml(state.replace(/^minecraft:/, ""))}</code></div></div>` +
    list("Setup", settings, held.length ? undefined : "Default: nothing to set up") +
    list("Holds", held) +
    list("Notes", notes)
  );
}

/** Blocks a hovered list row stands for: every block of that item, or every block with that setting. */
function rowCells(row: ListRowHover): number[] {
  if (!loaded) return [];
  if (row.kind === "setting") return hud?.selected()?.settings?.find((s) => s.label === row.label)?.cells ?? [];
  const { palette, blocks } = loaded.volume;
  const matches = palette.map((state) => itemIdFromState(state) === row.itemId);
  const cells: number[] = [];
  blocks.forEach((index, cell) => {
    if (matches[index]) cells.push(cell);
  });
  return cells;
}

function showSettingsOutline(): void {
  const rows = listView === "settings" && loaded ? hud?.selected()?.settings ?? [] : [];
  const cells = rows.flatMap((row) => row.cells);
  settingsOutline.set(cells, loaded?.volume ?? null, assetsReady?.assets ?? null, loaded?.mesh ?? null);
}

function onListView(view: ListView): void {
  listView = view;
  showSettingsOutline();
}

function onRowHover(row: ListRowHover | null): void {
  const cells = row ? rowCells(row) : [];
  markOutline.set(cells, loaded?.volume ?? null, assetsReady?.assets ?? null, loaded?.mesh ?? null);
  if (!cells.length || !loaded) return;
  const { width, length } = loaded.volume;
  hud?.showBlockInfo(blockInfoHtml(...cellXyz(cells[0], width, length), cells.length));
}

function clearHover(): void {
  hud?.highlightMaterial(null);
  hoverOutline.set(null, null, null);
}

function onPointerMove(event: PointerEvent): void {
  if (!loaded || !hud) {
    clearHover();
    return;
  }
  if (event.target !== ctx.renderer.domElement) {
    clearHover();
    return;
  }
  const rect = ctx.renderer.domElement.getBoundingClientRect();
  ndc.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
  raycaster.setFromCamera(ndc, ctx.camera);
  const empty = new Set(assetsReady?.assets.empty ?? ["minecraft:air"]);
  const ox = raycaster.ray.origin.x + loaded.mesh.center[0];
  const oy = raycaster.ray.origin.y + loaded.mesh.min[1];
  const oz = raycaster.ray.origin.z + loaded.mesh.center[2];
  const hit = pickVoxel(
    loaded.volume,
    empty,
    ox,
    oy,
    oz,
    raycaster.ray.direction.x,
    raycaster.ray.direction.y,
    raycaster.ray.direction.z,
    hiddenVoxel,
  );
  if (!hit) {
    clearHover();
    return;
  }
  const itemId = itemIdFromState(hit.state);
  const held = loaded.volume.contents?.get(idxXyz(hit.x, hit.y, hit.z, loaded.volume.width, loaded.volume.length));
  hud.highlightMaterial(itemId, blockSettingLabels(hit.state, held, itemName));
  hoverOutline.set(hit, assetsReady?.assets ?? null, loaded.mesh);
  hud.showBlockInfo(blockInfoHtml(hit.x, hit.y, hit.z));
}

async function viewStamp(stamp: Stamp): Promise<void> {
  if (viewingId === stamp.id && loaded) return;
  const gen = ++loadGen;
  const started = performance.now();
  setStatus(`Loading ${stamp.name}…`, SLOW_LOAD_MS);
  try {
    const initial = assetsReady ?? await blockAssets;
    if (gen !== loadGen) return;
    // The current build and its layers stay up while the next one loads, then swap in one frame.
    if (!solids.size) solids = new Map(solidBlocks(initial.assets.solids).map((block) => [block.id, block]));
    let drawn: ReturnType<typeof withSwaps>;
    const next = await loadSchematicMesh(stamp.schem, initial.assets, initial.texture, (original) => (drawn = withSwaps(stamp, original)).volume);
    if (gen !== loadGen) {
      disposeSchematic(ctx.scene, next);
      return;
    }
    disposeSchematic(ctx.scene, loaded);
    clearHover();
    loaded = next;
    ({ sources, swaps } = drawn!);
    hiddenPalette = hiddenStates(next.volume.palette, blockFilter);
    if (initial !== assetsReady) refreshAppearance();
    viewingId = stamp.id;
    markOutline.set([], null, null, null);
    settingsOutline.set([], null, null, null);
    hud?.showBlockInfo("");
    showLists(stamp);
    slices?.setVolume(next.volume);
    // What was hidden for the last stamp stays hidden, from this one's first frame.
    const layers = slices?.state();
    if ((layers && hiddenSlices(layers).length) || hiddenPalette.includes(true)) applySliceMask(next, initial.assets, hiddenVoxel);
    syncVisibility();
    showSettingsOutline();
    ctx.scene.add(next.group);
    refreshRedstoneLabels();
    rulers.set({ ...next.volume, center: next.mesh.center, min: next.mesh.min });
    const focus = schematicFocus(next.mesh);
    if (framed) camera.setSubject(focus.center, focus.extent);
    else camera.setFit(focus.center, focus.extent);
    framed = true;
    setStatus("");
    if (import.meta.env.DEV) {
      loadTimings.push({ id: stamp.id, ms: Math.round(performance.now() - started), ...lastLoadPhases });
      if (loadTimings.length > 2000) loadTimings.shift();
    }
  } catch (error) {
    if (gen !== loadGen) return;
    console.error(error);
    setStatus(error instanceof Error ? error.message : "Failed to load schematic");
  }
}

/** Click a panel's fold button, by panel selector. */
function foldPanel(selector: string): void {
  document.querySelector<HTMLButtonElement>(`${selector} .panel-fold`)?.click();
}

/** Theme, hotkey help and credits buttons on the camera toolbar, and every keyboard shortcut. */
function mountShortcutsAndExtras(): void {
  const bindings: Hotkey[] = [
    { group: "Camera", keys: ["A"], match: ["a"], label: "Rotate left 45°", run: () => camera.act("left") },
    { group: "Camera", keys: ["D"], match: ["d"], label: "Rotate right 45°", run: () => camera.act("right") },
    { group: "Camera", keys: ["W"], match: ["w"], label: "Look from higher", run: () => camera.act("up") },
    { group: "Camera", keys: ["S"], match: ["s"], label: "Look from lower", run: () => camera.act("down") },
    { group: "Camera", keys: ["E", "+"], match: ["e", "+", "="], label: "Move closer", run: () => camera.act("in") },
    { group: "Camera", keys: ["Q", "−"], match: ["q", "-", "_"], label: "Move farther", run: () => camera.act("out") },
    { group: "Camera", keys: ["R", "Home"], match: ["r", "Home"], label: "Reset the view", run: () => camera.act("recenter") },
    { group: "Camera", keys: ["G"], match: ["g"], label: "Rulers around the build", run: () => camera.toggleRulers() },
    { group: "Camera", keys: ["N"], match: ["n"], label: "Redstone numbers (dust power, repeater delay)", run: () => camera.toggleNumbers() },
    { group: "Stamps", keys: ["← → ↑ ↓"], match: [], label: "Move through the stamps shown", run: () => {} },
    { group: "Stamps", keys: ["/"], match: ["/"], label: "Search (everything, or the open category)", run: () => hud?.focusSearch() },
    { group: "Stamps", keys: ["Backspace"], match: ["Backspace"], label: "Back to all categories", run: () => hud?.back() },
    { group: "Stamps", keys: ["B"], match: ["b"], label: "Show stamps as pictures or a list", run: () => hud?.toggleLayout() },
    { group: "Stamps", keys: ["F"], match: ["f"], label: "Star or unstar the open stamp", run: () => hud?.toggleStar() },
    { group: "Stamps", keys: ["C"], match: ["c"], label: "Put the open stamp in a collection", run: () => hud?.toggleCollections() },
    { group: "Stamps", keys: ["O"], match: ["o"], label: "Browse full screen, a page at a time", run: () => hud?.openBook() },
    { group: "Visibility", keys: ["V"], match: ["v"], label: "Switch layers between Y, X and Z", run: () => slices?.toggleAxis() },
    { group: "Visibility", keys: ["0"], match: ["0"], label: "Show every layer and block again", run: showEverything },
    { group: "Visibility", keys: ["X"], match: ["x"], label: "Try another solid block in the build", run: () => hud?.toggleSolidPicker() },
    { group: "Panels", keys: ["1"], match: ["1"], label: "Fold or open stamps", run: () => foldPanel(".hud-library") },
    { group: "Panels", keys: ["2"], match: ["2"], label: "Open the Visibility tab: layers and blocks", run: () => hud?.openListView("visibility") },
    { group: "Panels", keys: ["3"], match: ["3"], label: "Fold or open the lists", run: () => foldPanel(".hud-materials") },
    { group: "Panels", keys: ["4"], match: ["4"], label: "Fold or open block info", run: () => foldPanel(".hud-info") },
    { group: "Panels", keys: ["L"], match: ["l"], label: "Next tab: visibility, shopping list, block setup", run: () => hud?.toggleListView() },
    { group: "Look", keys: ["T"], match: ["t"], label: "Switch light / dark mode", run: toggleTheme },
    { group: "Look", keys: ["?"], match: ["?"], label: "Show these shortcuts", run: () => help.toggle() },
    { group: "Look", keys: ["I"], match: ["i"], label: "About & credits", run: () => about.toggle() },
    { group: "Look", keys: ["Esc"], match: ["Escape"], label: "Close this panel, or leave the search box", run: () => closeOpenDialog() },
  ];
  const help = mountHotkeyHelp(bindings);
  const about = mountAbout();
  void blockAssets.then((ready) => about.setTextures(ready.assets.packName)).catch(() => {});

  camera.extras.innerHTML = `
    <button type="button" data-extra="theme"></button>
    <button type="button" data-extra="help" title="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts (?)">${icon("keyboard")}</button>
    <button type="button" data-extra="about" title="About & credits (I)" aria-label="About and credits (I)">${icon("info")}</button>`;
  const themeBtn = camera.extras.querySelector<HTMLButtonElement>('[data-extra="theme"]')!;
  const syncThemeButton = () => {
    const bright = getTheme() === "bright";
    themeBtn.innerHTML = icon(bright ? "moon" : "sun");
    themeBtn.title = `Switch to ${bright ? "dark" : "light"} mode (T)`;
    themeBtn.setAttribute("aria-label", themeBtn.title);
  };
  syncThemeButton();
  onThemeChange(syncThemeButton);
  themeBtn.addEventListener("click", toggleTheme);
  camera.extras.querySelector('[data-extra="help"]')!.addEventListener("click", () => help.toggle());
  camera.extras.querySelector('[data-extra="about"]')!.addEventListener("click", () => about.toggle());

  installHotkeys(bindings);
  document.addEventListener("keydown", (event) => {
    const target = event.target as HTMLElement | null;
    if (event.key === "Escape" && target?.id === "hud-search") target.blur();
  });
}

async function main(): Promise<void> {
  const catalogRes = await fetch("/catalog.json");
  if (!catalogRes.ok) {
    setStatus("Missing catalog.json — run npm run generate-guides");
    return;
  }
  const catalog = hydrateCatalog(await catalogRes.json());
  hud = mountStampHud(
    hudRoot,
    catalog,
    (stamp) => {
      void viewStamp(stamp);
    },
    onRowHover,
    onListView,
    { filter: blockFilter, onChange: onBlocksChanged },
    { pick: pickSolid, reset: resetSolids, cells: () => (loaded ? swapCells(loaded.original, sources, swaps, solids) : []) },
  );
  const visibilityTab = hudRoot.querySelector<HTMLElement>("#hud-visibility")!;
  slices = mountSlicesPanel(visibilityTab, scheduleSliceRebuild, saveLayers);
  mountShortcutsAndExtras();
  ctx.renderer.domElement.addEventListener("pointermove", onPointerMove);
  document.addEventListener("pointermove", (event) => {
    if (event.target !== ctx.renderer.domElement) {
      clearHover();
    }
  });

  void blockAssets.then((ready) => {
    assetsReady = ready;
  }).catch(console.warn);
}

function refreshAppearance(): void {
  if (!loaded || !assetsReady) return;
  clearHover();
  for (const material of loaded.display.material as THREE.MeshBasicMaterial[]) {
    material.map = assetsReady.texture;
  }
  applySliceMask(loaded, assetsReady.assets, hiddenVoxel);
}

/** Draw with block models exported since the page opened; the ones already loaded stay if the new ones can't be read. */
async function reloadBlockModels(): Promise<void> {
  const before = assetsReady ?? (await blockAssets);
  assetsReady = await loadMcAssets();
  refreshAppearance();
  before.texture.dispose();
}
import.meta.hot?.on("stamp:block-models", () => void reloadBlockModels().catch(console.warn));

void main();
