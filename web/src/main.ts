/**
 * Library HUD over a Three.js world. Picking a stamp loads it in 3D.
 */
import { abort, arriving, land, setFlightField } from "./viewer/flight";
import { fadePage } from "./viewer/panelMotion";
import { pictureLook } from "./viewer/pictureAngle";
import * as THREE from "three";
import { shownMaterials } from "./book/blockRows";
import { hydrateCatalog, loadMaterials, type Stamp } from "./book/catalog";
import { mountStampHud, type FloorList, type ListRowHover, type ListView, type ViewMode } from "./book/stampBook";
import type { StampChanges } from "./book/saveOffer";
import { alike, changeable, changeSetting, countBlocks, mergeCells, sameChanges, settingCells, settingWords, type SettingChanges } from "./viewer/blockSet";
import { blockSettingLabels, contentsLines, settingsSummary, sharedDetails, titleCaseId } from "./schem/blockSettings";
import { itemIdFromState, parseState } from "./schem/itemId";
import { baseName, type McAssets } from "./schem/meshBuild";
import { idxXyz, type SchematicVolume } from "./schem/parseSchem";
import { voxelWorldOrigin } from "./viewer/blockBounds";
import { pickVoxel, type VoxelHit } from "./viewer/blockPick";
import { mountPhoneLayout } from "./viewer/phoneLayout";
import { createRulers } from "./viewer/rulers";
import { createRedstoneLabels } from "./viewer/redstoneLabels";
import { mountCameraToolbar } from "./viewer/cameraToolbar";
import { createHoverOutline } from "./viewer/hoverOutline";
import { createLayerOutline, type Layer } from "./viewer/layerOutline";
import { cellXyz, createMarkOutline, shownCells } from "./viewer/markOutline";
import { createFurnishing, type Furnishing } from "./furnishing";
import { createHousePlans } from "./housePlans";
import { furnish, furnishedPlan } from "./viewer/furniture";
import { onStillClick } from "./viewer/stillClick";
import { ITEM_ICON_DISPLAY } from "./book/itemIcons";
import { initScene, sizeStage, startLoop, widenStage } from "./viewer/scene";
import {
  applySliceMask,
  disposeSchematic,
  lightGround,
  lastLoadPhases,
  loadMcAssets,
  loadSchematicMesh,
  loadVolume,
  schematicFocus,
  type LoadedSchematic,
} from "./viewer/schematicMesh";
import { hiddenSlices, layerRanges, layersHoldBlocks, layersToSave, voxelHiddenBySlices } from "./viewer/slices";
import { blockRows, createBlockFilter, hiddenStates } from "./viewer/visibility";
import { drawnStates, forgetModels, loadModels } from "./viewer/blockModels";
import {
  changesCircuit,
  chooseSwaps,
  itemsFor,
  mainSolid,
  shapeOf,
  readPreference,
  swapCatalog,
  swapSources,
  swapVolume,
  swapWarning,
  swapWarnings,
  takesPreference,
  withRecent,
  writePreference,
  type SwapCatalog,
  type SwapChoice,
  type SwappedRow,
  type SwapSource,
  type SwappedCells,
} from "./viewer/blockSwap";
import { choicesOn, floorCells, followHouse, partCells, partRows, sourcesOn, swapOn, swapParts, textureOn, withoutEmpty, type FloorCells, type FloorEdit, type SwapPart } from "./viewer/floorSwaps";
import { buildPalettes, buildParts, wears, type BuildPalette, type PlacedSource } from "./viewer/buildPalette";
import { isFlat, mixable, otherShapes, palettesFor, type Texture, type TextureChoice } from "./viewer/texture";
import { occupiedBox, sameSize, standChanges, stepChanges, stepExtras, stepSettings, stepWork, type BuildStep } from "./viewer/buildSteps";
import { floorTitle, mountFloorPicker } from "./viewer/floorPicker";
import { PASSABLE, readHouse, type Floor, type FloorPlan, type HouseReader } from "./viewer/floors";
import { measureRooms, nameRoom, readRoomNames, roomNames, roomOwners, writeRoomNames, type RoomFacts, type RoomName } from "./viewer/rooms";
import { viewFor } from "./viewer/floorSheets";
import { houseSide } from "./viewer/houseSide";
import { createInsideView, SPACE_COLORS } from "./viewer/insideView";
import { mountSlicesPanel } from "./viewer/slicesPanel";
import { icon, type IconName } from "./icons/icons";
import { installHotkeys, type Hotkey } from "./viewer/hotkeys";
import { closeOpenDialog, mountAbout, mountHotkeyHelp } from "./viewer/overlays";
import { createKeptEdits, type Edits } from "./viewer/keptEdits";
import { namesShown, restoreNames, showNames } from "./viewer/buttonNames";
import { createBlockPictures } from "./viewer/blockPicture";
import { createListPictures } from "./viewer/listPictures";
import { createPrettyView } from "./viewer/prettyView";
import { mountPrettyPanel } from "./viewer/prettyPanel";
import { loadPretty, savePretty } from "./viewer/prettySettings";
import { isPretty } from "./viewer/daylight";
import { finishOf } from "./schem/finish";
import { bindSceneTheme, getTheme, onThemeChange, toggleTheme } from "./viewer/theme";

const world = document.getElementById("world")!;
const hudRoot = document.getElementById("hud-root")!;
const cameraRoot = document.getElementById("camera-root")!;
const statusEl = document.getElementById("status")!;

