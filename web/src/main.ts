/**
 * Category / library HUD over a Three.js world. Picking a stamp loads it in 3D.
 */
import * as THREE from "three";
import { hydrateCatalog, mountStampHud, type ListRowHover, type ListView, type Stamp } from "./book/stampBook";
import { blockSettingLabels, contentsLines, settingsSummary, stateSettings, titleCaseId } from "./schem/blockSettings";
import { itemIdFromState } from "./schem/itemId";
import { idxXyz } from "./schem/parseSchem";
import { pickVoxel } from "./viewer/blockPick";
import { createBlockGrid } from "./viewer/blockGrid";
import { createRedstoneLabels } from "./viewer/redstoneLabels";
import { mountCameraToolbar } from "./viewer/cameraToolbar";
import { createHoverOutline } from "./viewer/hoverOutline";
import { createBlockCallout } from "./viewer/blockCallout";
import { blockAabb, expandAabb, voxelWorldOrigin } from "./viewer/blockBounds";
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
import { voxelHiddenBySlices } from "./viewer/slices";
import { mountBenchPanel, type BenchPanel } from "./viewer/benchPanel";
import type { BenchRun } from "./viewer/benchRun";
import { mountSlicesPanel } from "./viewer/slicesPanel";
import { icon } from "./icons/icons";
import { installHotkeys, type Hotkey } from "./viewer/hotkeys";
import { closeOpenDialog, mountAbout, mountHotkeyHelp } from "./viewer/overlays";
import { bindSceneTheme, getTheme, onThemeChange, toggleTheme } from "./viewer/theme";

const world = document.getElementById("world")!;
const hudRoot = document.getElementById("hud-root")!;
const cameraRoot = document.getElementById("camera-root")!;
const statusEl = document.getElementById("status")!;

const ctx = initScene(world);
const blockGrid = createBlockGrid(ctx.scene, ctx.renderer);
const NUMBERS_KEY = "schematic-stamp-numbers";
const redstoneLabels = createRedstoneLabels(ctx.scene, localStorage.getItem(NUMBERS_KEY) !== "off");
const camera = mountCameraToolbar(cameraRoot, ctx.camera, ctx.controls, {
  numbersOn: redstoneLabels.enabled(),
  onNumbersToggle(on) {
    redstoneLabels.setEnabled(on);
    localStorage.setItem(NUMBERS_KEY, on ? "on" : "off");
  },
  onGridToggle(on) {
    blockGrid.setEnabled(on);
    if (on) refreshBlockGrid();
  },
});
const hoverOutline = createHoverOutline(ctx.scene, ctx.renderer);
const markOutline = createMarkOutline(ctx.scene, ctx.renderer);
/** Amber boxes on every block that needs a hand setting, while the Settings list is open. */
const settingsOutline = createMarkOutline(ctx.scene, ctx.renderer, 0xffb347, 0.7, 9);
/** The circuit debugger's watched and breakpoint blocks. */
const watchOutline = createMarkOutline(ctx.scene, ctx.renderer, 0xff5ad2, 0.85, 11);
/** The circuit debugger's selected block, drawn over the watch outlines. */
const selectOutline = createMarkOutline(ctx.scene, ctx.renderer, 0xffd84a, 1, 12);
let listView: ListView = "shopping";
bindSceneTheme(ctx.scene, ctx.ground);
/** The tag hanging off the debugger's selected block. */
const callout = createBlockCallout(world, ctx.camera);
let selectedCell: [number, number, number] | null = null;
startLoop(ctx, () => callout.frame());

const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();

let loaded: LoadedSchematic | null = null;
let viewingId = "";
let loadGen = 0;
const blockAssets = loadMcAssets();
let assetsReady: Awaited<ReturnType<typeof loadMcAssets>> | null = null;
let hud: ReturnType<typeof mountStampHud> | null = null;
let slices: ReturnType<typeof mountSlicesPanel> | null = null;
let sliceRaf = 0;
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
        slices: state
          ? {
              axis: state.axis,
              count: (state.axis === "vertical" ? state.vertical : state.horizontal).length,
              hidden: (state.axis === "vertical" ? state.vertical : state.horizontal)
                .map((shown, i) => (shown === false ? i : -1))
                .filter((i) => i >= 0),
            }
          : null,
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
  return state ? voxelHiddenBySlices(state, x, y, z) : false;
}

function refreshRedstoneLabels(): void {
  redstoneLabels.set(loaded?.volume ?? null, loaded?.mesh ?? null, hiddenVoxel);
}

function refreshBlockGrid(): void {
  if (!loaded) {
    blockGrid.set(null, null, new Set());
    return;
  }
  const empty = new Set(assetsReady?.assets.empty ?? ["minecraft:air"]);
  blockGrid.set(loaded.volume, loaded.mesh, empty, hiddenVoxel);
}

/** The blocks of the bench run's current tick, shown in place of the saved schematic; null shows it as saved. */
let benchBlocks: { blocks: Uint16Array; palette: string[] } | null = null;
let bench: BenchPanel | null = null;
/** How much of the window the circuit dock covers at the bottom; the 3D view centres in the space above it. */
let dockHeight = 0;

function centreAboveDock(): void {
  const { clientWidth: width, clientHeight: height } = ctx.renderer.domElement;
  if (dockHeight > 0 && width && height) ctx.camera.setViewOffset(width, height, 0, Math.round(dockHeight / 2), width, height);
  else ctx.camera.clearViewOffset();
}
window.addEventListener("resize", centreAboveDock);

function showBenchTick(run: BenchRun | null, tick: number): void {
  benchBlocks = run && loaded && assetsReady && run.traced ? run.volumeAt(loaded.volume, tick, assetsReady.assets) : null;
  scheduleSliceRebuild();
}

function scheduleSliceRebuild(): void {
  if (sliceRaf) return;
  sliceRaf = requestAnimationFrame(() => {
    sliceRaf = 0;
    const state = slices?.state();
    if (!loaded || !assetsReady || !state) return;
    applySliceMask(loaded, assetsReady.assets, (x, y, z) => voxelHiddenBySlices(state, x, y, z), benchBlocks);
    sliceRebuilds++;
    refreshRedstoneLabels();
    if (blockGrid.enabled()) refreshBlockGrid();
    clearHover();
  });
}

function setStatus(text: string): void {
  statusEl.textContent = text;
  statusEl.hidden = !text;
}

function itemName(itemId: string): string {
  const full = itemId.includes(":") ? itemId : `minecraft:${itemId}`;
  const row = hud?.selected()?.materials.find((item) => item.id === full || item.id === itemId);
  return row ? row.name : titleCaseId(itemId);
}

const escHtml = (text: string) =>
  text.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);

/**
 * Block info panel contents, always in the same order: position, block, settings, contents, notes,
 * then any other blocks of the hovered list row.
 */