restoreNames();
const ctx = initScene(world);
const RULERS_KEY = "schematic-stamp-rulers";
const rulers = createRulers(ctx.scene, ctx.renderer, localStorage.getItem(RULERS_KEY) === "on", getTheme());
onThemeChange((theme) => rulers.setTheme(theme));
const NUMBERS_KEY = "schematic-stamp-numbers";
const redstoneLabels = createRedstoneLabels(ctx.scene, localStorage.getItem(NUMBERS_KEY) !== "off");
const PRETTY_KEY = "schematic-stamp-pretty";
let prettySettings = loadPretty();
const view = createPrettyView(ctx.renderer, ctx.scene, ctx.camera, ctx.controls.target, prettySettings);
let prettyPanel: ReturnType<typeof mountPrettyPanel> | null = null;
/** Side of the picture in the Block panel. */
const BLOCK_PICTURE = 60;
const blockPictures = createBlockPictures(ctx.renderer, () => assetsReady, () => prettySettings);
// The whole page: the full-screen book lies outside the panels.
const listPictures = createListPictures(document.body, blockPictures, () => assetsReady?.assets ?? null);
let listView: ListView = "visibility";
const camera = mountCameraToolbar(cameraRoot, ctx.camera, ctx.controls, {
  prettyOn: localStorage.getItem(PRETTY_KEY) === "on",
  onPrettyToggle(on) {
    view.toggle(on);
    if (!on) prettyPanel?.close();
    paintBlockPicture();
    listPictures.refresh();
    localStorage.setItem(PRETTY_KEY, on ? "on" : "off");
  },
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
prettyPanel = mountPrettyPanel({
  button: cameraRoot.querySelector<HTMLButtonElement>("[data-pretty-more]")!,
  view: world,
  settings: prettySettings,
  onChange(next) {
    prettySettings = next;
    view.set(next);
    savePretty(next);
  },
});
/** How much of the 3D view's height a build takes up when it opens, until its own size is known. */
const LANDING = 0.75;
setFlightField({
  landing() {
    const { left, top, width, height } = world.getBoundingClientRect();
    return { x: left + width / 2, y: top + height / 2, size: Math.min(width, height) * LANDING };
  },
  standing() {
    const box = world.getBoundingClientRect();
    if (!loaded || !box.width || document.documentElement.hasAttribute("data-start")) return null;
    const { min, max } = loaded.mesh;
    const at = (axis: 0 | 1 | 2, end: number) => (end ? max[axis] : min[axis]) - (axis === 1 ? min[1] : (min[axis] + max[axis]) / 2);
    ctx.camera.updateMatrixWorld();
    const corners = Array.from({ length: 8 }, (_, n) => new THREE.Vector3(at(0, n & 1), at(1, n & 2), at(2, n & 4)).project(ctx.camera));
    const xs = corners.map(({ x }) => box.left + ((x + 1) / 2) * box.width);
    const ys = corners.map(({ y }) => box.top + ((1 - y) / 2) * box.height);
    const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    return { id: viewingId, spot: { x: (left + right) / 2, y: (top + bottom) / 2, size: Math.max(right - left, bottom - top) } };
  },
});
ctx.onResize = () => {
  camera.refit();
  renderLoop.requestRender();
};
/** Blue boxes on the blocks with water in them, while that tab is open: the water itself is not drawn. */
const waterOutline = createMarkOutline(ctx.scene, ctx.renderer, 0x3f8cff, 1, 9);
const hoverOutline = createHoverOutline(ctx.scene, ctx.renderer);
const markOutline = createMarkOutline(ctx.scene, ctx.renderer);
const layerOutline = createLayerOutline(ctx.scene, ctx.renderer);
/** The layer whose square the pointer is on. */
let pointedLayer: Layer | null = null;
/** Amber boxes on every block that needs a hand setting, while the Block setup tab is open. */
const settingsOutline = createMarkOutline(ctx.scene, ctx.renderer, 0xffb347, 0.7, 9);
/** What changes in the step showing: green goes in, red comes out, amber is set another way, violet the game does itself. */
const stepOutlines = {
  placed: createMarkOutline(ctx.scene, ctx.renderer, 0x5ee08a, 0.95, 9),
  removed: createMarkOutline(ctx.scene, ctx.renderer, 0xff6b6b, 0.95, 9),
  set: createMarkOutline(ctx.scene, ctx.renderer, 0xffb347, 0.95, 9),
  auto: createMarkOutline(ctx.scene, ctx.renderer, 0xb79bff, 0.95, 9),
};
/** The open stamp's steps once read, and which one shows; null is the finished build. */
let building: { steps: BuildStep[]; volumes: SchematicVolume[]; at: number | null; framed: boolean } | null = null;
/** How many blocks Block setup outlines now, for the probe. */
let outlinedCells = 0;
/** The block clicked in the view: it stays outlined and described, whatever the pointer passes over, until let go. */
let heldBlock: { x: number; y: number; z: number } | null = null;
bindSceneTheme(ctx.scene, ctx.ground);
const renderLoop = startLoop(ctx, view);
const inside = createInsideView(ctx.scene, ctx.renderer, ctx.camera, ctx.controls.target, () => renderLoop.requestRender(), showPaper);
/** The open build's floors, as found or as set by hand; null while nothing in it is one. */
let house: { reader: HouseReader; key: string } | null = null;

const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();

let loaded: LoadedSchematic | null = null;
let viewingId = "";
let loadGen = 0;
/** The stamp on its way to the view, if any. */
let loadingId = "";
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
/** Every block on offer. */
let swapBlocks: SwapCatalog = swapCatalog({});
/** The open stamp's swappable blocks as built, and what each is shown as. */
let sources: SwapSource[] = [];
let swaps: SwapChoice = {};
/** Swaps picked in one stamp. These and the other changes to it below are kept in the browser too, by keptEdits. */
const ownSwaps = new Map<string, SwapChoice>();
/** What single floors of a house have instead; the one changed last is last. */
const ownFloors = new Map<string, FloorEdit[]>();
/** The open stamp's blocks by whose choice they follow. */
let parts: SwapPart[] = [];
/** The floor looked at, and what belongs to it. */
let floorHere: { key: string; name: string; cells: FloorCells } | null = null;
let floorOnly = true;
/** The plan looked at, `bare` without the furniture put in, with its rooms and the one chosen; null when no plan shows. */
let planned: { bare: FloorPlan; plan: FloorPlan; key: string; rooms: RoomFacts[]; selected: number } | null = null;
const givenNames = readRoomNames();
const housePlans = createHousePlans({
  house: () => house?.key ?? null,
  held: (key) => ({ furniture: furnishing?.held(key) ?? [], names: givenNames[key] ?? [] }),
  hold(key, { furniture, names }) {
    keepRoomNames(key, names);
    furnishing?.hold(key, furniture);
    void applySwaps();
  },
  panel: (info) => hud?.setPlans(info),
  named: () => hud?.setChanges(stampChanges()),
});
/** Textures made in one stamp. */
const ownTextures = new Map<string, TextureChoice>();
let textures: TextureChoice = {};
/** Blocks set differently in one stamp, like a gate closed, once an edit was kept. */
const ownSettings = new Map<string, SettingChanges>();
const keptEdits = createKeptEdits(localStorage);
/** The open stamp with its swaps made but every block set as it was. */
let built: SchematicVolume | null = null;
/** The open stamp as shown but for furniture put in. */
let bare: SchematicVolume | null = null;
let furnishing: Furnishing | null = null;
/** While the Block panel is being edited: the values picked, last one last, and whether they are for every block like the
 *  selected one. They are drawn at once, but count as changes only when kept. */
let edit: { set: Record<string, string>; all: boolean } | null = null;
let textureRaf = 0;
let preference = readPreference();
let swapRun = 0;
let sliceRebuilds = 0;
const loadTimings: { id: string; ms: number; shownMs?: number; fetchMs?: number; parseMs?: number; meshMs?: number }[] = [];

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
        swaps: Object.fromEntries(Object.entries(swaps).map(([from, swap]) => [from, swap.to])),
        textures,
        floors: (ownFloors.get(viewingId) ?? []).map(({ name, swaps: own, textures: mixed }) => ({ name, swaps: Object.fromEntries(Object.entries(own).map(([from, { to }]) => [from, to])), textures: Object.keys(mixed) })),
        changed: loaded ? partCells(loaded.original, parts, swapBlocks).reduce((sum, { cells }) => sum + cells.length, 0) : 0,
        settings: savedCells().flatMap(({ to, cells }) => cells.map((cell) => [cell, to])),
        outlined: outlinedCells,
        rulers: rulers.enabled(),
        pointedLayer,
        step: building ? building.at : undefined,
        pretty: isPretty(),
        floor: floorPicker.at(),
        rooms: planned?.rooms.map(({ cells }) => cells.length) ?? [],
        furniture: house && furnishing ? furnishing.known(house.key).map(({ at }) => at) : [],
        hiddenBlocks: loaded ? [...new Set(loaded.volume.palette.filter((_, i) => hiddenPalette[i]).map(itemIdFromState))] : [],
        sliceRebuilds,
        frames: renderLoop.frames(),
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

function hiddenLayer(x: number, y: number, z: number): boolean {
  const state = slices?.state();
  return !!state && voxelHiddenBySlices(state, x, y, z);
}

function pointLayer(layer: Layer | null): void {
  pointedLayer = layer;
  showPointedLayer();
}

/** A hidden layer is outlined as well: that shows where it would be. */
function showPointedLayer(): void {
  // Floors laid out side by side aren't where their layers are.
  const layer = spreadOn ? null : pointedLayer;
  const empty = emptyStates();
  layerOutline.set(layer, loaded, (x, y, z) => inside.hidden(x, y, z) || hiddenKind(x, y, z), (state) => empty.has(state));
  rulers.point(layer);
  renderLoop.requestRender();
}

/** Hidden by layer, by kind of block, or by looking inside. */
const hiddenVoxel = (x: number, y: number, z: number): boolean => inside.hidden(x, y, z) || hiddenByChoice(x, y, z);

function hiddenByChoice(x: number, y: number, z: number): boolean {
  return hiddenLayer(x, y, z) || hiddenKind(x, y, z);
}

function hiddenKind(x: number, y: number, z: number): boolean {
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
/** How far down one looks into a floor, from straight above. */
const LOOK_DOWN = 0.72;
const floorPicker = mountFloorPicker(world, lookInside, (floor) => inside.point(floor));

function syncVisibility(): void {
  const state = slices?.state();
  hud?.syncVisibility(state ? hiddenSlices(state).length : 0);
  hud?.setChanges(stampChanges());
  allHiddenNote.hidden = !loaded || !loaded.mesh.positions.length || loaded.display.geometry.getAttribute("position").count > 0;
}

/** How the open stamp differs from its file, or null until it has loaded. */
function stampChanges(): StampChanges | null {
  const state = slices?.state();
  const stamp = hud?.selected();
  // Saving keeps the finished build, so it is not offered while a step shows.
  if (!loaded || !state || !stamp || stamp.id !== viewingId || stepShows()) return null;
  const layers = layersToSave(state);
  const empty = emptyStates();
  const set = shownSettings();
  return {
    stampId: stamp.id,
    stampName: stamp.name,
    swappedTo: [...new Map(parts.flatMap((part) => part.sources.flatMap(({ id }) => {
      const to = part.swaps[id]?.to ?? id;
      const name = to !== id && swapBlocks.blocks.get(to)?.name;
      return name ? [[`${id}|${to}`, name] as const] : [];
    }))).values()],
    textured: [...new Set(parts.flatMap((part) => part.sources.flatMap(({ id }) => (part.textures[id] ? swapBlocks.blocks.get(id)?.name ?? titleCaseId(id) : []))))],
    settings: { count: set.reduce((sum, { cells }) => sum + countBlocks(loaded!.volume, cells), 0), words: built ? settingWords(set, built, (state) => itemName(itemIdFromState(state))) : [] },
    testsLost: stamp.category === "redstone" && (set.length > 0 || changesCircuit(sources, swaps, swapBlocks, textures)),
    furniture: furnishing?.count(houseKey(stamp)) ?? 0,
    plan: housePlans.nameOf(houseKey(stamp)),
    layers: layers && `${layers.axis.toUpperCase()} ${layerRanges(layers.shown)}`,
    layersHoldBlocks: !layers || layersHoldBlocks(state, loaded.volume, (block) => empty.has(block) || empty.has(baseName(block))),
    kindsHidden: hiddenPalette.includes(true),
  };
}

const keptSettings = (id: string): SettingChanges => ownSettings.get(id) ?? new Map();

/** The kept changes with the running edit on top. */
function draftSettings(id: string): SettingChanges {
  const kept = keptSettings(id);
  if (!edit || !heldBlock || !loaded || !built || id !== viewingId) return kept;
  const cell = idxXyz(heldBlock.x, heldBlock.y, heldBlock.z, built.width, built.length);
  const cells = edit.all ? alike(loaded.original, cell) : [cell];
  return Object.entries(edit.set).reduce((changes, [prop, value]) => changeSetting(built!, changes, cells, prop, value), kept);
}

const editChanges = () => edit !== null && !sameChanges(keptSettings(viewingId), draftSettings(viewingId));

/** The open stamp's cells whose block is set differently, for good. */
const shownSettings = () => (built ? settingCells(built, keptSettings(viewingId)) : []);

/** Every cell that differs from the open stamp's file, by what is there now. */
function savedCells(): SwappedCells[] {
  if (!loaded) return [];
  const latest = swapParts(loaded.original, sources, swaps, ownTextures.get(viewingId) ?? {}, ownFloors.get(viewingId) ?? []);
  return mergeCells(partCells(loaded.original, latest, swapBlocks), shownSettings());
}

/** Save the open stamp as shown, without its hidden layers when `cut`, as a new stamp and open it. */
async function saveShown(name: string, cut: boolean): Promise<void> {
  const state = slices?.state();
  if (!state || !hud || hud.selected()?.id !== viewingId) throw new Error("Wait for the stamp to open, then save again.");
  const from = hud.selected()!;
  await hud.saveAsNew(viewingId, name, (cut && layersToSave(state)) || undefined);
  // The new stamp has the changes now, and this one is as built again.
  forgetEdits(from.id);
  keepEdits(from);
}

/** Have a stamp's changes from an earlier visit, the first time it is opened. */
function recallEdits(stamp: Stamp): void {
  const edits = keptEdits.read(stamp);
  if (!edits) return;
  ownSwaps.set(stamp.id, edits.swaps);
  ownTextures.set(stamp.id, edits.textures);
  ownFloors.set(stamp.id, edits.floors);
  ownSettings.set(stamp.id, edits.settings);
}

function keepEdits(stamp: Stamp): void {
  keptEdits.write(stamp, { swaps: ownSwaps.get(stamp.id) ?? {}, textures: ownTextures.get(stamp.id) ?? {}, floors: ownFloors.get(stamp.id) ?? [], settings: keptSettings(stamp.id) });
}

function forgetEdits(id: string): void {
  ownSwaps.delete(id);
  ownTextures.delete(id);
  ownFloors.delete(id);
  ownSettings.delete(id);
}

/** Show the open stamp as built, with every layer. */
function undoChanges(): void {
  resetSwaps();
  slices?.showAll();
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

/** A stamp's swappable blocks, and what has been chosen for them. */
function stampSwaps(stamp: Stamp, original: SchematicVolume, assets: McAssets): { sources: SwapSource[]; swaps: SwapChoice; textures: TextureChoice; parts: SwapPart[] } {
  const solid = (id: string) => (stamp.madeFrom ? swapBlocks.blocks.get(id)?.solid : swapBlocks.blocks.get(id)?.plain) === true;
  const found = swapSources(original, solid, new Set(assets.empty));
  const choice = chooseSwaps(original, found, ownSwaps.get(stamp.id) ?? {}, preference.block, stamp);
  const mixed = ownTextures.get(stamp.id) ?? {};
  return { sources: found, swaps: choice, textures: mixed, parts: swapParts(original, found, choice, mixed, ownFloors.get(stamp.id) ?? []) };
}

/** Work out a stamp's blocks and return the build to draw, with any swaps made and their models read. */
async function withSwaps(stamp: Stamp, original: SchematicVolume, assets: McAssets): Promise<ReturnType<typeof stampSwaps> & { built: SchematicVolume; bare: SchematicVolume; volume: SchematicVolume }> {
  const chosen = stampSwaps(stamp, original, assets);
  const built = swapVolume(original, partCells(original, chosen.parts, swapBlocks), swapBlocks);
  // Settings are for the finished build; a step shows its blocks as they are set just then.
  const bare = stamp.id === viewingId && stepShows() ? built : swapVolume(built, settingCells(built, draftSettings(stamp.id)), swapBlocks);
  const volume = furnish(bare, furnishing && !stamp.steps ? await furnishing.placed(houseKey(stamp)) : []);
  await loadModels(assets, drawnStates(volume));
  return { ...chosen, built, bare, volume };
}

/** What the swaps change in the List, which is always for the finished build, whichever step shows. */
function finishedSwaps(stamp: Stamp): SwappedRow[] {
  if (!loaded || !assetsReady || !building || building.at === null) return loaded ? partRows(loaded.original, parts, swapBlocks) : [];
  const finished = building.volumes[building.volumes.length - 1];
  return partRows(finished, stampSwaps(stamp, finished, assetsReady.assets).parts, swapBlocks);
}

/** The floor that swaps, textures and the List are for, or null for the whole build. */
const floorScope = () => (floorOnly && (listView === "design" || listView === "shopping") ? floorHere : null);

/** What a floor is made of, as drawn. */
function floorList({ key, cells }: NonNullable<typeof floorHere>, volume: SchematicVolume): FloorList {
  const kinds = volume.blocks.filter((_, cell) => cells[cell]);
  const counts = new Map<string, number>();
  for (const { id, count } of blockRows(kinds, volume.palette, emptyStates())) counts.set(id, count);
  const items = new Map<string, number>();
  const ids = volume.palette.map(itemIdFromState);
  const each = volume.palette.map(itemsFor);
  for (const kind of kinds) if (counts.has(ids[kind])) items.set(ids[kind], (items.get(ids[kind]) ?? 0) + each[kind]);
  // What the whole build's list does not ask for, like water, is no item here either.
  const gathered = new Set([...(hud?.selected()?.materials ?? []).map(({ id }) => id), ...(hud?.selected()?.extras ?? []).map(({ id }) => id), ...swapBlocks.blocks.keys()]);
  return {
    key,
    materials: [...items].filter(([id, count]) => count && gathered.has(id)).map(([id, count]) => ({ id, name: itemName(id), count })),
    kinds: [...counts].filter(([id]) => !gathered.has(id)).map(([id, count]) => ({ id, count })),
  };
}

/** The palettes for the whole of the open stamp, worked out once for each build. */
let dressing: { of: SchematicVolume; placed: PlacedSource[]; palettes: BuildPalette[]; before: Pick<Edits, "swaps" | "textures" | "floors"> | null } | null = null;

/** None for redstone, where blocks are chosen for what they do, nor while one floor is looked at. */
function dressesFor(stamp: Stamp): typeof dressing {
  if (!loaded || stamp.category === "redstone" || stamp.steps || floorScope() || !swapBlocks.complete) return null;
  if (dressing?.of !== loaded.original) {
    const placed = buildParts(loaded.original, sources, swapBlocks);
    dressing = { of: loaded.original, placed: placed ?? [], palettes: placed ? buildPalettes(swapBlocks, placed) : [], before: null };
  }
  return dressing;
}

/** Put a palette on the whole build; the one it has comes off, which brings back what was there before. */
function dress(id: string): void {
  const stamp = hud?.selected();
  const all = stamp && stamp.id === viewingId ? dressesFor(stamp) : null;
  if (!all || !stamp) return;
  const { placed, palettes } = all;
  const now = { swaps: ownSwaps.get(stamp.id) ?? {}, textures: ownTextures.get(stamp.id) ?? {}, floors: ownFloors.get(stamp.id) ?? [] };
  const on = palettes.find((palette) => wears(now.swaps, palette, placed));
  const next = palettes.find((palette) => palette.id === id && palette !== on);
  const mine = new Set(placed.map((source) => source.id));
  const others = <T>(choice: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(choice).filter(([from]) => !mine.has(from)));
  if (next) {
    if (!on) all.before = now;
    ownSwaps.set(stamp.id, { ...others(now.swaps), ...next.swaps });
    ownTextures.set(stamp.id, others(now.textures));
    ownFloors.set(stamp.id, withoutEmpty(now.floors.map((floor) => ({ ...floor, swaps: others(floor.swaps), textures: others(floor.textures) }))));
  } else {
    const { swaps: was, textures: mixed, floors } = all.before ?? { swaps: others(now.swaps), textures: others(now.textures), floors: now.floors };
    ownSwaps.set(stamp.id, was);
    ownTextures.set(stamp.id, mixed);
    ownFloors.set(stamp.id, floors);
    all.before = null;
  }
  void applySwaps();
}

/** What the lists are about: the whole build, or the one floor looked at. */
function listedOf(stamp: Stamp, original: SchematicVolume) {
  const floor = floorScope();
  const edits = ownFloors.get(stamp.id) ?? [];
  // The latest textures, which may be newer than what is drawn: the panel goes on from them.
  const latest = ownTextures.get(stamp.id) ?? {};
  const here = floor ? choicesOn(swaps, latest, edits.find(({ key }) => key === floor.key)) : { swaps, textures: latest };
  const listed = floor ? sourcesOn(original, sources, floor.cells) : sources;
  /** Floors with their own of this block, when it is about the whole house. */
  const apart = (id: string) => (floor ? [] : edits.filter((edit) => id in edit.swaps || id in edit.textures));
  return { floor, here, listed, apart };
}

/** Tell the right panel what the open stamp is made of now. */
function showLists(stamp: Stamp): void {
  if (!loaded) return;
  const { volume, original } = loaded;
  const main = mainSolid(sources);
  const about = listedOf(stamp, original);
  const { floor, here, listed, apart } = about;
  if (!stamp.steps) hud?.setExtras(stamp.id, [...((bare && furnishing?.items(houseKey(stamp), bare)) ?? [])].map(([id, count]) => ({ id, name: titleCaseId(id), count })), true);
  hud?.setFloorList(floor && listView === "shopping" ? floorList(floor, volume) : null);
  hud?.setSwaps(
    stamp.id,
    {
      stampId: stamp.id,
      sources: listed.map((source) => {
        const { id, cells, held, twoCells } = source;
        const block = swapBlocks.blocks.get(id);
        const swap = here.swaps[id] ?? { to: id };
        const name = block?.name ?? titleCaseId(id);
        return {
          id,
          name,
          count: cells.length + held.length,
          family: block?.family ?? id,
          solid: block?.solid === true,
          shown: { id: swap.to, name: swapBlocks.blocks.get(swap.to)?.name ?? name },
          held: held.length,
          heldToo: swap.held === true,
          alsoShown: apart(id).flatMap((edit) => edit.swaps[id]?.to ?? []),
          twoCells,
          warnings: swapWarnings(original, source, swap, swapBlocks),
          carries: id === main && takesPreference(stamp) && preference.block === swap.to,
        };
      }),
      blocks: [...swapBlocks.blocks.values()],
      recent: preference.recent,
      complete: swapBlocks.complete,
    },
    finishedSwaps(stamp),
  );
  showDesign(stamp, about);
  hud?.setSettings(stamp.id, settingsSummary(volume.blocks, volume.palette, itemName, volume.contents, itemIdFromState), blockRows(volume.blocks, volume.palette, emptyStates()));
}

/** Whether the Design tab is the one showing. */
const designShows = () => (hud?.listView() ?? listView) === "design";

/**
 * Tell the Design tab what the open stamp is made of. Palettes for the whole build take a while to work out for a
 * large house, so that waits until the tab is looked at.
 */
function showDesign(stamp: Stamp, about?: ReturnType<typeof listedOf>): void {
  if (!loaded) return;
  const { original } = loaded;
  const { here, listed, apart } = about ?? listedOf(stamp, original);
  const dresses = designShows() ? dressesFor(stamp) : null;
  hud?.setDesign({
    stampId: stamp.id,
    whole: dresses?.palettes.length ? { palettes: dresses.palettes, on: dresses.palettes.find((palette) => wears(swaps, palette, dresses.placed))?.id ?? null } : null,
    blockName: (id) => swapBlocks.blocks.get(id)?.name ?? titleCaseId(id),
    mixable: (id) => mixable(swapBlocks, id),
    otherShapes: (id) => otherShapes(swapBlocks, id),
    palettes: (id, saved) => palettesFor(swapBlocks, id, saved),
    items: listed.flatMap((source) => {
      const { id, cells, held } = source;
      const swap = here.swaps[id] ?? { to: id };
      if (!cells.length) return [];
      const texture = here.textures[id] ?? null;
      return {
        id,
        shown: { id: swap.to, name: swapBlocks.blocks.get(swap.to)?.name ?? titleCaseId(id) },
        count: cells.length + (swap.held ? held.length : 0),
        held: swap.held ? 0 : held.length,
        flat: isFlat(cells, original.width, original.length),
        texture,
        floors: apart(id).map(({ name }) => name),
        warnings: [...new Set(texture?.mix.flatMap((other) => swapWarnings(original, source, { to: other.id }, swapBlocks).map((text) => text.replace(/^This (block )?/, `${swapBlocks.blocks.get(other.id)?.name}: this $1`))) ?? [])],
      };
    }),
  });
}

/** Draw the open stamp again after its swaps changed. */
async function applySwaps(): Promise<void> {
  const stamp = hud?.selected();
  const target = loaded;
  if (!target || !stamp || stamp.id !== viewingId || !assetsReady) return;
  keepEdits(stamp);
  const run = ++swapRun;
  const next = await withSwaps(stamp, target.original, assetsReady.assets);
  if (run !== swapRun || loaded !== target) return;
  ({ sources, swaps, textures, parts, built, bare } = next);
  target.volume = next.volume;
  if (planned) {
    readRooms(planned.bare);
    // Only the blocks changed: nothing comes off or lands.
    inside.still();
  }
  showLists(stamp);
  showSettingsOutline();
  onBlocksChanged();
}

/** Whether a step shows, not the finished build. */
function stepShows(): boolean {
  return building !== null && building.at !== null;
}

function clearSteps(): void {
  building = null;
  hud?.stepsPager.open(null);
  for (const outline of Object.values(stepOutlines)) outline.set([], null, null, null);
}

/** Read the open stamp's steps, if it is built in any, and offer them in Block setup. */
async function openSteps(stamp: Stamp, gen: number): Promise<void> {
  if (!stamp.steps) return;
  await loadMaterials(stamp);
  const steps = stamp.stepList ?? [];
  if (!steps.length) return;
  const volumes = await Promise.all(steps.map((step) => loadVolume(stamp.schem.replace(/schematic\.schem$/, step.schem))));
  if (gen !== loadGen || !loaded) return;
  if (!volumes.every((volume) => sameSize(volume, volumes[0]))) throw new Error(`The steps of ${stamp.name} are not all the same size`);
  building = { steps, volumes, at: null, framed: false };
  const extras = stepExtras(steps, volumes, emptyStates());
  hud?.setExtras(stamp.id, extras);
  hud?.stepsPager.open(steps, extras);
}

function readSteps(stamp: Stamp, gen: number): void {
  void openSteps(stamp, gen).catch((error) => {
    console.error(error);
    if (gen === loadGen) setStatus("This build's steps could not be read, so only the finished build shows.");
  });
}

/** Move the camera back, the first time a step is opened, when parts used on the way stand outside the finished build. */
function frameSteps(): void {
  const box = building && !building.framed ? occupiedBox(building.volumes, emptyStates()) : null;
  if (!building || !box || !loaded) return;
  building.framed = true;
  const extent = Math.hypot(...box.max.map((v, i) => v - box.min[i]));
  const { center, min } = loaded.mesh;
  if (extent <= loaded.mesh.extent + 0.01) return;
  const middle = box.max.map((v, i) => (v + box.min[i]) / 2);
  const around = new THREE.Vector3(middle[0] - center[0], middle[1] - min[1], middle[2] - center[2]);
  sizeStage(ctx, around, extent);
  camera.setFit(around, extent);
}

/** Draw the build as it stands after a step, with what changed outlined; null shows it finished. */
async function showStep(at: number | null): Promise<void> {
  const open = building;
  if (!open || !loaded || !assetsReady || (at !== null && !open.steps[at])) return;
  if (edit) endEdit(false);
  letGo();
  if (at !== null) frameSteps();
  open.at = at;
  loaded.original = open.volumes[at ?? open.volumes.length - 1];
  for (const outline of Object.values(stepOutlines)) outline.set([], null, null, null);
  if (at === null) hud?.stepsPager.show(null);
  else {
    const before = at ? open.volumes[at - 1] : null;
    const after = open.volumes[at];
    const { placed, removed, set } = stepChanges(before, after, emptyStates());
    const stands = standChanges(before, after);
    const changed = stands.set.map(({ to }) => to);
    hud?.stepsPager.show(at, stepWork(before, after, emptyStates()), stepSettings(before, after, itemName));
    // Everything is new in the first step, so nothing needs pointing out.
    if (before) {
      const { assets } = assetsReady;
      const { mesh } = loaded;
      if (open.steps[at].auto) stepOutlines.auto.set([...placed, ...set], after, assets, mesh, [...stands.placed, ...changed]);
      else {
        stepOutlines.placed.set(placed, after, assets, mesh, stands.placed);
        stepOutlines.removed.set(removed, before, assets, mesh, stands.removed);
        stepOutlines.set.set(set, after, assets, mesh, changed);
      }
    }
  }
  await applySwaps();
}

/** The step after or before the one showing; the finished build is both the start and the end, and going in from there opens the steps. */
function moveStep(by: 1 | -1): void {
  if (!building) return;
  const { at, steps } = building;
  if (at === null) hud?.openListView("settings");
  if (at === null) void showStep(by === 1 ? 0 : steps.length - 1);
  else if (at + by >= 0) void showStep(at + by < steps.length ? at + by : null);
}

/** Try the selected block, or every one like it, set another way. */
function pickSetting(prop: string, value: string): void {
  if (!edit) return;
  const { [prop]: _, ...others } = edit.set;
  edit.set = { ...others, [prop]: value };
  void applySwaps();
}

/** Stop editing, keeping what was picked or going back to how it was. */
function endEdit(keep: boolean): void {
  if (!edit) return;
  const changed = editChanges();
  if (changed && keep) ownSettings.set(viewingId, draftSettings(viewingId));
  edit = null;
  if (changed) void applySwaps();
  clearHover();
}

/** Change what one floor of the open stamp has of its own. */
function changeFloor(id: string, floor: NonNullable<typeof floorHere>, change: (edit: FloorEdit) => FloorEdit): void {
  const edits = ownFloors.get(id) ?? [];
  const edit = edits.find(({ key }) => key === floor.key) ?? { ...floor, swaps: {}, textures: {} };
  ownFloors.set(id, withoutEmpty([...edits.filter((other) => other !== edit), change({ ...edit, name: floor.name })]));
}

/** Show one of the open stamp's blocks as another. A solid one in place of the main solid block becomes the preferred block. */
function pickSwap(from: string, to: string): void {
  const stamp = hud?.selected();
  if (!loaded || !stamp || stamp.id !== viewingId) return;
  const floor = floorScope();
  if (floor) {
    const held = sourcesOn(loaded.original, sources, floor.cells).some((source) => source.id === from && !source.cells.length);
    changeFloor(stamp.id, floor, (edit) => swapOn(edit, swaps, from, to, edit.swaps[from]?.held ?? held));
    if (to !== from) preference = withRecent(preference, to);
    writePreference(preference);
    return void applySwaps();
  }
  ownFloors.set(stamp.id, followHouse(ownFloors.get(stamp.id) ?? [], from, "swaps"));
  const own = { ...ownSwaps.get(stamp.id) };
  // When every copy touches a piston there is nothing else to swap, so the pick takes them.
  const held = own[from]?.held ?? sources.some((source) => source.id === from && !source.cells.length);
  delete own[from];
  const solid = swapBlocks.blocks.get(to)?.solid === true;
  const carries = from === mainSolid(sources) && takesPreference(stamp) && solid && !swapWarning(loaded.original, to);
  if (carries) preference = { ...preference, block: to === from ? null : to };
  if (to !== from) {
    if (!carries || held) own[from] = { to, held };
    preference = withRecent(preference, to);
  }
  ownSwaps.set(stamp.id, own);
  writePreference(preference);
  void applySwaps();
}

/** Swap a block's copies that touch a piston too, or leave those as built. */
function holdSwap(from: string, held: boolean): void {
  const floor = floorScope();
  if (loaded && floor && hud?.selected()?.id === viewingId) {
    changeFloor(viewingId, floor, (edit) => swapOn(edit, swaps, from, (edit.swaps[from] ?? swaps[from])?.to ?? from, held));
    return void applySwaps();
  }
  if (!loaded || !swaps[from] || hud?.selected()?.id !== viewingId) return;
  ownSwaps.set(viewingId, { ...ownSwaps.get(viewingId), [from]: { to: swaps[from].to, held } });
  void applySwaps();
}

/** Mix other blocks into one of the open stamp's own, or stop. Drawn once a frame, so sliders stay quick. */
function setTexture(from: string, texture: Texture | null): void {
  const stamp = hud?.selected();
  if (!stamp || stamp.id !== viewingId) return;
  const floor = floorScope();
  if (floor) changeFloor(stamp.id, floor, (edit) => textureOn(edit, ownTextures.get(stamp.id) ?? {}, from, texture));
  else {
    const { [from]: _, ...rest } = ownTextures.get(stamp.id) ?? {};
    ownTextures.set(stamp.id, texture ? { ...rest, [from]: texture } : rest);
    ownFloors.set(stamp.id, followHouse(ownFloors.get(stamp.id) ?? [], from, "textures"));
  }
  textureRaf ||= requestAnimationFrame(() => {
    textureRaf = 0;
    void applySwaps();
  });
}

/** Show the open stamp as built, and stop putting the preferred block in others. */
function resetSwaps(): void {
  const stamp = hud?.selected();
  if (!stamp) return;
  forgetEdits(stamp.id);
  furnishing?.clear(houseKey(stamp));
  edit = null;
  clearHover();
  if (takesPreference(stamp)) {
    preference = { ...preference, block: null };
    writePreference(preference);
  }
  void applySwaps();
}

function castShadows(from: NonNullable<typeof loaded>): void {
  const names = from.volume.palette.map(baseName);
  view.castFrom(from.display, { water: names.includes("minecraft:water"), plants: names.some((name) => finishOf(name).sways) });
}

function refreshRedstoneLabels(): void {
  redstoneLabels.set(loaded?.volume ?? null, loaded?.mesh ?? null, hiddenVoxel);
}

/** Draw the build again without what is hidden. */
function drawBlocks(target: LoadedSchematic, assets: McAssets): void {
  if (inside.active() || lookedIn) inside.draw(target, assets, hiddenByChoice, () => {
    castShadows(target);
    refreshRedstoneLabels();
    syncVisibility();
  });
  else applySliceMask(target, assets, hiddenByChoice);
  lookedIn = inside.active();
}
/** The blocks were last drawn looking inside, so the roof still has to come back. */
let lookedIn = false;

/** A house in other blocks is the same house: it has the same rooms, and the same furniture in them. */
const houseKey = (stamp: Stamp) => stamp.shape ?? stamp.id;

/** Offer to look into a build that has floors. */
function openHouse(stamp: Stamp, volume: SchematicVolume): void {
  const key = houseKey(stamp);
  const same = house?.key === key;
  spreadOn = null;
  paperMoves = null;
  dragMoves(false);
  // Another palette of the house shows the same floor, without lifting the roof again.
  if (same) inside.still();
  if (stamp.category === "redstone" || stamp.steps) house = null;
  else house = { reader: readHouse(volume), key };
  floorPicker.open(house && { key, found: house.reader.floors(), height: volume.height, side: houseSide(volume, (state) => !PASSABLE.test(baseName(state))) }, same);
  if (floorPicker.at() !== null) return;
  readRooms(null);
  enterFloor(null, "whole");
}

/** Plain blocks to build with, which say nothing about what a room is for. */
const isPlainBlock = (state: string) => /^(solid|concrete_powder|glass|leaves)$/.test(shapeOf(swapBlocks.familyOf.get(baseName(state))));

/** Measure the rooms of the plan looked at, again when its blocks changed. */
function readRooms(empty: FloorPlan | null): void {
  if (!empty || !loaded || !house) planned = null;
  else {
    const key = `${house.key}|${empty.base}`;
    const put = furnishing?.known(house.key) ?? [];
    const { volume } = loaded;
    const plan = furnishedPlan(empty, put, volume.width);
    planned = { bare: empty, plan, key, rooms: measureRooms(plan, volume, isPlainBlock, empty.level), selected: planned?.key === key ? planned.selected : 0 };
    inside.refit(plan, new Set(put.flatMap(({ at, piece }) => piece.blocks.map(({ x, y, z }) => idxXyz(at.x + x, at.y + y, at.z + z, volume.width, volume.length)))));
  }
  showRooms();
  housePlans.paint();
  furnishing?.refresh();
}

/** The Rooms tab, and while it is open the rooms on the plan. */
function showRooms(): void {
  if (!planned || !loaded || !house) {
    hud?.setRooms(null);
    return inside.showRooms(null, 0);
  }
  const { plan, key, rooms, selected } = planned;
  const { width, palette } = loaded.volume;
  const names = roomNames(rooms, givenNames[house.key] ?? [], plan.base, width);
  hud?.setRooms({
    key,
    selected,
    rooms: rooms.map((room, i) => {
      const { wide, long, square, cells, open, headroom, lowest, ways, windows } = room;
      const items = new Map<string, number>();
      for (const [kind, count] of room.holds) items.set(itemIdFromState(palette[kind]), (items.get(itemIdFromState(palette[kind])) ?? 0) + count);
      const blocks = (n: number) => `${n} ${n === 1 ? "block" : "blocks"}`;
      return {
        name: names[i],
        named: names[i] !== `Room ${i + 1}`,
        color: `#${SPACE_COLORS[i % SPACE_COLORS.length].toString(16).padStart(6, "0")}`,
        size: `${wide} × ${long}`,
        facts: [
          ["Size", square ? `${wide} × ${long}` : `${blocks(cells.length)}, within ${wide} × ${long}`],
          ["Open floor", open === cells.length ? "all of it" : `${open} of ${blocks(cells.length)}`],
          ["Headroom", headroom ? `${blocks(headroom)}${lowest < headroom ? `, ${lowest} at the lowest` : ""}` : "none"],
          ["Doors and ways in", String(ways)],
          ["Windows", String(windows)],
        ],
        holds: [...items].map(([id, count]) => ({ id, name: itemName(id), count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
      };
    }),
  });
  inside.showRooms(listView === "rooms" || listView === "furnish" ? rooms.map(({ cells }, i) => ({ cells, name: names[i] })) : null, selected);
}

function pickRoom(room: number): void {
  if (!planned?.rooms[room]) return;
  planned.selected = room;
  showRooms();
  furnishing?.refresh();
}

function giveRoomName(room: number, name: string): void {
  if (!planned?.rooms[room] || !house || !loaded) return;
  keepRoomNames(house.key, nameRoom(givenNames[house.key] ?? [], planned.rooms[room], name, planned.plan.base, loaded.volume.width));
  showRooms();
}

function keepRoomNames(key: string, names: RoomName[]): void {
  if (names.length) givenNames[key] = names;
  else delete givenNames[key];
  writeRoomNames(givenNames);
}

/** On a plan one chooses rooms, not blocks, unless no room was found on it. */
const choosesRooms = () => inside.active() && planned !== null && planned.rooms.length > 0;

/** A room clicked on the plan: its tab shows what it is like, every other makes way for what fits in it. */
function clickRoom(room: number | null): void {
  if (room === null) return;
  if (room !== planned?.selected) pickRoom(room);
  if (listView !== "rooms" && listView !== "furnish") hud?.openListView(furnishing?.hasAny ? "furnish" : "rooms");
}

/** The room under the pointer on a plan, or null. */
function roomUnder(): number | null {
  if (!planned || !loaded) return null;
  const place = inside.placeAt(raycaster);
  const room = place === null ? -1 : roomOwners(planned.rooms, planned.plan.room.length)[place];
  return room < 0 ? null : room;
}

/** The right panel follows what is looked at: a floor, or the whole build. */
function enterFloor(floor: typeof floorHere, mode: ViewMode): void {
  const changed = floor !== floorHere;
  floorHere = floor;
  hud?.setMode(mode, floor?.name);
  listView = hud?.listView() ?? listView;
  const stamp = hud?.selected();
  if (changed && stamp && stamp.id === viewingId) showLists(stamp);
}

/** The floor worked on while all lie side by side, and how many there are. */
let spreadOn: { at: number; base: number; count: number } | null = null;
/** How far what is seen lies from where it did, once it is drawn again. */
let paperMoves: THREE.Vector3 | null = null;

/** The part of the view between the panels, in px, and how far its middle is to the right of that of the whole view. */
function freeView(): { wide: number; high: number; aside: number } {
  const { left, right, width, height } = world.getBoundingClientRect();
  // On a phone the panels are pages of their own.
  if ("phone" in document.documentElement.dataset) return { wide: width, high: height, aside: 0 };
  const side = (selector: string) => hudRoot.querySelector(`${selector}:not(.collapsed)`)?.getBoundingClientRect();
  const [from, to] = [Math.max(left, side(".hud-library")?.right ?? left), Math.min(right, side("#hud-materials")?.left ?? right)];
  return { wide: Math.max(200, to - from), high: height, aside: (from + to - left - right) / 2 };
}

/** Show all floors laid out side by side, for the way the plan is turned now. */
function showPaper(): void {
  if (!loaded || !spreadOn) return;
  const { center, min } = loaded.mesh;
  const free = freeView();
  const { x, z, across, down, right } = inside.layOut(loaded, free.wide / free.high);
  const high = viewFor(across, down, free.wide / free.high);
  const aside = (free.aside * high) / free.high;
  widenStage(ctx, high);
  camera.visitPaper(new THREE.Vector3(x - center[0] - aside * right[0], spreadOn.base - min[1], z - center[2] - aside * right[1]), high);
}

function lookInside(floors: Floor[], at: number | null, flat: boolean, spread: boolean): void {
  if (!loaded || !house) return;
  const plan = at === null ? null : house.reader.plan(floors, at);
  letGo();
  if (flat) holdBlock(null);
  const { reader } = house;
  const above = at === null || flat ? [] : floors.slice(at + 1).map(({ name }, i) => ({ plan: reader.plan(floors, at + 1 + i), name, at: at + 1 + i }));
  inside.set(plan, flat, above);
  inside.spread(spread ? floors.map(({ name }, i) => ({ plan: i === at ? plan! : reader.plan(floors, i), name, at: i })) : null, at ?? 0);
  const before = spreadOn;
  spreadOn = spread && plan ? { at: at!, base: plan.base, count: floors.length } : null;
  const { width } = loaded.volume;
  const { center, min } = loaded.mesh;
  rulers.set({ ...loaded.volume, center, min, ...(plan && { floor: plan.base, height: plan.top - plan.base }) });
  enterFloor(plan && { key: `${plan.base}-${plan.top}`, name: floorTitle(floors[at!].name), cells: floorCells(plan, loaded.volume.height) }, !plan ? "whole" : flat ? "plan" : "inside");
  readRooms(flat ? plan : null);
  if (spreadOn && before?.count === floors.length) {
    // The floor worked on is always drawn in the same place, so the others move round it; the view goes along.
    const way = inside.between(spreadOn.at, before.at);
    paperMoves = (paperMoves ?? new THREE.Vector3()).add(new THREE.Vector3(way.x, 0, way.z));
    inside.still();
  } else if (spreadOn) showPaper();
  else if (plan) {
    const xs: number[] = [];
    const zs: number[] = [];
    // A floor moved by hand may have no room on it: then the whole layer is what there is to see.
    plan.room.forEach((room, cell) => (room || !plan.rooms.length) && (xs.push(cell % width), zs.push(Math.floor(cell / width))));
    let [x0, x1, z0, z1] = [Math.min(...xs) - 1, Math.max(...xs) + 2, Math.min(...zs) - 1, Math.max(...zs) + 2];
    if (flat) {
      // The key moves to the near side as the plan turns, so it needs room on each.
      const key = inside.keyEnds(loaded);
      [x0, x1, z0, z1] = [Math.min(x0, key.x0), Math.max(x1, key.x1), Math.min(z0, key.z0), Math.max(z1, key.z1)];
    }
    camera.visit(new THREE.Vector3((x0 + x1) / 2 - center[0], plan.base - min[1], (z0 + z1) / 2 - center[2]), Math.hypot(x1 - x0, z1 - z0) * (flat ? 0.7 : 1), flat ? 0 : LOOK_DOWN, flat);
  } else {
    const focus = schematicFocus(loaded.mesh);
    const stamp = hud?.selected();
    camera.visit(focus.center, focus.extent, pictureLook(stamp?.front, stamp?.size).phi, false);
  }
  dragMoves(flat);
  scheduleSliceRebuild();
}

/** On a plan, dragging moves the paper instead of turning the house. */
function dragMoves(flat: boolean): void {
  ctx.controls.enableRotate = !flat;
  ctx.controls.mouseButtons.LEFT = flat ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE;
  ctx.controls.touches.ONE = flat ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE;
}

function scheduleSliceRebuild(): void {
  if (sliceRaf) return;
  sliceRaf = requestAnimationFrame(() => {
    sliceRaf = 0;
    const state = slices?.state();
    if (!loaded || !assetsReady || !state) return;
    if (paperMoves) camera.shift(paperMoves);
    paperMoves = null;
    drawBlocks(loaded, assetsReady.assets);
    castShadows(loaded);
    sliceRebuilds++;
    if (pointedLayer) showPointedLayer();
    refreshRedstoneLabels();
    clearHover();
    showSettingsOutline();
    syncVisibility();
    renderLoop.requestRender();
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
 * What the Block panel says about these blocks of one kind: where it is, its settings (made by hand first, each with how),
 * what it holds and any notes. Several, from a row of the list, share one description and no position.
 */
function blockInfoHtml(cells: number[]): string {
  if (!loaded) return "";
  const { width, length, palette, blocks, contents } = loaded.volume;
  const [cell] = cells;
  const one = cells.length === 1;
  const [x, y, z] = cellXyz(cell, width, length);
  const state = palette[blocks[cell]];
  const itemId = itemIdFromState(state);
  const details = sharedDetails([...new Set(cells.map((at) => blocks[at]))].map((index) => palette[index]), itemName);
  const held = contentsLines(contents?.get(cell), itemName).map((line) => line.replace(/^Holds /, ""));
  const notes = one ? (hud?.selected()?.blockNotes ?? []).filter((n) => n.x === x && n.y === y && n.z === z).map((n) => n.note) : [];
  // Only a block on offer can be placed again when saving. Its settings are told until the selected block is edited.
  const choices = one && !isPutIn({ x, y, z }) && !stepShows() && swapBlocks.complete && swapBlocks.familyOf.has(baseName(state)) ? changeable(state) : [];
  const { props } = parseState(state);
  const controls = heldBlock && edit ? choices : [];
  const changed = controls.length > 0 && editChanges();
  const before = { ...(built && parseState(built.palette[built.blocks[cell]]).props), ...keptSettings(viewingId).get(cell) };
  const others = controls.length ? countBlocks(loaded.original, alike(loaded.original, cell)) : 1;
  const pick = (kind: string, items: { value: string; text: string }[], chosen: string, label: string) =>
    items.length > 5
      ? `<select data-${kind} data-key="pick:${escHtml(label)}" aria-label="${escHtml(label)}">${items.map(({ value, text }) => `<option value="${value}"${value === chosen ? " selected" : ""}>${text}</option>`).join("")}</select>`
      : `<span class="info-choice" data-key="pick:${escHtml(label)}" role="group" aria-label="${escHtml(label)}">${items.map(({ value, text }) => `<button type="button" data-${kind}="${value}" data-key="${escHtml(label)}:${value}" aria-pressed="${value === chosen}">${escHtml(text)}</button>`).join("")}</span>`;
  const control = ({ prop, label, options }: (typeof choices)[number]) => {
    const was = before[prop] === props[prop] ? "" : options.find(({ value }) => value === before[prop])?.text;
    return `<div class="set" data-prop="${prop}" data-key="row:${prop}"><dt>${escHtml(label)}</dt><dd>${was ? `<small data-key="was:${prop}">was ${escHtml(was)}</small>` : ""}${pick("set", options, props[prop], label)}</dd></div>`;
  };
  const row = (key: string, label: string, value: string, kind = "", how = "") => `<div class="${kind}" data-key="row:${escHtml(key)}"><dt>${escHtml(label)}</dt><dd data-key="value:${escHtml(key)}">${escHtml(value)}${how ? `<small>${escHtml(how)}</small>` : ""}</dd></div>`;
  const where = one
    ? `at <span>X <b>${x}</b></span> <span>Y <b>${y}</b></span> <span>Z <b>${z}</b></span>`
    : `<b>${cells.length}</b> set like this`;
  const action = (act: string, image: IconName, name: string, title: string, more = "") =>
    `<button type="button" data-act="${act}" data-key="act:${act}" aria-label="${name}" title="${name}: ${title}"${more}>${icon(image)}<span>${name}</span></button>`;
  const actions = controls.length
    ? action("discard", "close", "Discard", "leave everything as it was (Esc)") +
      action("keep", "check", "Keep", "hold on to these changes in this build. Save as, above, then makes a stamp of them.", ` class="primary"${changed ? "" : " disabled"}`)
    : `<span class="info-held" data-key="act:held" title="Right-click, or click empty space, to let go">Selected</span>${choices.length ? action("edit", "pencil", "Edit", "change how this block is set") : ""}`;
  // The short settings pair up; one left over takes the whole line.
  const told = details.filter(({ prop }) => !controls.some((choice) => choice.prop === prop));
  const short = told.filter(({ how }) => how === undefined);
  const place = (i: number) => (i % 2 ? "right" : i === short.length - 1 ? "alone" : "left");
  return (
    (one && heldBlock ? `<div class="info-actions" data-motion="actions">${actions}</div>` : "") +
    `<div class="info-block"><canvas class="item-icon" data-item-icon="${escHtml(itemId)}" data-block-state="${escHtml(state)}" width="${ITEM_ICON_DISPLAY}" height="${ITEM_ICON_DISPLAY}"></canvas><div><b class="info-name" title="${escHtml(state.replace(/^minecraft:/, ""))}">${escHtml(itemName(itemId))}</b><div class="info-pos">${where}</div></div></div>` +
    `<dl class="info-rows" data-motion="rows">${[
      others > 1 ? `<div class="set" data-key="row:scope"><dt>Change</dt><dd>${pick("scope", [{ value: "one", text: "This one" }, { value: "all", text: `All ${others} like it` }], edit?.all ? "all" : "one", "What to change")}</dd></div>` : "",
      ...controls.map(control),
      ...told.map((detail) => row(detail.prop, detail.label, detail.value, detail.how === undefined ? place(short.indexOf(detail)) : "by-hand", detail.how)),
      ...held.map((line, i) => row(`holds${i}`, "Holds", line, "wide by-hand")),
      ...notes.map((note, i) => row(`note${i}`, "Note", note, "wide")),
    ].join("")}</dl>` +
    (choices.length && !heldBlock ? `<p class="meta">Click this block to edit how it is set.</p>` : "")
  );
}

function showInfo(cells: number[]): void {
  if (!loaded) return;
  const { palette, blocks } = loaded.volume;
  const name = itemName(itemIdFromState(palette[blocks[cells[0]]]));
  hud?.showBlockInfo(blockInfoHtml(cells), name, heldBlock !== null, `${viewingId}:${cells.join()}`);
  paintBlockPicture();
}

/** Draw the block described as the 3D view draws it, while its panel shows; without a model for it, the game's icon stays. */
function paintBlockPicture(): void {
  const canvas = listView === "settings" ? document.querySelector<HTMLCanvasElement>("#hud-info-body [data-block-state]") : null;
  if (!canvas) return;
  const pixels = Math.round(BLOCK_PICTURE * Math.min(2, window.devicePixelRatio || 1));
  if (blockPictures.paint(canvas, canvas.dataset.blockState!, pixels)) {
    // The lists paint every icon again when they change.
    canvas.removeAttribute("data-item-icon");
    canvas.classList.add("block-picture");
    canvas.style.width = canvas.style.height = `${BLOCK_PICTURE}px`;
  }
}

/** Blocks a hovered list row stands for: every block of that item, or every block with that setting. */
function rowCells(row: ListRowHover): number[] {
  if (!loaded) return [];
  if (row.kind === "setting") return hud?.selected()?.settings?.find((s) => s.label === row.label)?.cells ?? [];
  const { palette, blocks } = loaded.volume;
  const matches = palette.map((state) => itemIdFromState(state) === row.itemId);
  const cells: number[] = [];
  const floor = floorScope()?.cells;
  blocks.forEach((index, cell) => {
    if (matches[index] && (!floor || floor[cell])) cells.push(cell);
  });
  return cells;
}

/** Outline the shown blocks that Block setup lists, but in a step only what changes in it; one on a hidden layer would leave its outline hanging in the air. */
function showSettingsOutline(): void {
  const rows = listView === "settings" && loaded && !stepShows() ? hud?.selected()?.settings ?? [] : [];
  const wet = (loaded?.volume.palette ?? []).map((state) => parseState(state).props.waterlogged === "true");
  const cells = new Set(loaded ? shownCells(rows.flatMap((row) => row.cells), loaded.volume, hiddenVoxel) : []);
  const water = [...cells].filter((cell) => wet[loaded!.volume.blocks[cell]]);
  for (const cell of water) cells.delete(cell);
  const mark = (outline: typeof settingsOutline, marked: number[]) => outline.set(marked, loaded?.volume ?? null, assetsReady?.assets ?? null, loaded?.mesh ?? null);
  outlinedCells = cells.size + water.length;
  mark(settingsOutline, [...cells]);
  mark(waterOutline, water);
}

/** Swaps, textures and the List are for the floor looked at, or for the whole house. */
function setFloorOnly(on: boolean): void {
  floorOnly = on;
  const stamp = hud?.selected();
  if (stamp && stamp.id === viewingId) showLists(stamp);
}

function onListView(view: ListView): void {
  if (view !== "settings") endEdit(false);
  const other = view !== listView;
  listView = view;
  const stamp = hud?.selected();
  if (other && floorHere && stamp && stamp.id === viewingId) showLists(stamp);
  else if (other && view === "design" && stamp && stamp.id === viewingId) showDesign(stamp);
  if (other && planned) showRooms();
  if (other) furnishing?.open(view === "furnish");
  showSettingsOutline();
  paintBlockPicture();
}

function onRowHover(row: ListRowHover | null): void {
  const cells = row ? rowCells(row) : [];
  // Kinds hidden by name are still outlined: that shows where they would be.
  markOutline.set(loaded ? shownCells(cells, loaded.volume, hiddenLayer) : [], loaded?.volume ?? null, assetsReady?.assets ?? null, loaded?.mesh ?? null);
  if (!cells.length || !loaded || heldBlock) return;
  showInfo(cells);
}

/** Select a block, or none. Its layers are marked, and zooming in brings it to the middle. */
function holdBlock(block: { x: number; y: number; z: number } | null): void {
  if (block?.x !== heldBlock?.x || block?.y !== heldBlock?.y || block?.z !== heldBlock?.z) endEdit(false);
  if (heldBlock && !block) hud?.showBlockInfo("");
  heldBlock = block;
  slices?.mark(block, true);
  if (!block || !loaded) return camera.setFocus(null);
  const [x, y, z] = voxelWorldOrigin(block.x, block.y, block.z, loaded.mesh);
  camera.setFocus(new THREE.Vector3(x + 0.5, y + 0.5, z + 0.5));
}

/** Drop what the pointer was over; a selected block stays. */
function clearHover(): void {
  if (heldBlock && loaded) {
    const { x, y, z } = heldBlock;
    const { width, length, palette, blocks } = loaded.volume;
    const state = palette[blocks[idxXyz(x, y, z, width, length)]];
    if (!hiddenVoxel(x, y, z)) return showBlock({ x, y, z, state });
    holdBlock(null);
  }
  hud?.highlightMaterial(null);
  slices?.mark(null, false);
  hoverOutline.set(null, null, null);
}

/** Outline a block, mark its rows in the lists and describe it. */
function showBlock(hit: VoxelHit): void {
  if (!loaded || !hud) return;
  const held = loaded.volume.contents?.get(idxXyz(hit.x, hit.y, hit.z, loaded.volume.width, loaded.volume.length));
  hud.highlightMaterial(itemIdFromState(hit.state), blockSettingLabels(hit.state, held, itemName));
  hoverOutline.set(hit, assetsReady?.assets ?? null, loaded.mesh, heldBlock !== null);
  slices?.mark(hit, heldBlock !== null);
  showInfo([idxXyz(hit.x, hit.y, hit.z, loaded.volume.width, loaded.volume.length)]);
}

/** The block under the pointer, or null. */
/** Point the ray at what is under the pointer. */
function aim(event: PointerEvent): void {
  const rect = ctx.renderer.domElement.getBoundingClientRect();
  ndc.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
  raycaster.setFromCamera(ndc, ctx.camera);
}

function blockAt(event: PointerEvent): VoxelHit | null {
  if (!loaded) return null;
  aim(event);
  const empty = new Set(assetsReady?.assets.empty ?? ["minecraft:air"]);
  const ox = raycaster.ray.origin.x + loaded.mesh.center[0];
  const oy = raycaster.ray.origin.y + loaded.mesh.min[1];
  const oz = raycaster.ray.origin.z + loaded.mesh.center[2];
  return pickVoxel(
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
}

/** The name of an upper floor under the pointer. */
function floorUnder(event: PointerEvent): number | null {
  if (!inside.active()) return null;
  aim(event);
  // What is in hand goes into the floor worked on.
  if (spreadOn && furnishing?.inHand()) return null;
  return inside.floorAt(raycaster);
}

function onPointerMove(event: PointerEvent): void {
  const floor = floorUnder(event);
  inside.point(floor);
  const onPiece = furnishing?.isOpen() && furnishing.point(inside.placeAt(raycaster));
  inside.measure(inside.active() && !onPiece ? raycaster : null);
  if (onPiece) {
    inside.pointRoom(null);
    ctx.renderer.domElement.style.cursor = furnishing!.inHand() ? "grabbing" : "grab";
    return clearHover();
  }
  const room = inside.active() ? roomUnder() : null;
  inside.pointRoom(room);
  ctx.renderer.domElement.style.cursor = floor === null ? "" : "pointer";
  if (choosesRooms()) {
    ctx.renderer.domElement.style.cursor = room === null && floor === null ? "" : "pointer";
    return clearHover();
  }
  if (heldBlock) return;
  const hit = blockAt(event);
  if (hit) showBlock(hit);
  else clearHover();
}

/** A click holds the block under it, or lets go over empty space; a right-click always lets go. */
function onViewClick(event: PointerEvent, button: "main" | "second"): void {
  const floor = button === "main" ? floorUnder(event) : null;
  if (floor !== null) return floorPicker.goTo(floor);
  if (furnishing?.isOpen()) {
    const place = inside.placeAt(raycaster);
    if (furnishing.inHand()) {
      if (button === "second") furnishing.escape();
      else {
        furnishing.point(place);
        furnishing.drop();
      }
      return;
    }
    if (button === "main" && furnishing.choose(place)) return clickRoom(roomUnder());
  }
  if (choosesRooms()) return button === "main" ? clickRoom(roomUnder()) : undefined;
  const hit = blockAt(event);
  // Furniture put in is moved in the Furnish tab, not block by block.
  const put = hit !== null && isPutIn(hit);
  const next = button === "main" ? hit : null;
  if (!next && !heldBlock) return;
  if (editChanges()) return askToFinish();
  // Editing goes on with the next block that has something to set.
  const editing = edit !== null && !stepShows() && !put && next && hit && changeable(hit.state).length > 0;
  holdBlock(next);
  if (editing) edit ??= { set: {}, all: false };
  if (hit) showBlock(hit);
  else clearHover();
  if (next && !put && listView === "design" && loaded) {
    const { original } = loaded;
    hud?.designBlock(itemIdFromState(original.palette[original.blocks[idxXyz(next.x, next.y, next.z, original.width, original.length)]]));
  }
}

/** Whether a block is of furniture put in. */
function isPutIn({ x, y, z }: { x: number; y: number; z: number }): boolean {
  if (!loaded || !bare || bare === loaded.volume) return false;
  const cell = idxXyz(x, y, z, bare.width, bare.length);
  return bare.palette[bare.blocks[cell]] !== loaded.volume.palette[loaded.volume.blocks[cell]];
}

/** Drag furniture: off its tile onto the plan, or from one place on it to another. */
function mountDragging(put: Furnishing): (id: string) => void {
  const canvas = ctx.renderer.domElement;
  let press: { x: number; y: number; place: number } | null = null;
  let dragging = false;
  const release = () => {
    press = null;
    ctx.controls.enabled = true;
  };
  // Before the camera's own controls hear of it.
  window.addEventListener("pointerdown", (event) => {
    if (event.target !== canvas || event.button !== 0 || !event.isPrimary || !put.isOpen() || put.inHand()) return;
    aim(event);
    const place = inside.placeAt(raycaster);
    if (place === null || !put.isPieceAt(place)) return;
    press = { x: event.clientX, y: event.clientY, place };
    ctx.controls.enabled = false;
  }, true);
  window.addEventListener("pointermove", (event) => {
    if (!press || Math.hypot(event.clientX - press.x, event.clientY - press.y) < 6) return;
    dragging = true;
    void put.lift(press.place);
    press = null;
  }, true);
  window.addEventListener("pointerup", (event) => {
    release();
    if (!dragging) return;
    dragging = false;
    if (event.target === canvas) {
      aim(event);
      put.point(inside.placeAt(raycaster));
    }
    if (event.target !== canvas || !put.drop()) put.escape();
  });
  window.addEventListener("pointercancel", () => {
    release();
    if (dragging) put.escape();
    dragging = false;
  });
  return (id) => {
    dragging = true;
    void put.take(id);
  };
}

/** Another block was clicked with changes neither kept nor discarded: point at the two buttons instead of losing them. */
function askToFinish(): void {
  if (document.querySelector(".hud-info.collapsed")) foldPanel(".hud-info");
  document.querySelector(".info-actions")?.animate([{ scale: 1 }, { scale: 1.12 }, { scale: 1 }], { duration: 250, iterations: 2 });
}

function letGo(): void {
  if (edit) return endEdit(false);
  if (!heldBlock) return;
  holdBlock(null);
  clearHover();
}

/** Once the frame asked for is on screen; in a tab that is not looked at no frame comes, so it does not wait for long. */
function frameDrawn(): Promise<void> {
  return new Promise((done) => {
    const late = window.setTimeout(done, 100);
    requestAnimationFrame(() => {
      window.clearTimeout(late);
      window.setTimeout(done, 0);
    });
  });
}

async function viewStamp(stamp: Stamp): Promise<void> {
  if (viewingId === stamp.id && loaded) {
    land(stamp.id);
    if (!loadingId) return;
    // Back on the one still in the view: whatever was on its way must not take its place.
    loadingId = "";
    const back = ++loadGen;
    setStatus("");
    if (!building) readSteps(stamp, back);
    return;
  }
  const gen = ++loadGen;
  loadingId = stamp.id;
  const started = performance.now();
  setStatus(`Loading ${stamp.name}…`, SLOW_LOAD_MS);
  try {
    const initial = assetsReady ?? await blockAssets;
    if (gen !== loadGen) return;
    // The current build and its layers stay up while the next one loads, then swap in one frame.
    if (!swapBlocks.blocks.size) swapBlocks = swapCatalog(initial.assets);
    recallEdits(stamp);
    let drawn: Awaited<ReturnType<typeof withSwaps>>;
    const next = await loadSchematicMesh(stamp.schem, initial.assets, initial.texture, async (original) => (drawn = await withSwaps(stamp, original, initial.assets)).volume);
    if (gen !== loadGen) {
      disposeSchematic(ctx.scene, next);
      return;
    }
    disposeSchematic(ctx.scene, loaded);
    inside.clear();
    lookedIn = false;
    holdBlock(null);
    clearHover();
    loaded = next;
    clearSteps();
    ({ sources, swaps, textures, parts, built, bare } = drawn!);
    floorHere = null;
    planned = null;
    hiddenPalette = hiddenStates(next.volume.palette, blockFilter);
    if (initial !== assetsReady) void refreshAppearance().catch(console.warn);
    viewingId = stamp.id;
    loadingId = "";
    markOutline.set([], null, null, null);
    settingsOutline.set([], null, null, null);
    waterOutline.set([], null, null, null);
    hud?.showBlockInfo("");
    const empty = new Set(initial.assets.empty ?? ["minecraft:air"]);
    slices?.setVolume(next.volume, (state) => empty.has(state));
    // What was hidden for the last stamp stays hidden, from this one's first frame.
    const layers = slices?.state();
    if ((layers && hiddenSlices(layers).length) || hiddenPalette.includes(true)) applySliceMask(next, initial.assets, hiddenByChoice);
    syncVisibility();
    ctx.scene.add(next.group);
    renderLoop.requestRender();
    lightGround(next);
    castShadows(next);
    refreshRedstoneLabels();
    rulers.set({ ...next.volume, center: next.mesh.center, min: next.mesh.min });
    if (pointedLayer) showPointedLayer();
    const focus = schematicFocus(next.mesh);
    sizeStage(ctx, focus.center, focus.extent);
    camera.setHome(pictureLook(stamp.front, stamp.size));
    // Opened from its picture, the build stands as the picture shows it.
    const picture = arriving(stamp.id);
    if (picture !== null) camera.setFit(focus.center, focus.extent, pictureLook(stamp.front, stamp.size, picture));
    else if (framed) camera.setSubject(focus.center, focus.extent);
    else camera.setFit(focus.center, focus.extent);
    framed = true;
    land(stamp.id);
    const shownMs = Math.round(performance.now() - started);
    // Another palette of the house open stays on its floor, so that is found before anything is drawn. Any other build
    // is drawn first, and what the panels say of it follows a frame later: reading a large house takes a while.
    const sameHouse = house?.key === houseKey(stamp);
    if (!sameHouse) {
      await frameDrawn();
      if (loaded !== next) return;
    }
    showLists(stamp);
    showSettingsOutline();
    if (!sameHouse) {
      // The lists and the floors each take a while for a large house: the page gets a turn in between.
      await new Promise((turn) => window.setTimeout(turn, 0));
      if (loaded !== next) return;
    }
    openHouse(stamp, next.original);
    if (gen !== loadGen) return;
    setStatus("");
    readSteps(stamp, gen);
    if (import.meta.env.DEV) {
      loadTimings.push({ id: stamp.id, ms: Math.round(performance.now() - started), shownMs, ...lastLoadPhases });
      if (loadTimings.length > 2000) loadTimings.shift();
    }
  } catch (error) {
    if (gen !== loadGen) return;
    abort();
    console.error(error);
    setStatus(error instanceof Error ? error.message : "Failed to load schematic");
  }
}

/** Click a panel's fold button, by panel selector. */
function foldPanel(selector: string): void {
  document.querySelector<HTMLButtonElement>(`${selector}:not([hidden]) .panel-fold`)?.click();
}

/** Theme, hotkey help and credits buttons in the bottom left corner, and every keyboard shortcut. */
function mountShortcutsAndExtras(): void {
  const bindings: Hotkey[] = [
    { group: "Camera", keys: ["A"], match: ["a"], label: "Rotate left 45°", run: () => camera.act("left") },
    { group: "Camera", keys: ["D"], match: ["d"], label: "Rotate right 45°", run: () => camera.act("right") },
    { group: "Camera", keys: ["W"], match: ["w"], label: "Look from higher", run: () => camera.act("up") },
    { group: "Camera", keys: ["S"], match: ["s"], label: "Look from lower", run: () => camera.act("down") },
    { group: "Camera", keys: ["E", "+"], match: ["e", "+", "="], label: "Move closer", run: () => camera.act("in") },
    { group: "Camera", keys: ["Q", "−"], match: ["q", "-", "_"], label: "Move farther", run: () => camera.act("out") },
    { group: "Camera", keys: ["R", "Home"], match: ["Home"], label: "Reset the view", run: () => camera.act("recenter") },
    { group: "Camera", keys: ["G"], match: ["g"], label: "Rulers around the build", run: () => camera.toggleRulers() },
    { group: "Camera", keys: ["N"], match: ["n"], label: "Redstone numbers (dust power, repeater delay)", run: () => camera.toggleNumbers() },
    { group: "Inside", keys: ["U"], match: ["u"], label: "Look inside a house, or see it whole again", run: () => floorPicker.toggle() },
    { group: "Inside", keys: ["Page Up", "Page Down"], match: ["PageUp"], label: "The floor above, or below", run: () => floorPicker.step(1) },
    { group: "Inside", keys: [], match: ["PageDown"], label: "", run: () => floorPicker.step(-1) },
    { group: "Inside", keys: ["Y"], match: ["y"], label: "Floor plan, seen from straight above", run: () => floorPicker.togglePlan() },
    { group: "Stamps", keys: ["← → ↑ ↓"], match: [], label: "Move through the stamps shown", run: () => {} },
    { group: "Stamps", keys: ["/"], match: ["/"], label: "Search; tag: finds a tag, has: a block", run: () => hud?.focusSearch() },
    { group: "Stamps", keys: ["[", "Alt ←"], match: ["["], label: "Back to the stamp you had open before", run: () => hud?.step(-1) },
    { group: "Stamps", keys: ["]", "Alt →"], match: ["]"], label: "Forward again", run: () => hud?.step(1) },
    { group: "Stamps", keys: ["H"], match: ["h"], label: "Start page: what you had open, favorites, and something new", run: () => hud?.start() },
    { group: "Stamps", keys: ["Backspace"], match: ["Backspace"], label: "Back to all stamps", run: () => furnishing?.remove() || hud?.back() },
    { group: "Stamps", keys: ["B"], match: ["b"], label: "Show stamps as pictures or a list", run: () => hud?.toggleLayout() },
    { group: "Stamps", keys: ["F"], match: ["f"], label: "Put the open stamp in Favorites, or take it out", run: () => hud?.toggleStar() },
    { group: "Stamps", keys: ["C"], match: ["c"], label: "Choose what the open stamp is in: Favorites and your collections", run: () => hud?.toggleCollections() },
    { group: "Stamps", keys: ["F2"], match: ["F2"], label: "Rename the open stamp, or click its name", run: () => hud?.renameOpen() },
    { group: "Stamps", keys: ["O"], match: ["o"], label: "The gallery: all stamps, large", run: () => hud?.openBook() },
    { group: "Furnish", keys: ["R"], match: ["r"], label: "Turn the piece of furniture in hand, or the one chosen", run: () => furnishing?.turn() || camera.act("recenter") },
    { group: "Furnish", keys: ["Delete"], match: ["Delete"], label: "Take the chosen piece out", run: () => furnishing?.remove() },
    { group: "Blocks", keys: ["Click"], match: [], label: "Select a block in the view, so pointing at others changes nothing; zooming in centers it", run: () => {} },
    { group: "Blocks", keys: ["Right-click"], match: [], label: "Let go of it (or click empty space)", run: () => {} },
    { group: "Steps", keys: [","], match: [","], label: "Step before, in a build made in steps", run: () => moveStep(-1) },
    { group: "Steps", keys: ["."], match: ["."], label: "Next step", run: () => moveStep(1) },
    { group: "Visibility", keys: ["V"], match: ["v"], label: "Switch layers between X, Y and Z", run: () => slices?.toggleAxis() },
    { group: "Visibility", keys: ["0"], match: ["0"], label: "Show every layer and block again", run: showEverything },
    { group: "Visibility", keys: ["X"], match: ["x"], label: "Swap mode: click a block in the lists to show another in its place; in Design, swap the chosen block", run: () => hud?.toggleSwapMode() },
    { group: "Panels", keys: ["1"], match: ["1"], label: "Fold or open stamps", run: () => foldPanel(".hud-library") },
    { group: "Panels", keys: ["2"], match: ["2"], label: "Open the Visibility tab: layers and blocks", run: () => hud?.openListView("visibility") },
    { group: "Panels", keys: ["3"], match: ["3"], label: "Fold or open the lists", run: () => foldPanel(".hud-materials") },
    { group: "Panels", keys: ["4"], match: ["4"], label: "Fold or open the block panel, in Block setup", run: () => foldPanel(".hud-info") },
    { group: "Panels", keys: ["5"], match: ["5"], label: "Open the Design tab: mix blocks in a pattern", run: () => hud?.openListView("design") },
    { group: "Panels", keys: ["L"], match: ["l"], label: "Next tab of the right panel", run: () => hud?.toggleListView() },
    { group: "Look", keys: ["P"], match: ["p"], label: "Pretty: sun shadows, glowing lamps, shiny water and glass", run: () => camera.togglePretty() },
    { group: "Look", keys: ["M"], match: ["m"], label: "Names on the buttons, or just icons", run: () => showNames(!namesShown()) },
    { group: "Look", keys: ["T"], match: ["t"], label: "Switch light / dark mode", run: toggleTheme },
    { group: "Look", keys: ["?"], match: ["?"], label: "Show these shortcuts", run: () => help.toggle() },
    { group: "Look", keys: ["I"], match: ["i"], label: "About & credits", run: () => about.toggle() },
    { group: "Look", keys: ["Esc"], match: ["Escape"], label: "Close this panel, leave the search box, discard an edit, or let go of the selected block", run: () => closeOpenDialog() || furnishing?.escape() || letGo() },
  ];
  const help = mountHotkeyHelp(bindings);
  const about = mountAbout();
  void blockAssets.then((ready) => about.setTextures(ready.assets.packName)).catch(() => {});

  const corner = hudRoot.querySelector<HTMLElement>(".hud-corner")!;
  corner.innerHTML = `
    <button type="button" data-extra="theme"></button>
    <button type="button" data-extra="help" title="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts (?)">${icon("keyboard")}</button>
    <button type="button" data-extra="about" title="About & credits (I)" aria-label="About and credits (I)">${icon("info")}</button>`;
  const themeBtn = corner.querySelector<HTMLButtonElement>('[data-extra="theme"]')!;
  const syncThemeButton = () => {
    const bright = getTheme() === "bright";
    themeBtn.innerHTML = icon(bright ? "moon" : "sun");
    themeBtn.title = `Switch to ${bright ? "dark" : "light"} mode (T)`;
    themeBtn.setAttribute("aria-label", themeBtn.title);
  };
  syncThemeButton();
  onThemeChange(syncThemeButton);
  themeBtn.addEventListener("click", toggleTheme);
  corner.querySelector('[data-extra="help"]')!.addEventListener("click", () => help.toggle());
  corner.querySelector('[data-extra="about"]')!.addEventListener("click", () => about.toggle());

  installHotkeys(bindings);
  document.addEventListener("keydown", (event) => {
    const target = event.target as HTMLElement | null;
    if (event.key === "Escape" && target?.id === "hud-search") target.blur();
  });
}

/** Everything is in its place, or there is a message to read: the opening view of index.html makes way. */
function doneOpening(): void {
  document.documentElement.removeAttribute("data-opening");
  const opening = document.getElementById("opening");
  if (opening) fadePage(opening, false, () => opening.remove());
}

async function main(): Promise<void> {
  const catalogRes = await fetch("/catalog.json");
  if (!catalogRes.ok) {
    doneOpening();
    setStatus("Missing catalog.json — run npm run generate-guides");
    return;
  }
  const catalog = hydrateCatalog(await catalogRes.json());
  const tip = document.createElement("div");
  tip.id = "furnish-tip";
  tip.innerHTML = `<span role="status"></span><button type="button" data-do="turn" title="Turn it (R)">Turn</button><button type="button" data-do="move" title="Take it in hand, or drag it on the plan">Move</button><button type="button" data-do="remove" title="Take it out (Delete)">Remove</button>`;
  tip.hidden = true;
  world.after(tip);
  furnishing = createFurnishing({
    stamps: catalog.stamps,
    scene: () => (planned && bare && house && loaded ? { key: house.key, plan: planned.bare, bare, rooms: planned.rooms, selected: planned.selected, names: roomNames(planned.rooms, givenNames[house.key] ?? [], planned.bare.base, loaded.volume.width) } : null),
    assets: () => assetsReady?.assets ?? null,
    isPlain: isPlainBlock,
    show: (marks, ghost) => inside.showPieces(marks, ghost),
    panel: (info) => hud?.setFurnish(info),
    tip: (text, chosen) => {
      tip.querySelector("span")!.textContent = text;
      tip.hidden = !text;
      tip.querySelectorAll("button").forEach((button) => (button.hidden = !chosen));
    },
    pickRoom,
    redraw: applySwaps,
  });
  const put = furnishing;
  tip.addEventListener("click", (event) => {
    const what = (event.target as HTMLElement).dataset.do;
    if (what === "turn") put.turn();
    else if (what === "remove") put.remove();
    else if (what === "move") void put.liftChosen();
  });
  const dragTile = mountDragging(put);
  hud = mountStampHud(
    hudRoot,
    catalog,
    (stamp) => {
      void viewStamp(stamp);
    },
    onRowHover,
    onListView,
    { filter: blockFilter, onChange: onBlocksChanged },
    { pick: pickSwap, held: holdSwap, texture: setTexture, dress, cells: savedCells, furniture: () => (house ? put.toSave(house.key) : []), scope: setFloorOnly },
    { onSave: saveShown, onUndo: undoChanges },
    listPictures.html,
    { pick: pickRoom, point: (room) => inside.pointRoom(room), name: giveRoomName, furnish: put.hasAny ? () => hud?.openListView("furnish") : null },
    { room: pickRoom, kind: put.ask, take: (id) => void put.take(id), drag: dragTile, choose: put.chooseNumber, putBack: put.putBack, furnishAs: put.furnishAs, shuffle: put.shuffle, earlier: put.earlier },
    housePlans.actions,
    (at) => void showStep(at),
  );
  floorPicker.mountPanel(hudRoot.querySelector<HTMLElement>("#hud-floors")!);
  hud.mountBackForward(cameraRoot);
  const startButton = document.createElement("button");
  startButton.type = "button";
  startButton.title = "Start page: what you had open, favorites, and something new (H)";
  startButton.setAttribute("aria-label", startButton.title);
  startButton.innerHTML = `${icon("house")}<span>Start</span>`;
  startButton.addEventListener("click", () => hud?.start());
  cameraRoot.querySelector(".stamp-nav")!.prepend(startButton);
  mountPhoneLayout(hudRoot, hud.gallery);
  const infoBody = hudRoot.querySelector<HTMLElement>("#hud-info-body")!;
  infoBody.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button");
    const prop = button?.closest<HTMLElement>("[data-prop]")?.dataset.prop;
    const act = button?.dataset.act;
    if (act) {
      if (act === "edit") edit = { set: {}, all: false };
      else endEdit(act === "keep");
      clearHover();
      infoBody.querySelector<HTMLElement>(act === "edit" ? '[data-prop] [aria-pressed="true"], [data-prop] select' : '[data-act="edit"]')?.focus({ preventScroll: true });
    } else if (button?.dataset.scope && edit) {
      edit.all = button.dataset.scope === "all";
      if (Object.keys(edit.set).length) void applySwaps();
      else clearHover();
    } else if (prop && button?.dataset.set) pickSetting(prop, button.dataset.set);
  });
  infoBody.addEventListener("change", (event) => {
    const box = event.target as HTMLSelectElement;
    pickSetting(box.closest<HTMLElement>("[data-prop]")!.dataset.prop!, box.value);
  });
  const visibilityTab = hudRoot.querySelector<HTMLElement>("#hud-visibility")!;
  slices = mountSlicesPanel(visibilityTab, scheduleSliceRebuild, pointLayer);
  const right = new THREE.Vector3();
  const followView = () => {
    right.set(1, 0, 0).applyQuaternion(ctx.camera.quaternion);
    slices?.look(right.x, right.z);
  };
  ctx.controls.addEventListener("change", followView);
  followView();
  mountShortcutsAndExtras();
  doneOpening();
  ctx.renderer.domElement.addEventListener("pointermove", onPointerMove);
  onStillClick(ctx.renderer.domElement, onViewClick);
  document.addEventListener("pointermove", (event) => {
    if (event.target !== ctx.renderer.domElement) {
      inside.measure(null);
      if (!(event.target as HTMLElement).closest?.("#hud-rooms")) inside.pointRoom(null);
      if (furnishing?.isOpen()) furnishing.point(null);
      clearHover();
    }
  });

  void blockAssets.then((ready) => {
    assetsReady = ready;
  }).catch(console.warn);
}

/** Draw the open build with the newest block models. */
async function refreshAppearance(): Promise<void> {
  const target = loaded;
  const ready = assetsReady;
  if (!target || !ready) return;
  await loadModels(ready.assets, drawnStates(target.volume));
  if (loaded !== target || assetsReady !== ready) return;
  clearHover();
  for (const material of target.display.material as THREE.MeshBasicMaterial[]) {
    material.map = ready.texture;
  }
  drawBlocks(target, ready.assets);
  castShadows(target);
  renderLoop.requestRender();
}

/** Draw with block models exported since the page opened; the ones already loaded stay if the new ones can't be read. */
async function reloadBlockModels(): Promise<void> {
  const before = assetsReady ?? (await blockAssets);
  const next = await loadMcAssets();
  forgetModels();
  if (loaded) await loadModels(next.assets, drawnStates(loaded.volume));
  assetsReady = next;
  blockPictures.forget();
  listPictures.forget();
  swapBlocks = swapCatalog(next.assets);
  await refreshAppearance();
  before.texture.dispose();
}
import.meta.hot?.on("stamp:block-models", () => void reloadBlockModels().catch(console.warn));

main().catch((error) => {
  console.error(error);
  doneOpening();
  setStatus("The Stamp Book could not open. Reload the page to try again.");
});