function blockInfoHtml(x: number, y: number, z: number, others: [number, number, number][] = []): string {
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
  const pos = (px: number, py: number, pz: number) => `<span>X <b>${px}</b></span><span>Y <b>${py}</b></span><span>Z <b>${pz}</b></span>`;
  return (
    `<div class="info-pos">${pos(x, y, z)}</div>` +
    `<div class="info-block"><canvas class="item-icon" data-item-icon="${escHtml(itemId)}" width="${ITEM_ICON_DISPLAY}" height="${ITEM_ICON_DISPLAY}"></canvas><div><b>${escHtml(itemName(itemId))}</b><code>${escHtml(state.replace(/^minecraft:/, ""))}</code></div></div>` +
    list("Settings", settings, held.length ? undefined : "Default: nothing to set by hand") +
    list("Holds", held) +
    list("Notes", notes) +
    (others.length
      ? `<section><h3>Also at</h3><ul class="info-others">${others
          .slice(0, 12)
          .map(([ox, oy, oz]) => `<li class="info-pos">${pos(ox, oy, oz)}</li>`)
          .join("")}${others.length > 12 ? `<li class="meta">and ${others.length - 12} more</li>` : ""}</ul></section>`
      : "")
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
  const [first, ...rest] = cells.map((cell) => cellXyz(cell, width, length));
  hud?.showBlockInfo(blockInfoHtml(...first, rest));
}

function clearHover(): void {
  hud?.highlightMaterial(null);
  hoverOutline.set(null, null, null);
}

/** The block under the pointer, or null. */
function voxelUnder(event: PointerEvent): ReturnType<typeof pickVoxel> | null {
  if (!loaded) return null;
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
  return hit ?? null;
}

function onPointerMove(event: PointerEvent): void {
  if (!loaded || !hud || event.target !== ctx.renderer.domElement) {
    clearHover();
    return;
  }
  const hit = voxelUnder(event);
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
  setStatus(`Loading ${stamp.name}…`);
  try {
    const initial = assetsReady ?? await blockAssets;
    if (gen !== loadGen) return;
    disposeSchematic(ctx.scene, loaded);
    loaded = null;
    benchBlocks = null;
    bench?.hide();
    slices?.setVolume(null);
    refreshBlockGrid();
    refreshRedstoneLabels();
    clearHover();
    const next = await loadSchematicMesh(stamp.schem, initial.assets, initial.texture);
    if (gen !== loadGen) {
      disposeSchematic(ctx.scene, next);
      return;
    }
    loaded = next;
    if (initial !== assetsReady) refreshAppearance();
    viewingId = stamp.id;
    markOutline.set([], null, null, null);
    settingsOutline.set([], null, null, null);
    hud?.showBlockInfo(`<p class="meta">Hover a block in the view, or a row in a list.</p>`);
    hud?.setSettings(stamp.id, settingsSummary(next.volume.blocks, next.volume.palette, itemName, next.volume.contents, itemIdFromState));
    slices?.setVolume(next.volume);
    showSettingsOutline();
    ctx.scene.add(next.group);
    refreshRedstoneLabels();
    if (blockGrid.enabled()) refreshBlockGrid();
    const focus = schematicFocus(next.mesh);
    camera.setFit(focus.center, focus.extent);
    setStatus("");
    void bench?.show({ id: stamp.id, schem: stamp.schem, title: stamp.name });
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
    { group: "Camera", keys: ["G"], match: ["g"], label: "Outline every block", run: () => camera.toggleGrid() },
    { group: "Camera", keys: ["N"], match: ["n"], label: "Redstone numbers (dust power, repeater delay)", run: () => camera.toggleNumbers() },
    { group: "Stamps", keys: ["← → ↑ ↓"], match: [], label: "Move through the stamps shown", run: () => {} },
    { group: "Stamps", keys: ["/"], match: ["/"], label: "Search (everything, or the open category)", run: () => hud?.focusSearch() },
    { group: "Stamps", keys: ["Backspace"], match: ["Backspace"], label: "Back to all categories", run: () => hud?.back() },
    { group: "Stamps", keys: ["B"], match: ["b"], label: "Show stamps as pictures or a list", run: () => hud?.toggleLayout() },
    { group: "Stamps", keys: ["F"], match: ["f"], label: "Star or unstar the open stamp", run: () => hud?.toggleStar() },
    { group: "Layers", keys: ["V"], match: ["v"], label: "Switch vertical / horizontal layers", run: () => slices?.toggleAxis() },
    { group: "Layers", keys: ["0"], match: ["0"], label: "Show every layer again", run: () => slices?.showAll() },
    { group: "Panels", keys: ["1"], match: ["1"], label: "Fold or open stamps", run: () => foldPanel(".hud-library") },
    { group: "Panels", keys: ["2"], match: ["2"], label: "Fold or open layers", run: () => foldPanel("#hud-slices") },
    { group: "Panels", keys: ["3"], match: ["3"], label: "Fold or open the lists", run: () => foldPanel(".hud-materials") },
    { group: "Panels", keys: ["4"], match: ["4"], label: "Fold or open block info", run: () => foldPanel(".hud-info") },
    { group: "Panels", keys: ["L"], match: ["l"], label: "Switch shopping list / settings", run: () => hud?.toggleListView() },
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
  bench = mountBenchPanel(document.body, {
    onTick: showBenchTick,
    onSelect: (cell) => {
      const volume = loaded?.volume;
      const inside = volume && cell && cell[0] < volume.width && cell[1] < volume.height && cell[2] < volume.length;
      selectedCell = inside ? cell : null;
      selectOutline.set(inside ? [cell[0] + cell[2] * volume.width + cell[1] * volume.width * volume.length] : [], volume ?? null, assetsReady?.assets ?? null, loaded?.mesh ?? null);
    },
    onCallout: (info) => {
      const volume = loaded?.volume;
      const mesh = loaded?.mesh;
      if (!info || !selectedCell || !volume || !mesh) return callout.set(null, null);
      const [x, y, z] = selectedCell;
      const state = volume.palette[volume.blocks[x + z * volume.width + y * volume.width * volume.length]];
      const box = expandAabb(blockAabb(assetsReady?.assets?.states[state]?.quads ?? []), 0.06);
      const [ox, oy, oz] = voxelWorldOrigin(x, y, z, mesh);
      callout.set({ min: [box.min[0] + ox, box.min[1] + oy, box.min[2] + oz], max: [box.max[0] + ox, box.max[1] + oy, box.max[2] + oz] }, info);
    },
    onCells: (cells) => {
      const volume = loaded?.volume;
      const inside = volume ? cells.filter(([x, y, z]) => x < volume.width && y < volume.height && z < volume.length) : [];
      watchOutline.set(volume ? inside.map(([x, y, z]) => x + z * volume.width + y * volume.width * volume.length) : [], volume ?? null, assetsReady?.assets ?? null, loaded?.mesh ?? null);
    },
    reloadAssets: async () => {
      assetsReady = await loadMcAssets(String(Date.now()));
      refreshAppearance();
    },
    sideHost: () => document.querySelector<HTMLElement>(".hud-col-right"),
    onDock: (height) => {
      dockHeight = height;
      centreAboveDock();
    },
    schematic: () => {
      const volume = loaded?.volume;
      if (!volume) return null;
      const { width, height, length, palette, blocks } = volume;
      return {
        size: { width, height, length },
        stateAt: (x, y, z) => (x < width && y < height && z < length ? palette[blocks[idxXyz(x, y, z, width, length)]] : undefined),
      };
    },
  });
  hud = mountStampHud(
    hudRoot,
    catalog,
    (stamp) => {
      void viewStamp(stamp);
    },
    onRowHover,
    onListView,
  );
  slices = mountSlicesPanel(hudRoot.querySelector<HTMLElement>(".hud-col-left") ?? hudRoot, scheduleSliceRebuild);
  mountShortcutsAndExtras();
  ctx.renderer.domElement.addEventListener("pointermove", onPointerMove);
  let downAt: [number, number] | null = null;
  ctx.renderer.domElement.addEventListener("pointerdown", (event) => (downAt = [event.clientX, event.clientY]));
  ctx.renderer.domElement.addEventListener("pointerup", (event) => {
    const moved = downAt ? Math.hypot(event.clientX - downAt[0], event.clientY - downAt[1]) : 99;
    downAt = null;
    if (moved > 5 || !bench?.picking()) return;
    const hit = voxelUnder(event);
    if (!hit) return;
    const block = { x: hit.x, y: hit.y, z: hit.z, state: hit.state };
    if (event.button === 2) bench.menu(block, event.clientX, event.clientY);
    else if (event.button === 0) bench.pick(block);
  });
  ctx.renderer.domElement.addEventListener("contextmenu", (event) => {
    if (bench?.picking()) event.preventDefault();
  });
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
  applySliceMask(loaded, assetsReady.assets, hiddenVoxel, benchBlocks);
}

void main();
