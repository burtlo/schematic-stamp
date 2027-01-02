import { picturesOf, type PhotoInfo } from "./photos";
import { mountGameMenu } from "./gameMenu";
import { mountPhotoButton, type PhotoButton } from "./photos";
import { mountKeepIn, paintKeepButton, type KeepIn } from "./keepIn";
import { mountRenameTitle } from "./renameTitle";
import { createStampHistory, mountBackForward } from "./stampHistory";
import { mountDescription, mountSetupSteps, stepsHtml } from "./stampNotes";
import { changeTags, describeStamp, hasGame, mountImport, putInGame, renameStamp, reopenAt, saveSwapped, type KeptLayers } from "./importStamps";
import { ITEM_ICON_DISPLAY, itemSpriteHtml, loadItemAtlas, loadItemSheet, paintItemIcon, reloadItems, type ItemAtlas } from "./itemIcons";
import { createThumbLoader } from "./thumbLoader";
import { swapTile } from "./pictureFade";
import { mountFurnishPanel, type FurnishActions, type FurnishInfo } from "./furnishPanel";
import type { PutPiece } from "../furnishing";
import { mountRoomsPanel, type RoomActions, type RoomsInfo } from "./roomsPanel";
import { loadRecipes, rawResources, type Recipes } from "./rawResources";
import { makeCollapsible } from "../viewer/collapsible";
import { fadeIn, redraw } from "../viewer/contentMotion";
import { animateResize, EASE, hidePanel, reducedMotion, showPanel } from "../viewer/panelMotion";
import { icon } from "../icons/icons";
import { LONGEST_NAME } from "../viewer/floorPlans";
import { mountPlansBar, type PlanActions, type PlansInfo } from "./plansBar";
import { titleCaseId, type SettingsRow, type StampBlockNote } from "../schem/blockSettings";
import { createBlockFilter, type BlockFilter, type BlockRow } from "../viewer/visibility";
import { createVirtualGrid, type VirtualGrid } from "./virtualGrid";
import { setupDragToToggle } from "../viewer/dragToToggle";
import { buildPack, download, licenceMix, licenceOf, type SourceInfo } from "./sharePack";
import {
  addCollection,
  checkCollectionName,
  collectionIdOf,
  collectionTab,
  collectionsHolding,
  readCollections,
  removeCollection,
  renameCollection,
  setMember,
  COLLECTIONS_KEY,
  writeCollections,
  type Collection,
} from "./collections";
import { syncKept, type Kept, type KeptSync } from "./kept";
import { loadBlockIndex, stampsUsingAll, suggestBlocks, type BlockIndex, type BlockSuggestion } from "./blockSearch";
import { mountBookView, type BookView } from "./bookView";
import { keepSaved, mountSaveAs, type SaveAsOptions } from "./saveAs";
import type { StampChanges } from "./saveOffer";
import { mountSwapPicker, rowSources, type SwapInfo } from "./swapPicker";
import { blockToolsHtml, mountBlockFilter } from "./blockTools";
import { mountDesignPanel, type DesignInfo } from "./designPanel";
import { mountBuildPalettes } from "./buildPalettes";
import { arriving, takeOff, pointOut } from "../viewer/flight";
import { SHOW_VIEW, type Gallery } from "../viewer/phoneLayout";
import { shadeEdges } from "../viewer/edgeShade";
import { mountPictureOutlines, outlineOf } from "./pictureOutline";
import { mountDrawnOutlines } from "./drawnOutline";
import { addRecent, readRecent, writeRecent } from "./recent";
import { mountStartPage } from "./startPage";
import { mountBackdropPicker, type BackdropPicker } from "./backdropPicker";
import { bindPull } from "../viewer/drawerMotion";
import { nameRank, readSearch, writeSearch, type Known, type Term, type TypedSearch } from "./searchTerms";
import { mountAboutTags } from "./aboutTags";
import { mountTagEditor, type TagEditor } from "./tagEditor";
import { mountLibraryFile, type LibraryFile } from "./libraryFile";
import { mountPlaceMenu, placeNameHtml, type MenuTag } from "./placeMenu";
import { commonTags, searchText, type TagCount } from "./tags";
import { backdropAttrs, EVERYWHERE, mountBackdrops, placeBackdrop, placeBackdropAttrs, readBackdrops, repaintBackdrops, setBackdrop, stampBackdrop, tagPlace, writeBackdrops, type Backdrops } from "./backdrops";
import { rowTagsHtml } from "./rowTags";
import { cardName, cardTile, countHtml, indexShapes, onePerShape, shapeIndex } from "./shapes";
import { isDialogOpen } from "../viewer/overlays";
import type { Texture } from "../viewer/texture";
import { readSteps, type BuildStep, type StepItem } from "../viewer/buildSteps";
import { mountStepsPager, type StepsPager } from "../viewer/stepsPager";
import { swapMaterials, type SwappedCells, type SwappedRow } from "../viewer/blockSwap";

/** How strictly a block must match: absent means exactly this block. */
export type MaterialRole = "power" | "any";

export type MaterialRow = { id: string; name: string; count: number; role?: MaterialRole };

/** A finger points at nothing: it taps. */
const TOUCH = typeof matchMedia === "function" && matchMedia("(hover: none) and (pointer: coarse)").matches;
const PLAN_INFO_HINT = `<p class="meta">A click on the plan chooses a room. ${TOUCH ? "Tap a row above" : "Point at a row above"} to see its block here, or leave the plan to pick one in the house.</p>`;
const BLOCK_INFO_HINT = `<p class="meta">${TOUCH ? "Tap a block in the view, or a row above, to see it here and edit how it is set." : "Point at a block in the view, or at a row above. Click a block to keep it here and edit how it is set."}</p>`;

/** At the top of each list of blocks. */
/** Rows and pictures whose block the foot of the panel names. */
const NAMED_ROWS = "#hud-visible-list > li, #hud-design-blocks > li, #hud-materials-list > li";
const swapButton = `<button type="button" class="swap-mode" data-swap-mode aria-pressed="false" title="Swap blocks for others (X)">${icon("swap", 15)}<span>Swap</span></button>`;
const swapHint = `<p class="meta swap-hint">Click ${icon("swap", 14)} on a block to show another in its place.</p>`;

/** What a row says when any solid block can stand in for it, as in redstone stamps. */
const ROLE_HINTS: Record<MaterialRole, string> = {
  power: "Use any full, solid block. Not glass, slabs, stairs or leaves: redstone runs through these.",
  any: "Use any full block you like; these only give the build its shape.",
};

/** One row of the List: `free` of the blocks can be any solid block, as strictly as `role` says; `noItem` ones, like water, come in no stacks. */
export type ListRow = { id: string; name: string; count: number; free: number; role?: MaterialRole; noItem?: true };

/** A raw resource as listed. Of the blocks it goes into, only the first few are named. */
type ListedRaw = { id: string; name: string; count: number; into: string[] };
const INTO_SHOWN = 3;

/** Most used first; the same count goes by name. */
const byCount = (a: { count: number; name: string }, b: { count: number; name: string }) => b.count - a.count || a.name.localeCompare(b.name);

/**
 * Every block of a build, once each, from the most used to the least. `kinds` are the blocks counted in the
 * schematic: they add the ones that are no item to gather, like water.
 */
export function blockList(materials: MaterialRow[], kinds: BlockRow[] = []): ListRow[] {
  const rows = new Map<string, ListRow>();
  for (const { id, name, count, role } of materials) {
    const row = rows.get(id) ?? { id, name, count: 0, free: 0 };
    row.count += count;
    if (role) {
      row.free += count;
      row.role = row.role === "power" ? "power" : role;
    }
    rows.set(id, row);
  }
  for (const { id, count } of kinds) if (!rows.has(id)) rows.set(id, { id, name: titleCaseId(id), count, free: 0, noItem: true });
  return [...rows.values()].sort(byCount);
}

export type Stamp = {
  id: string;
  category: string;
  name: string;
  /** What the name is made of, for builds named by their shape: the build, its palette, and its version (Furnished, Empty or Mirrored). */
  build?: string;
  palette?: string;
  version?: string;
  /** The blocks the palette is named for. */
  paletteBlocks?: string;
  tags?: string[];
  /** More words to find it by, such as "couch" for a sofa, and where Furnish may use it. Not shown. */
  words?: string[];
  size?: string;
  previews: string[];
  /** The side that is the front, in quarter turns from the south, for stamps with a cover. */
  front?: number;
  /** A larger picture cut close around the build (cover_<front>.webp, 384px), or its first photo. */
  cover?: string;
  /** Small grid thumbnail (thumb.webp, 128px). */
  thumb?: string;
  schem: string;
  materials: MaterialRow[];
  /** What it is and does, from stamp.json. */
  description?: string;
  /** Steps before the build works (load, prime, tune), from stamp.json. */
  setup?: string[];
  /** Notes on single blocks: stamp.json blockNotes plus circuit port descriptions. */
  blockNotes?: StampBlockNote[];
  /** Non-default block settings counted from the loaded schematic. */
  settings?: SettingsRow[];
  /** Every kind of block in the loaded schematic, for the Visibility list. */
  blockKinds?: BlockRow[];
  /** Who made the build and where it came from, from stamp.json. */
  author?: string;
  source?: string;
  /** List view details from catalog.json: total blocks, the three most used, a one-line summary. */
  blocks?: number;
  main?: string[];
  summary?: string;
  /** Key into Catalog.sources: where the stamp came from (Share mode only shows it). */
  src?: string;
  /** How many different blocks it takes, from catalog.json. */
  kinds?: number;
  /** Width, height and length of the blocks actually placed (the capture box can be much larger). */
  fit?: [number, number, number];
  /** When the stamp joined the library, in seconds since 1970. */
  added?: number;
  /** Short [label, text] rows from stamp.json, like a clock's speed, lag and noise. */
  facts?: [string, string][];
  /** The stamp this was saved from, with other solid blocks or only some of its layers. */
  madeFrom?: string;
  /** How many steps it is built in, from catalog.json, and what they are once stamp.json has arrived. */
  steps?: number;
  stepList?: BuildStep[];
  /** Blocks used on the way that are not in the finished build. */
  extras?: StepItem[];
  /** The first stamp with this build: stamps that share it are the same build in other blocks. */
  shape?: string;
  /** Photos from the real game, shown in place of the drawn pictures. */
  photos?: PhotoInfo;
  /** Solid blocks shown as another block right now. */
  swapped?: SwappedRow[];
};

/** The List's rows for what is shown. */
function listRows(stamp: Stamp): ListRow[] {
  return blockList(shownMaterials(stamp), stamp.blockKinds);
}

/** The List's rows to gather: a piston's head comes out of the piston, so there is none to find. */
function gatherRows(stamp: Stamp): ListRow[] {
  return listRows(stamp).filter((row) => row.id !== "minecraft:piston_head");
}

/** What to gather for what is shown: the stamp's own with swapped blocks in place, and any blocks only used on the way.
 * An extra below 0 is what is no longer needed. */
export function shownMaterials(stamp: Stamp): MaterialRow[] {
  const rows: MaterialRow[] = swapMaterials(stamp.materials ?? [], stamp.swapped ?? []);
  const extras = stamp.extras ?? [];
  const less = new Map(extras.filter(({ count }) => count < 0).map(({ id, count }) => [id, count]));
  const left = less.size ? rows.map((row) => ({ ...row, count: row.count + (less.get(row.id) ?? 0) })).filter(({ count }) => count > 0) : rows;
  return [...left, ...extras.filter(({ count }) => count > 0)];
}

type StampJson = {
  description?: unknown;
  author?: unknown;
  source?: unknown;
  setup?: unknown;
  steps?: unknown;
  blockNotes?: { x: number; y: number; z: number; note: string }[];
  circuit?: { ports?: { name: string; x: number; y: number; z: number; description?: string }[] };
};

/** Description, setup lines and per-block notes from a stamp's stamp.json. */
export function stampInfo(data: StampJson): Pick<Stamp, "description" | "setup" | "blockNotes" | "author" | "source" | "stepList"> {
  const setup = Array.isArray(data.setup) ? data.setup.filter((line): line is string => typeof line === "string") : [];
  const notes: StampBlockNote[] = (data.blockNotes ?? []).filter((n) => typeof n.note === "string");
  for (const port of data.circuit?.ports ?? []) {
    if (port.description) notes.push({ x: port.x, y: port.y, z: port.z, note: `Port ${port.name}: ${port.description}` });
  }
  const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : undefined);
  return { description: typeof data.description === "string" ? data.description : "", setup, blockNotes: notes, author: text(data.author), source: text(data.source), stepList: readSteps(data.steps) };
}

export type Catalog = {
  categories: string[];
  stamps: Stamp[];
  sources?: Record<string, SourceInfo>;
};

/** Slim index entry as written to catalog.json. */
export type CatalogEntry = Pick<
  Stamp,
  "id" | "category" | "name" | "tags" | "words" | "size" | "blocks" | "main" | "summary" | "src" | "kinds" | "fit" | "added" | "facts" | "madeFrom" | "steps" | "shape" | "photos" | "front"
>;

export const PREVIEW_COUNT = 4;

/** Rebuild library URLs from category + id; materials are fetched on select. */
export function hydrateCatalog(raw: { categories: string[]; stamps: CatalogEntry[]; sources?: Record<string, SourceInfo> }): Catalog {
  return {
    categories: raw.categories,
    sources: raw.sources,
    stamps: raw.stamps.map((entry) => {
      const base = `/library/${encodeURIComponent(entry.category)}/${encodeURIComponent(entry.id)}`;
      return {
        ...entry,
        tags: entry.tags ?? [],
        ...picturesOf(base, PREVIEW_COUNT, entry.photos, entry.front),
        schem: `${base}/schematic.schem`,
        materials: [],
      };
    }),
  };
}

/** Take over photos made since the page loaded; true when there were any. */
export function takeNewPhotos(stamps: Stamp[], entries: CatalogEntry[]): boolean {
  const photos = new Map(entries.map((entry) => [entry.id, entry.photos]));
  let changed = false;
  for (const stamp of stamps) {
    const now = photos.get(stamp.id);
    if (!now || now[1] === stamp.photos?.[1]) continue;
    const base = stamp.schem.slice(0, stamp.schem.lastIndexOf("/"));
    Object.assign(stamp, { photos: now, ...picturesOf(base, PREVIEW_COUNT, now) });
    changed = true;
  }
  return changed;
}

const materialRequests = new Map<string, Promise<void>>();
/** Stamps whose materials.json and stamp.json have arrived. */
const materialsLoaded = new Set<string>();

/** Fetch a stamp's materials.json once and fill stamp.materials in place. */
export function loadMaterials(stamp: Stamp): Promise<void> {
  let pending = materialRequests.get(stamp.id);
  if (!pending) {
    const url = stamp.schem.replace(/schematic\.schem$/, "materials.json");
    pending = fetch(url, { priority: "high" } as RequestInit)
      .then((res) => (res.ok ? res.json() : { items: [] }))
      .then((data: { items?: MaterialRow[] } | MaterialRow[]) => {
        // Older stamps store a bare list; newer ones wrap it in { items }.
        stamp.materials = Array.isArray(data) ? data : data.items ?? [];
      })
      .then(() => fetch(stamp.schem.replace(/schematic\.schem$/, "stamp.json")))
      .then((res) => (res.ok ? res.json() : {}))
      .then(async (data: StampJson) => {
        const circuit = await fetch(stamp.schem.replace(/\.schem$/, ".circuit.json")).then((res) => (res.ok ? res.json() : null)).catch(() => null);
        if (circuit?.ports) data = { ...data, circuit };
        Object.assign(stamp, stampInfo(data));
        materialsLoaded.add(stamp.id);
      })
      .catch(() => {
        materialRequests.delete(stamp.id);
      });
    materialRequests.set(stamp.id, pending);
  }
  return pending;
}

/** How many of an item fit in one inventory slot, by item id; most items stack to 64. */
export function stackSize(itemId: string): number {
  const id = itemId.replace(/^minecraft:/, "");
  if (/(_sword|_pickaxe|_axe|_shovel|_hoe|_helmet|_chestplate|_leggings|_boots|_bed|_boat|_raft|minecart|potion|_bucket|_horse_armor)$/.test(id)) return 1;
  if (/^(bow|crossbow|trident|shield|elytra|saddle|cake|totem_of_undying|flint_and_steel|shears|fishing_rod|writable_book|written_book|enchanted_book|music_disc_.*)$/.test(id)) return 1;
  if (/(_sign|_hanging_sign|_banner)$/.test(id)) return 16;
  if (/^(bucket|ender_pearl|snowball|egg|honey_bottle|armor_stand)$/.test(id)) return 16;
  return 64;
}

/** What a build takes to carry: each kind of block fills its own slots, and 27 of them fill a shulker box. */
export function effortText(rows: Pick<ListRow, "id" | "count" | "noItem">[]): string {
  const slots = rows.reduce((sum, { id, count, noItem }) => sum + (noItem ? 0 : Math.ceil(count / stackSize(id))), 0);
  if (!slots) return "";
  const boxes = Math.ceil(slots / 27);
  return `${slots.toLocaleString("en-US")} ${slots === 1 ? "stack" : "stacks"}${boxes > 1 ? ` · ${boxes.toLocaleString("en-US")} shulker boxes` : ""} to bring`;
}

/** A count as full slots and what is left; things that don't stack are all left over. */
export function stackParts(count: number, size: number): { stacks: number; rest: number } {
  return size <= 1 ? { stacks: 0, rest: count } : { stacks: Math.floor(count / size), rest: count % size };
}

/** "2 stacks + 5" for a count that fills at least one slot, else "". */
export function stackText(count: number, size: number): string {
  const { stacks, rest } = stackParts(count, size);
  if (!stacks) return "";
  return `${stacks} stack${stacks === 1 ? "" : "s"}${rest ? ` + ${rest}` : ""}`;
}

/** The count on a picture, read as "3 stacks + 59": full stacks before their symbol, then what is left. */
export function stackPillHtml(count: number, size: number): string {
  const { stacks, rest } = stackParts(count, size);
  const full = stacks ? `<b>${stacks}${icon("layers", 12)}</b>` : "";
  const left = rest || !stacks ? `<span>${stacks ? "<i>+</i>" : ""}${rest}</span>` : "";
  return `<span class="stack-pill">${full}${left}</span>`;
}

export type ListSort = "most" | "fewest" | "name" | "left";
const LIST_SORTS: { value: ListSort; label: string }[] = [
  { value: "most", label: "Most" },
  { value: "fewest", label: "Fewest" },
  { value: "name", label: "Name" },
  { value: "left", label: "Not ticked" },
];

/** The rows of the List in the order chosen; "left" puts what is ticked off last. */
export function sortRows<T extends { count: number; name: string }>(rows: T[], sort: ListSort, done: (row: T) => boolean): T[] {
  const order: Record<ListSort, (a: T, b: T) => number> = {
    most: byCount,
    fewest: (a, b) => a.count - b.count || a.name.localeCompare(b.name),
    name: (a, b) => a.name.localeCompare(b.name),
    left: (a, b) => Number(done(a)) - Number(done(b)) || byCount(a, b),
  };
  return [...rows].sort(order[sort]);
}

export type ListView = "visibility" | "shopping" | "settings" | "design" | "rooms" | "furnish";
/** What is being looked at: the whole build, one floor of a house, or that floor as a plan. */
export type ViewMode = "whole" | "inside" | "plan";

/** The tabs in each mode, the ones most of use there first. */
export const TABS: Record<ViewMode, ListView[]> = {
  whole: ["visibility", "design", "settings", "shopping"],
  inside: ["design", "visibility", "shopping", "settings"],
  plan: ["rooms", "furnish", "design", "shopping", "visibility", "settings"],
};
/** Tabs that can be about one floor. */
const FLOOR_TABS: ListView[] = ["design", "shopping"];
/** Tabs that only a plan has. */
const PLAN_TABS: ListView[] = ["rooms", "furnish"];

/** Which kinds of block the 3D view shows, and what to call after changing it. */
export type BlockVisibility = { filter: BlockFilter; onChange: () => void };

/** Trying other blocks in the open stamp. `cells` gives what to save. */
export type BlockSwapping = {
  pick: (from: string, to: string) => void;
  held: (from: string, held: boolean) => void;
  /** Mix other blocks into one of the stamp's own, or stop with null. */
  texture: (from: string, texture: Texture | null) => void;
  /** Put a palette on the whole build, or take it off. */
  dress: (palette: string) => void;
  cells: () => SwappedCells[];
  /** Furniture put in, to save too. */
  furniture: () => PutPiece[];
  /** Whether swaps, textures and the List are for the floor looked at, or for the whole house. */
  scope: (floorOnly: boolean) => void;
};

/** What one floor is made of; `key` tells its ticks from another floor's. */
export type FloorList = { key: string; materials: MaterialRow[]; kinds: BlockRow[] };

/** A shopping-list or settings row under the pointer. */
export type ListRowHover = { kind: "material"; itemId: string } | { kind: "setting"; label: string };

const BLOCKS_LAYOUT_KEY = "stamp-book:blocks-layout";
/** The List keeps its own: its pictures carry counts, and Visibility's don't. */
const LIST_LAYOUT_KEY = "stamp-book:list-layout";
const LIST_SORT_KEY = "stamp-book:list-sort";
const BUILDS_KEY = "stamp-book:builds";
const GATHER_RAW_KEY = "stamp-book:gather-raw";
const GATHERED_KEY = "stamp-book:gathered";

function readMap<T>(key: string): Record<string, T> {
  try {
    const value = JSON.parse(localStorage.getItem(key) || "{}");
    return value && typeof value === "object" ? value : {};
  } catch {
    return {};
  }
}

function writeMap(key: string, value: Record<string, unknown>): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* keeps it for this visit */
  }
}

/** Make a map that is in use the same as the one kept in the browser. */
function refill<T>(map: Record<string, T>, key: string): void {
  for (const old of Object.keys(map)) delete map[old];
  Object.assign(map, readMap<T>(key));
}

export type StampHudHandle = {
  select: (stampId?: string) => void;
  selected: () => Stamp | null;
  /** Close the open stamp and show the start page. */
  start: () => void;
  /** The full-screen book, which is where a phone shows the stamps. */
  gallery: Gallery;
  /** Open a build picked at random. */
  surprise: () => void;
  /** Mark the hovered block's row in the materials list and its rows (labels) in the Block setup list. */
  highlightMaterial: (itemId: string | null, settingLabels?: string[]) => void;
  /** Fill the lists read from a loaded schematic: blocks to set up by hand, and every kind of block. */
  setSettings: (stampId: string, rows: SettingsRow[], blockKinds: BlockRow[]) => void;
  /** Say which of the open stamp's blocks can be swapped, and follow its swaps in the lists. */
  setSwaps: (stampId: string, info: SwapInfo | null, swapped: SwappedRow[]) => void;
  /** Follow what is looked at: each mode has its own order of tabs, and the tab it was left on. `floor` is the floor's name. */
  setMode: (mode: ViewMode, floor?: string) => void;
  /** Show only one floor's blocks in the List, with ticks of its own; null for the whole build. */
  setFloorList: (list: FloorList | null) => void;
  /** Fill the Rooms tab of a floor plan. */
  setRooms: (info: RoomsInfo | null) => void;
  /** Fill the Furnish tab of a floor plan. */
  setFurnish: (info: FurnishInfo) => void;
  /** The floor plans of the house open. */
  setPlans: (info: PlansInfo) => void;
  /** Add blocks only used on the way to a stamp's List; `later` when the settings follow at once, which draw the list anyway. */
  setExtras: (stampId: string, extras: StepItem[], later?: boolean) => void;
  /** Say which of the open stamp's blocks can be textured, and how they are. */
  setDesign: (info: DesignInfo | null) => void;
  /** Work on one of the stamp's own blocks in the Design tab. */
  designBlock: (id: string) => void;
  /** Save a stamp as a new one with the swaps shown, whole or only some layers, and open it. */
  saveAsNew: (stampId: string, name: string, layers?: KeptLayers) => Promise<void>;
  /** Say how the open stamp differs from its file, to offer saving it as a new one; null takes the offer away. */
  setChanges: (changes: StampChanges | null) => void;
  /** Turn Swap mode on or off: clicking a block in the lists chooses another in its place. In Design, swap the block being textured. */
  toggleSwapMode: () => void;
  /** Redraw what is shown and hidden; `layers` is how many layers of the open stamp are hidden. */
  syncVisibility: (layers: number) => void;
  /** Open a tab of the right panel, unfolding it if needed. */
  openListView: (view: ListView) => void;
  /** Select and load a stamp in the current list, as a click would. */
  pick: (stampId: string) => boolean;
  /** Ids in the current tab/search, in grid order. */
  visibleIds: () => string[];
  /** Put the cursor in the library search box. */
  focusSearch: () => void;
  /** Switch the stamps between pictures and a list with names. */
  toggleLayout: () => void;
  /** Every stamp again; false when they all show already. */
  back: () => boolean;
  /** Back (-1) or forward (1) through the stamps that were opened. */
  step: (way: -1 | 1) => void;
  /** Puts the Back and Forward buttons in front of what is in `host`. */
  mountBackForward: (host: HTMLElement) => void;
  /** Star or unstar the open stamp. */
  toggleStar: () => void;
  /** Switch the right panel to its next tab: visibility, design, block setup, and list. */
  toggleListView: () => void;
  /** The pages of a build made in steps, in Block setup. */
  stepsPager: StepsPager;
  /** The list showing now. */
  listView: () => ListView;
  /** Fill the Block info panel (HTML built by the caller) and grow it open; "" shrinks it away, null keeps the last block. */
  /** Describe a block in the Block panel, and name it under pictures; "" clears both. `subject` tells one
   *  block from another: a change to the same one is animated, another one is just there. */
  showBlockInfo: (html: string, name?: string, held?: boolean, subject?: string) => void;
  /** Open or close the menu that puts the open stamp in collections. */
  toggleCollections: () => void;
  /** Type over the open stamp's name. */
  renameOpen: () => void;
  /** Browse the stamps full screen. */
  openBook: () => void;
};

export type LibraryLayout = "grid" | "list";

type HudState = {
  search: string;
  selectedId: string;
  favorites: string[];
  layout: LibraryLayout;
  /** Place on the size slider, kept for each layout. */
  sizes: Record<LibraryLayout, number>;
  sort: LibrarySort;
  /** Only stamps that use every one of these blocks (block ids). */
  blocks: string[];
  /** Tags every stamp shown has. */
  tags: string[];
};

const STORE = "schematic-stamp-book";
export const LIBRARY_COLUMNS = 4;

/** The sizes on the slider under the stamps, smallest first; `sharp` ones outgrow the 128px thumbnail. */
export const LIBRARY_SIZES: Record<LibraryLayout, { columns: number; picture: number; lines: number; tagRows?: number; sharp?: boolean }[]> = {
  grid: [
    { columns: 8, picture: 0, lines: 0 },
    { columns: 6, picture: 0, lines: 0 },
    { columns: LIBRARY_COLUMNS, picture: 0, lines: 0 },
    { columns: 3, picture: 0, lines: 0, sharp: true },
    { columns: 2, picture: 0, lines: 0, sharp: true },
  ],
  list: [
    { columns: 1, picture: 28, lines: 0 },
    { columns: 1, picture: 40, lines: 0 },
    { columns: 1, picture: 52, lines: 1 },
    { columns: 1, picture: 80, lines: 1, tagRows: 2, sharp: true },
    { columns: 1, picture: 120, lines: 2, tagRows: 3, sharp: true },
  ],
};
const USUAL_SIZE = 2;
/** What a list row adds to its picture: 4px padding each side and the 4px gap, as .hud-row in styles.css. */
const LIST_ROW_EXTRA = 12;
/** Blocks offered for a search before "Show all". */
const FEW_IDEAS = 4;
/** Tags are short, so more of them fit in as much room. */
const FEW_TAGS = 10;
/** Tags in the menu before anything is typed, and how many of them have a picture. */
const MENU_TAGS = 70;
const MENU_PICTURES = 24;
/** Tags offered at once while the tags of a stamp are changed. */
const TAG_IDEAS = 8;
/** Room under the selected stamp for the cards behind it and its glow. */
const SELECTED_MARGIN = 12;

/** A size that exists, from whatever was stored or asked for. */
export function librarySize(value: unknown): number {
  const last = LIBRARY_SIZES.grid.length - 1;
  return typeof value === "number" && Number.isFinite(value) ? Math.min(last, Math.max(0, Math.round(value))) : USUAL_SIZE;
}

/** Longest the lists panel keeps the last stamp up while the next one loads (e.g. its schematic fails). */
const PANEL_WAIT_MS = 2500;

const ARROW_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]);

function esc(value: string): string {
  return String(value).replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[ch]!));
}

export type FilterOptions = {
  /** The stamps in the collection when the group is one ("c:<id>"). */
  members?: string[];
  /** Only these stamps (from the block filter); null or absent means no block filter. */
  withBlocks?: Set<string> | null;
  /** Only stamps with every one of these tags. */
  withTags?: string[];
  /** What else a stamp must answer to. */
  also?: (stamp: Stamp) => boolean;
};

/**
 * The stamps in a group you put together, "favorites" or a collection, or with "" all of them, that answer to the search
 * and to the tags and blocks chosen.
 */
export function filterStamps(stamps: Stamp[], group: string, search: string, favorites: string[], options: FilterOptions = {}): Stamp[] {
  const q = search.trim().toLowerCase();
  const members = group === "favorites" ? new Set(favorites) : collectionIdOf(group) !== null ? new Set(options.members ?? []) : null;
  return stamps.filter((stamp) => {
    if (members && !members.has(stamp.id)) return false;
    if (options.withBlocks && !options.withBlocks.has(stamp.id)) return false;
    if (options.withTags?.some((tag) => !stamp.tags?.includes(tag))) return false;
    if (options.also && !options.also(stamp)) return false;
    if (!q) return true;
    return searchText(stamp).includes(q);
  });
}

/** A stamp's facts as definition-list rows (label, then text). */
export function factsHtml(stamp: Pick<Stamp, "facts">): string {
  return (stamp.facts ?? []).map(([name, text]) => `<dt>${esc(name)}</dt><dd>${esc(text)}</dd>`).join("");
}

export function label(tab: string): string {
  if (tab === "favorites") return "Favorites";
  return tab.replaceAll("_", " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export type LibrarySort = "catalog" | "newest" | "smallest" | "largest" | "simplest" | "varied" | "fewest" | "most";

/** Sort choices in the order the menu lists them. */
export const LIBRARY_SORTS: { value: LibrarySort; label: string }[] = [
  { value: "catalog", label: "Library order" },
  { value: "newest", label: "Newest" },
  { value: "smallest", label: "Smallest" },
  { value: "largest", label: "Largest" },
  { value: "simplest", label: "Fewest types" },
  { value: "varied", label: "Most types" },
  { value: "fewest", label: "Fewest blocks" },
  { value: "most", label: "Most blocks" },
];

const footprint = (stamp: Stamp) => (stamp.fit ? stamp.fit[0] * stamp.fit[2] : Infinity);
const volume = (stamp: Stamp) => (stamp.fit ? stamp.fit[0] * stamp.fit[1] * stamp.fit[2] : Infinity);

/**
 * Stamps in the chosen order; a stamp missing the fact sorts last, and ties keep library order.
 * Footprint is the ground area the build covers, then its volume.
 */
export function sortStamps(stamps: Stamp[], sort: LibrarySort): Stamp[] {
  if (sort === "catalog") return stamps;
  const missingLast = (value: number | undefined, descending: boolean) =>
    value === undefined || !Number.isFinite(value) ? Infinity : descending ? -value : value;
  const keys: Record<Exclude<LibrarySort, "catalog">, (stamp: Stamp) => number[]> = {
    newest: (s) => [missingLast(s.added, true)],
    smallest: (s) => [missingLast(footprint(s), false), missingLast(volume(s), false)],
    largest: (s) => [missingLast(footprint(s), true), missingLast(volume(s), true)],
    simplest: (s) => [missingLast(s.kinds, false), missingLast(s.blocks, false)],
    varied: (s) => [missingLast(s.kinds, true), missingLast(s.blocks, true)],
    fewest: (s) => [missingLast(s.blocks, false)],
    most: (s) => [missingLast(s.blocks, true)],
  };
  const key = keys[sort];
  return stamps
    .map((stamp, index) => ({ stamp, index, key: key(stamp) }))
    .sort((a, b) => {
      for (let i = 0; i < a.key.length; i++) if (a.key[i] !== b.key[i]) return a.key[i] - b.key[i];
      return a.index - b.index;
    })
    .map((entry) => entry.stamp);
}

/** Next index in the library grid (or a one-column list), or null if the key does not move. */
export function nextLibraryIndex(index: number, count: number, key: string, columns = LIBRARY_COLUMNS): number | null {
  if (count <= 0 || !ARROW_KEYS.has(key)) return null;
  if (index < 0) {
    if (key === "ArrowRight" || key === "ArrowDown") return 0;
    return count - 1;
  }
  let next = index;
  if (key === "ArrowLeft") next = index - 1;
  else if (key === "ArrowRight") next = index + 1;
  else if (key === "ArrowUp") next = index - columns;
  else next = index + columns;
  if (next < 0 || next >= count || next === index) return null;
  return next;
}

export function mountStampHud(
  root: HTMLElement,
  catalog: Catalog,
  onSelect: (stamp: Stamp) => void,
  onRowHover: (row: ListRowHover | null) => void = () => {},
  onListView: (view: ListView) => void = () => {},
  { filter, onChange }: BlockVisibility = { filter: createBlockFilter(), onChange: () => {} },
  swapping: BlockSwapping = { pick: () => {}, held: () => {}, texture: () => {}, dress: () => {}, cells: () => [], furniture: () => [], scope: () => {} },
  saving: SaveAsOptions = { onSave: async () => {}, onUndo: () => {} },
  /** Puts a picture of a block in place of its icon in the lists. */
  pictured: (id: string, icon: string) => string = (_, icon) => icon,
  roomActions: RoomActions = { pick: () => {}, point: () => {}, name: () => {}, furnish: null },
  furnishActions: FurnishActions | null = null,
  planActions: PlanActions | null = null,
  /** Shows a step of the build in the view; null is the finished build. */
  onStep: (at: number | null) => void = () => {},
): StampHudHandle {
  let itemAtlas: ItemAtlas | null = null;
  let itemSheet: HTMLImageElement | null = null;
  let hoveredItemId = "";
  let hoveredSettings: string[] = [];
  /** What the Block panel says now. */
  let infoHtml = "";
  let infoSubject = "";
  let listView: ListView = "visibility";
  let mode: ViewMode = "whole";
  /** The tab each mode was left on. */
  const leftOn: Partial<Record<ViewMode, ListView>> = { plan: "rooms" };
  /** The floor looked at, by name. */
  let floorName = "";
  let floorOnly = true;
  let floorList: FloorList | null = null;
  let hiddenLayers = 0;
  /** Copies of each stamp to gather for, by stamp id (absent means 1). */
  const builds = readMap<number>(BUILDS_KEY);
  /** Rows ticked off as gathered or set, by stamp id: "m:<item id>", "r:<item id>" for raw resources, and "s:<setting>". */
  const gathered = readMap<string[]>(GATHERED_KEY);
  const buildsOf = (stamp: Stamp) => Math.max(1, Math.min(99, Math.floor(builds[stamp.id] || 1)));
  /** Rows of the List for the open stamp: all of it, or one floor. */
  const toGather = (stamp: Stamp): ListRow[] =>
    floorList && stamp.id === shownId ? blockList(floorList.materials, floorList.kinds).filter((row) => row.id !== "minecraft:piston_head") : gatherRows(stamp);
  /** The key of a tick in the List. */
  const tick = (kind: "m" | "r", id: string) => `${floorList ? `f${floorList.key}|` : ""}${kind}:${id}`;
  const isDone = (stamp: Stamp, key: string) => (gathered[stamp.id] ?? []).includes(key);
  const state: HudState = {
    search: "",
    selectedId: "",
    favorites: [],
    layout: "grid",
    sizes: { grid: USUAL_SIZE, list: USUAL_SIZE },
    sort: "catalog",
    blocks: [],
    tags: [],
  };
  const byId = new Map(catalog.stamps.map((stamp) => [stamp.id, stamp]));
  const shapes = indexShapes(catalog.stamps);
  /** Favorites and collections were put together stamp by stamp, so there every palette keeps its own place. */
  const grouped = () => !group();
  /** Favorites and collections are chosen like tags: "favorites", or "c:" and the collection's id. */
  const isGroup = (key: string) => key === "favorites" || collectionIdOf(key) !== null;
  const group = () => state.tags.find(isGroup) ?? "";
  let collections: Collection[] = readCollections();
  const collectionOf = (tab: string): Collection | null => {
    const id = collectionIdOf(tab);
    return id === null ? null : collections.find((item) => item.id === id) ?? null;
  };
  /** What a tag, Favorites or a collection is called. */
  const tagName = (key: string) => (key === "favorites" ? "Favorites" : collectionOf(key)?.name ?? key);
  function saveCollections(next: Collection[]): void {
    collections = next;
    writeCollections(collections);
    dropLostCollections();
  }
  /** The arrow keys are on their way through the stamps. */
  let passing = false;
  let paintBackForward = () => {};
  const trail = createStampHistory({
    history,
    storage: sessionStorage,
    reloaded: (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined)?.type === "reload",
    known: (id) => byId.has(id),
    sameBuild: (a, b) => byId.has(a) && shapes.palettesOf(byId.get(a)!).some((stamp) => stamp.id === b),
    onChange: () => paintBackForward(),
    now: () => performance.now(),
  });
  let book: BookView | null = null;
  let keepIn: KeepIn | null = null;
  let tagEditor: TagEditor | null = null;
  let blockIndex: BlockIndex | null = null;
  let blockIndexAsked = false;
  /** Fetch the block index the first time it is needed, then draw again with it. */
  function needBlocks(): void {
    if (blockIndexAsked) return;
    blockIndexAsked = true;
    void loadBlockIndex(() => catalog.stamps.map((stamp) => stamp.id)).then((index) => {
      blockIndex = index;
      gridKey = "";
      render();
    });
  }
  /** With more than one of Favorites and the collections chosen, a stamp is in all of them. */
  function inOtherGroups(): FilterOptions["also"] {
    const others = state.tags.filter((key) => isGroup(key) && key !== group()).map((key) => new Set(membersOf(key)));
    return others.length ? ({ id }) => others.every((ids) => ids.has(id)) : undefined;
  }

  function filterOptions(): FilterOptions {
    return {
      members: collectionOf(group())?.ids,
      withBlocks: state.blocks.length ? (blockIndex ? stampsUsingAll(blockIndex, state.blocks) : new Set<string>()) : null,
      withTags: state.tags.filter((tag) => !isGroup(tag)),
      also: inOtherGroups(),
    };
  }

  try {
    Object.assign(state, JSON.parse(localStorage.getItem(STORE) || "{}"));
  } catch {
    /* ignore */
  }
  if (state.layout !== "list") state.layout = "grid";
  state.sizes = { grid: librarySize(state.sizes?.grid), list: librarySize(state.sizes?.list) };
  if (!Array.isArray(state.blocks)) state.blocks = [];
  // Tags come and go as the library is tidied.
  const tagsInUse = new Set<string>();
  /** The same by how they are typed. */
  const allTags = new Map<string, string>();
  let byTag: Map<string, Stamp[]> | null = null;
  function readTags(): void {
    tagsInUse.clear();
    allTags.clear();
    byTag = null;
    for (const { tags = [] } of catalog.stamps) {
      for (const tag of tags) {
        tagsInUse.add(tag);
        allTags.set(tag.toLowerCase(), tag);
      }
    }
  }
  readTags();
  state.tags = Array.isArray(state.tags) ? state.tags.filter((tag) => tagsInUse.has(tag) || tag === "favorites" || collectionOf(tag)) : [];
  // From before Favorites and collections were chosen like tags.
  const { tab: oldPlace = "" } = state as { tab?: string };
  delete (state as { tab?: string }).tab;
  if (!state.tags.length && (oldPlace === "favorites" || collectionOf(oldPlace))) state.tags = [oldPlace];
  if (state.selectedId && !catalog.stamps.some((stamp) => stamp.id === state.selectedId)) state.selectedId = "";
  if (!LIBRARY_SORTS.some((option) => option.value === state.sort)) state.sort = "catalog";

  /** Favorites as the browser keeps them, which another tab may have changed. */
  function keptFavorites(): string[] {
    const kept = readMap<unknown>(STORE).favorites;
    return Array.isArray(kept) ? kept.filter((id): id is string => typeof id === "string") : state.favorites;
  }

  /** What is on view. Favorites are left as the browser has them, unless they are what changed. */
  function save(favorites = keptFavorites()): void {
    localStorage.setItem(
      STORE,
      JSON.stringify({
        search: state.search,
        selectedId: state.selectedId,
        favorites,
        layout: state.layout,
        sizes: state.sizes,
        sort: state.sort,
        blocks: state.blocks,
        tags: state.tags,
      }),
    );
    const hash = state.selectedId
      ? `#/${encodeURIComponent(group() || "all")}/${encodeURIComponent(state.selectedId)}`
      : `#/${encodeURIComponent(group())}`;
    trail.record({ id: state.selectedId, tab: group(), search: state.search }, hash, passing);
  }

  /** Blocks or tags were chosen. */
  const filtered = () => state.blocks.length + state.tags.length > 0;
  /** Something narrows what is shown; `tag:` with nothing after it does not yet. */
  const narrowed = () => filtered() || Boolean(typed().words) || typed().terms.some(({ text }) => text);

  const plainBlock = (text: string) => text.toLowerCase().replace(/^minecraft:/, "").replaceAll("_", " ");
  const known: Known = (kind, text) => {
    if (kind === "tag") {
      const low = text.toLowerCase();
      return namedTag(text) ? "whole" : [...allTags.keys(), ...groups().map((each) => each.low)].some((tag) => tag.includes(low)) ? "part" : "none";
    }
    if (!blockIndex) return "part";
    const plain = plainBlock(text);
    return namedBlock(text) ? "whole" : suggestBlocks(blockIndex, plain, 1, undefined, [], undefined, 0).length ? "part" : "none";
  };
  /** Favorites and the collections, by the name to type. */
  const groups = () => ["favorites", ...collections.map(({ id }) => collectionTab(id))].map((key) => ({ key, low: tagName(key).toLowerCase() }));
  const namedTag = (text: string) => allTags.get(text.toLowerCase()) ?? groups().find(({ low }) => low === text.toLowerCase())?.key;
  const namedBlock = (text: string) => {
    const plain = plainBlock(text);
    return blockIndex && [...blockIndex.names].find(([id, name]) => name.toLowerCase() === plain || plainBlock(id) === plain)?.[0];
  };

  let read: { key: string; typed: TypedSearch } | null = null;
  /** What is in the search box: words, and `tag:` and `has:` terms. */
  function typed(): TypedSearch {
    const key = `${blockIndex ? 1 : 0}${state.search}`;
    if (read?.key !== key) read = { key, typed: readSearch(state.search, known) };
    return read.typed;
  }

  /** Does a stamp answer to the terms still in the search box? One that is not a whole name yet takes any name it is in. */
  function termsMatch(): ((stamp: Stamp) => boolean) | undefined {
    const tests = typed().terms.filter(({ text }) => text).flatMap(({ kind, text }): ((stamp: Stamp) => boolean)[] => {
      if (kind === "tag") {
        const low = text.toLowerCase();
        const whole = namedTag(text);
        const tags = new Set(whole ? [whole] : [...tagsInUse].filter((tag) => tag.toLowerCase().includes(low)));
        const put = new Set(groups().filter((each) => (whole ? each.key === whole : each.low.includes(low))).flatMap(({ key }) => membersOf(key)));
        return [(stamp) => put.has(stamp.id) || !!stamp.tags?.some((tag) => tags.has(tag))];
      }
      if (!blockIndex) return [];
      const whole = namedBlock(text);
      const index = blockIndex;
      const ids = new Set((whole ? [whole] : suggestBlocks(index, text, Infinity, undefined, [], undefined, 1).map(({ id }) => id)).flatMap((id) => [...(index.stampsWith.get(id) ?? [])]));
      return [(stamp) => ids.has(stamp.id)];
    });
    return tests.length ? (stamp) => tests.every((test) => test(stamp)) : undefined;
  }

  function setSearch(text: string): void {
    state.search = text;
    searchBox().value = text;
  }

  /** Put what is typed in the search. A whole name that is done with becomes a label, and leaves the box. */
  function typeSearch(text: string): void {
    state.search = text;
    atIdea = 0;
    const { words, terms, open } = typed();
    const left = terms.filter((term) => {
      if (term === open) return true;
      const tag = term.kind === "tag" && namedTag(term.text);
      const block = term.kind === "has" && namedBlock(term.text);
      if (tag && !state.tags.includes(tag)) state.tags = [...state.tags, tag];
      if (block && !state.blocks.includes(block)) state.blocks = [...state.blocks, block];
      return !tag && !block;
    });
    if (left.length < terms.length) state.search = writeSearch(words, left);
    if (searchBox().value !== state.search) searchBox().value = state.search;
    render();
  }
  /** A collection that is gone, here or in another tab, cannot be chosen any more. */
  function dropLostCollections(): void {
    gridKey = "";
    state.tags = state.tags.filter((key) => collectionIdOf(key) === null || collectionOf(key));
  }
  function dropFilters(): void {
    state.blocks = [];
    state.tags = [];
  }

  function visibleStamps(): Stamp[] {
    const tests = [inOtherGroups(), termsMatch()].filter((test) => test !== undefined);
    const stamps = sortStamps(filterStamps(catalog.stamps, group(), typed().words, state.favorites, { ...filterOptions(), also: (stamp) => tests.every((test) => test(stamp)) }), state.sort);
    return grouped() ? onePerShape(stamps, state.selectedId, shapes.covers) : stamps;
  }

  function selectedStamp(): Stamp | null {
    return byId.get(state.selectedId) ?? null;
  }

  function pickStamp(stamp: Stamp): void {
    // From the start page, with the stamp picked in the panel beside it.
    if (!state.selectedId && arriving(stamp.id) === null) takeOff(stamp.id, root.querySelector<HTMLImageElement>(`#hud-library-grid [data-id="${CSS.escape(stamp.id)}"] img`));
    state.selectedId = stamp.id;
    render();
    document.dispatchEvent(new Event(SHOW_VIEW));
    show(stamp);
  }

  let recent = readRecent();
  let recentTimer = 0;
  /** Put a stamp in the view, and remember it once it was looked at. */
  function show(stamp: Stamp): void {
    onSelect(stamp);
    clearTimeout(recentTimer);
    const remember = () => {
      recent = addRecent(readRecent(), stamp.id, (id) => shapes.palettesOf(stamp).some((palette) => palette.id === id));
      writeRecent(recent);
      // For the way back to the book or the start page, where its picture has to be there at once.
      for (const src of [stamp.previews[0], stamp.cover]) if (src) Object.assign(new Image(), { src }).decode().catch(() => {});
    };
    // The arrow keys walk past stamps on the way to another.
    if (passing) recentTimer = window.setTimeout(remember, 1500);
    else remember();
  }

  /** Close the open stamp and show the start page: what was open lately, favorites, and something to look at. */
  function goToStart(): void {
    clearTimeout(recentTimer);
    if (sharing) setSharing(false);
    state.selectedId = "";
    render();
    document.dispatchEvent(new Event(SHOW_VIEW));
  }

  let backdrops: Backdrops = readBackdrops();
  let backdropPicker: BackdropPicker | null = null;
  mountBackdrops(
    (id) => {
      const stamp = byId.get(id);
      return stamp ? stampBackdrop(backdrops, stamp, { collections, favorites: state.favorites, here: group() }) : "sky";
    },
    (place) => placeBackdrop(backdrops, place),
  );
  /** What the background colour is for: the tag being looked for, else the place open, else every stamp. */
  function backdropPlace(): string {
    const last = state.tags.at(-1) ?? "";
    if (isGroup(last)) return last;
    const tag = (last || typed().words).toLowerCase();
    return allTags.has(tag) ? tagPlace(tag) : EVERYWHERE;
  }
  const backdropName = (place: string) =>
    place === EVERYWHERE ? "everything else" : place.startsWith("tag:") ? `“${allTags.get(place.slice(4)) ?? place.slice(4)}” tag` : isGroup(place) ? tagName(place) : label(place);
  function changeBackdrops(next: Backdrops): void {
    backdrops = next;
    writeBackdrops(backdrops);
    repaintBackdrops();
    backdropPicker?.refresh();
  }
  let libraryFile: LibraryFile;
  const startPage = mountStartPage({
    all: catalog.stamps,
    builds: () => shapes.count(catalog.stamps),
    palettesOf: shapes.palettesOf,
    covers: shapes.covers,
    recent: () => recent.map((id) => byId.get(id)).filter((stamp): stamp is Stamp => !!stamp),
    favorites: () => state.favorites.map((id) => byId.get(id)).filter((stamp): stamp is Stamp => !!stamp),
    open(stamp, picture) {
      takeOff(stamp.id, picture);
      // The library opens at it too, unless it shows it already.
      makeRoomFor(stamp);
      pickStamp(stamp);
    },
    openFavorites: () => openGroup("favorites"),
    libraryFile: () => libraryFile.press(),
  });

  /** Only what is in Favorites or a collection, from wherever it was chosen. */
  function openGroup(key: string): void {
    dropFilters();
    state.tags = [key];
    setSearch("");
    render();
    scroller().scrollTop = 0;
  }

  /** Every stamp again; false when they all show already. */
  function goHome(): boolean {
    if (!filtered() && !state.search.trim()) return false;
    dropFilters();
    setSearch("");
    render();
    scroller().scrollTop = 0;
    return true;
  }

  /** The stamp is among those shown, itself or as a palette of its build. */
  const showsHere = (stamp: Stamp) => (grouped() ? shapeIndex(gridStamps, stamp) >= 0 : gridStamps.some(({ id }) => id === stamp.id));
  /** Every stamp again when this one is not among those shown; without drawing it yet. */
  function makeRoomFor(stamp: Stamp): void {
    if (showsHere(stamp)) return;
    dropFilters();
    setSearch("");
  }

  const searchBox = () => root.querySelector("#hud-search") as HTMLInputElement;
  const scroller = () => root.querySelector(".hud-library-scroll") as HTMLElement;

  /** The stamps put in Favorites or a collection. */
  const membersOf = (key: string) => (key === "favorites" ? state.favorites : collectionOf(key)?.ids ?? []);

  const thumbHtml = (stamp: Stamp) => `<img class="hud-cat-thumb ${outlineOf(stamp)}" src="${esc(pictureOf(stamp))}" alt="" loading="lazy" decoding="async">`;

  /** The first stamp in Favorites or a collection, or a sign for one that is empty. */
  function groupPicture(key: string): string {
    const first = membersOf(key).map((id) => byId.get(id)).find(Boolean);
    return first?.thumb ? thumbHtml(first) : `<span class="hud-cat-thumb hud-cat-thumb-empty">${key === "favorites" ? "★" : icon("folderPlus", 14)}</span>`;
  }

  /** The same tags with a picture each, of different builds where that can be. */
  function withPictures(tags: TagCount[]): MenuTag[] {
    if (!byTag) {
      byTag = new Map();
      for (const stamp of catalog.stamps) for (const tag of stamp.tags ?? []) {
        if (!byTag.has(tag)) byTag.set(tag, []);
        byTag.get(tag)!.push(stamp);
      }
    }
    const used = new Set<string>();
    return tags.map((tag) => {
      // One named after the tag shows it best, then one with little else to it.
      const rank = ({ name, tags = [], shape, id }: Stamp) => (used.has(shape ?? id) ? 100 : 0) + (name.toLowerCase().includes(tag.tag.toLowerCase()) ? 0 : 20) + tags.length;
      const stamp = byTag!.get(tag.tag)?.filter(({ thumb }) => thumb).reduce((best, next) => (rank(next) < rank(best) ? next : best));
      if (stamp) used.add(stamp.shape ?? stamp.id);
      return { ...tag, picture: stamp ? thumbHtml(stamp) : "", attrs: placeBackdropAttrs(tagPlace(tag.tag)) };
    });
  }

  /** Everything, or what is left of it. */
  const placeName = () => (filtered() || state.search.trim() ? "Stamps" : "All stamps");

  /** Head: the home button, the name that opens the tags, and the tools of a collection. */
  function renderNav(): void {
    (root.querySelector("#hud-home") as HTMLButtonElement).disabled = !filtered() && !state.search.trim();
    root.querySelector("#hud-library-title")!.innerHTML = placeNameHtml(placeName());
    renderPlaceTools();
  }

  // The grid only holds the rows near the viewport (see virtualGrid.ts); the
  // list is recomputed only when the tab, search or favorites change.
  let gridKey = "";
  let gridStamps: Stamp[] = [];
  let lastRevealedId = "";
  mountPictureOutlines();
  mountDrawnOutlines();
  const thumbLoader = createThumbLoader();
  let vgrid: VirtualGrid | null = null;

  /** A picture loaded before goes straight in; a new one waits for the loader so scrolling stays cheap. */
  const imgSrc = (src: string) => (thumbLoader.loaded(src) ? `src="${esc(src)}"` : `data-src="${esc(src)}"`);

  const sizeNow = () => LIBRARY_SIZES[state.layout][state.sizes[state.layout]];

  /** The small thumbnail, or a larger picture once it is shown larger than that. */
  function pictureOf(stamp: Stamp): string {
    const preview = stamp.cover ?? stamp.previews?.[0];
    return (sizeNow().sharp && preview) || stamp.thumb || preview || "";
  }

  /** Why a search shows no stamps, and what would: "" without a search. */
  function whyEmpty(): string {
    const { words: q, terms, open } = typed();
    if (open?.text && ideasShown.length) return `Nothing here ${open.kind === "tag" ? "is tagged" : "uses"} “${open.text}”. Choose one above${open.kind === "tag" && filtered() ? " to look in all stamps" : ""}.`;
    const unknown = terms.find(({ kind, text }) => text && known(kind, text) === "none");
    if (unknown) return `No ${unknown.kind === "tag" ? "tag" : "block"} is called “${unknown.text}”`;
    const empty = state.tags.find((key) => isGroup(key) && !membersOf(key).length);
    if (empty) return `Nothing in ${tagName(empty)} yet. The plus beside a stamp’s name puts it there.`;
    if (terms.some(({ text }) => text) || (filtered() && !q)) return "No stamps here have all of that. Take something off to see more.";
    if (!q) return "";
    return blockIdeas(q).length ? `No stamp has “${q}” in its name. Choose a block above to see what uses it.` : `No stamps match “${q}”`;
  }

  function tileHtml(start: number, end: number): string {
    if (!gridStamps.length) {
      return `<p class="hud-empty">${esc(whyEmpty() || "No stamps here yet. Use Import to add some.")}</p>`;
    }
    const many = grouped();
    let html = "";
    for (let i = start; i < end; i++) {
      const stamp = gridStamps[i];
      const src = pictureOf(stamp);
      const selected = stamp.id === state.selectedId ? " selected" : "";
      if (sharing) {
        html += shareTileHtml(stamp, src);
        continue;
      }
      if (state.layout === "list") {
        const palettes = many ? shapes.palettesOf(stamp).length : 1;
        html += `<button type="button" class="hud-thumb hud-row${selected}" data-id="${esc(stamp.id)}"${backdropAttrs(stamp)} title="${esc(cardName(stamp, palettes))}"><img class="${outlineOf(stamp)}" ${imgSrc(src)} alt="" decoding="async"><span class="hud-row-text"><span class="hud-row-name">${esc(cardName(stamp, palettes))}</span>${rowFactsHtml(stamp, palettes)}</span></button>`;
        continue;
      }
      const palettes = many ? shapes.palettesOf(stamp).length : 1;
      const card = cardTile(stamp, palettes);
      const also = palettes > 1 ? `, ${palettes} palettes` : "";
      html += `<button type="button" class="hud-thumb ${card.cls}${selected}" style="${card.style}" data-id="${esc(stamp.id)}"${backdropAttrs(stamp)} title="${esc(cardName(stamp, palettes) + also)}" aria-label="${esc(cardName(stamp, palettes) + also)}"><span class="card"><img ${imgSrc(src)} alt="" decoding="async">${countHtml(palettes)}</span></button>`;
    }
    return html;
  }

  /** What a row says under the name: what it is, in the larger rows, then its pills. */
  function rowFactsHtml(stamp: Stamp, palettes: number): string {
    const text = stamp.summary || (stamp.main ?? []).join(", ");
    return (sizeNow().lines && text ? `<span class="hud-row-detail">${esc(text)}</span>` : "") + rowTagsHtml(stamp, palettes);
  }

  const libraryColumns = () => sizeNow().columns;

  /** Switch the stamps between thumbnails and a list with names; the scroll stays on the selection. */
  function setLayout(layout: LibraryLayout): void {
    libraryGrid().rescale(() => {
      state.layout = layout;
      applyLayout();
    }, gridStamps.findIndex((s) => s.id === state.selectedId));
    save();
    renderNav();
  }

  /** Grow or shrink the stamps in the layout showing now, keeping the ones in view where they are. */
  function setSize(value: number): void {
    const next = librarySize(value);
    if (next === state.sizes[state.layout]) return;
    // Changed only once the grid has measured where the stamps are at the size they have.
    libraryGrid().rescale(() => {
      state.sizes[state.layout] = next;
      applyLayout();
    }, gridStamps.findIndex((s) => s.id === state.selectedId));
    save();
    renderNav();
  }

  function applyLayout(): void {
    const { columns, picture, lines, tagRows = 1 } = sizeNow();
    const panel = root.querySelector(".hud-library") as HTMLElement;
    panel.style.setProperty("--lib-columns", String(columns));
    panel.style.setProperty("--row-pic", `${picture}px`);
    panel.style.setProperty("--row-lines", String(lines));
    panel.style.setProperty("--tag-rows", String(tagRows));
    const size = state.sizes[state.layout];
    (root.querySelector("#hud-size") as HTMLInputElement).value = String(size);
    for (const btn of root.querySelectorAll<HTMLButtonElement>("[data-size-step]")) {
      btn.disabled = librarySize(size + Number(btn.dataset.sizeStep)) === size;
    }
    const grid = root.querySelector("#hud-library-grid") as HTMLElement;
    grid.classList.toggle("as-list", state.layout === "list");
    grid.dataset.size = String(size);
    for (const btn of root.querySelectorAll<HTMLButtonElement>(".hud-layout [data-layout]")) {
      btn.setAttribute("aria-pressed", String(btn.dataset.layout === state.layout));
    }
  }

  function libraryGrid(): VirtualGrid {
    if (!vgrid) {
      const grid = root.querySelector("#hud-library-grid") as HTMLElement;
      const scroller = root.querySelector(".hud-library-scroll") as HTMLElement;
      // Before the grid's own look at its size, which takes away the tiles that are out of view.
      followSelected(scroller);
      vgrid = createVirtualGrid(scroller, grid, libraryColumns, tileHtml, () => {
        thumbLoader.watch(grid);
      }, 3,
        () => (state.layout === "list" ? sizeNow().picture + LIST_ROW_EXTRA : null));
    }
    return vgrid;
  }

  /** A panel growing under the stamps pushes the selected one up ahead of its edge, and lets it back down as it goes. */
  function followSelected(scroller: HTMLElement): void {
    let height = 0;
    let width = 0;
    let pushed = 0;
    let leftAt = 0;
    new ResizeObserver(() => {
      const before = height;
      const same = width === scroller.clientWidth;
      height = scroller.clientHeight;
      width = scroller.clientWidth;
      if (!same || Math.round(scroller.scrollTop) !== leftAt) pushed = 0;
      if (!before || !height || !same) return;
      if (height < before) {
        // Not from its tile: the grid may have taken that away already, as it is out of view now.
        const index = gridStamps.findIndex(({ id }) => id === state.selectedId);
        const end = index < 0 ? 0 : libraryGrid().endOf(index) - scroller.scrollTop + SELECTED_MARGIN;
        if (end > height && end - SELECTED_MARGIN <= before) {
          const from = scroller.scrollTop;
          scroller.scrollTop += end - height;
          pushed += scroller.scrollTop - from;
        }
      } else if (pushed) {
        const back = Math.min(pushed, height - before);
        scroller.scrollTop -= back;
        pushed -= back;
      }
      leftAt = Math.round(scroller.scrollTop);
    }).observe(scroller);
  }

  function renderLibrary(): void {
    const grid = libraryGrid();
    const memberKey = state.tags.filter(isGroup).map((each) => membersOf(each).join(",")).join("|");
    const key = `${state.search}\n${memberKey}\n${state.sort}\n${state.blocks.join(",")}\n${state.tags.join(",")}\n${blockIndex ? 1 : 0}`;
    if (key !== gridKey) {
      gridKey = key;
      gridStamps = visibleStamps();
      lastRevealedId = "";
      const count = root.querySelector("#hud-library-count") as HTMLElement;
      count.classList.toggle("found", narrowed());
      count.textContent = `${gridStamps.length.toLocaleString("en-US")}${narrowed() ? " found" : ""}`;
      grid.setItems(gridStamps.length);
    }
    const open = selectedStamp();
    const index = grouped() ? shapeIndex(gridStamps, open) : gridStamps.findIndex((s) => s.id === state.selectedId);
    if (open && index >= 0 && gridStamps[index] !== open) {
      // Another palette of a build already here: it takes that place.
      gridStamps[index] = open;
      const tile = root.querySelector("#hud-library-grid")!.children[index - grid.range()[0]] as HTMLElement | undefined;
      const next = document.createElement("template");
      next.innerHTML = tileHtml(index, index + 1);
      if (sharing) grid.refresh();
      else if (tile) swapTile(tile, next.content.firstElementChild as HTMLElement, thumbLoader);
    }
    if (index >= 0 && state.selectedId !== lastRevealedId) {
      lastRevealedId = state.selectedId;
      grid.reveal(index, false);
    }
    // The tiles stay: just move the highlight.
    const el = root.querySelector("#hud-library-grid") as HTMLElement;
    el.querySelector(".hud-thumb.selected")?.classList.remove("selected");
    if (state.selectedId) {
      el.querySelector(`.hud-thumb[data-id="${CSS.escape(state.selectedId)}"]`)?.classList.add("selected");
    }
  }

  function bindLibraryClicks(): void {
    const grid = root.querySelector("#hud-library-grid") as HTMLElement;
    grid.addEventListener("click", (event) => {
      const btn = (event.target as HTMLElement).closest<HTMLButtonElement>(".hud-thumb[data-id]");
      if (!btn) return;
      if (sharing) {
        setPicked(btn.dataset.id!, !picked.has(btn.dataset.id!));
        return;
      }
      const stamp = catalog.stamps.find((item) => item.id === btn.dataset.id);
      if (stamp) pickStamp(stamp);
    });
    setupDragToToggle(grid, {
      itemSelector: ".hud-thumb[data-id]",
      getKey: (el) => (sharing ? el.dataset.id ?? null : null),
      getValue: (id) => picked.has(id),
      setValue: (id, value) => setPicked(id, value),
    });
  }

  /** The stamp the lists panel shows, which trails the selection while the next one loads. */
  let shownId = "";
  /** The stamp the block filter was typed for; the next one starts with all its blocks. */
  let filteredId = "";
  let waitedFor = "";
  let pendingTimer = 0;

  /** The stamp whose settings came last: the one in the 3D view. */
  let arrivedId = "";

  function renderMaterials(): void {
    const panel = root.querySelector("#hud-materials") as HTMLElement;
    const stamp = selectedStamp();
    const list = root.querySelector("#hud-materials-list") as HTMLElement;
    if (!stamp) {
      panel.hidden = true;
      shownId = "";
      return;
    }
    if (!materialRequests.has(stamp.id)) {
      void loadMaterials(stamp).then(() => {
        // One that could not be read is asked for again the next time something is drawn, not over and over.
        if (state.selectedId === stamp.id && materialsLoaded.has(stamp.id)) renderMaterials();
      });
    }
    // Keep the last stamp's lists up until this one has its materials and settings (read from the
    // schematic as the 3D view swaps), so the panel changes once instead of blinking through each step.
    // A stamp opened before still has its settings of then: drawing with those now would only be done again.
    const ready = (materialsLoaded.has(stamp.id) && stamp.settings !== undefined && arrivedId === stamp.id) || waitedFor === stamp.id;
    if (!ready && shownId && shownId !== stamp.id) {
      panel.classList.add("pending");
      clearTimeout(pendingTimer);
      pendingTimer = window.setTimeout(() => {
        waitedFor = stamp.id;
        if (state.selectedId === stamp.id) renderMaterials();
      }, PANEL_WAIT_MS);
      return;
    }
    clearTimeout(pendingTimer);
    panel.classList.remove("pending");
    shownId = stamp.id;
    askGame();
    if (filteredId !== shownId) {
      blockFilter.clear();
      gameMenu.close();
    }
    filteredId = shownId;
    showPanel(panel);
    title.show(stamp);
    showDescription(stamp);
    showTags(stamp, state.tags);
    const copies = buildsOf(stamp);
    const total = shownMaterials(stamp).reduce((sum, row) => sum + (row.count || 0), 0);
    root.querySelector("#hud-block-count")!.textContent = `${total}`;
    placeDesign();
    paintKeepButton(root.querySelector("#hud-keep")!, keptIn(stamp.id));
    const credit = root.querySelector("#hud-materials-credit") as HTMLElement;
    const by = stamp.author ? `By ${esc(stamp.author)}` : "";
    const from = stamp.source && /^https?:\/\//.test(stamp.source)
      ? `<a href="${esc(stamp.source)}" target="_blank" rel="noopener noreferrer">source</a>`
      : stamp.source ? esc(stamp.source) : "";
    credit.innerHTML = [by, from].filter(Boolean).join(" · ");
    credit.hidden = !by && !from;
    const facts = root.querySelector("#hud-facts") as HTMLElement;
    facts.innerHTML = factsHtml(stamp);
    facts.hidden = !stamp.facts?.length;
    const holding = collectionsHolding(collections, stamp.id);
    const inLine = root.querySelector("#hud-in-collections") as HTMLElement;
    inLine.innerHTML = holding.length
      ? `In ${holding.map((item) => `<button type="button" class="link" data-open-tab="${esc(collectionTab(item.id))}" title="Open this collection">${esc(item.name)}</button>`).join(", ")}`
      : "";
    inLine.hidden = !holding.length;
    const materialRow = (row: ListRow) => {
      const iconHtml = listIconHtml(row.id);
      const hover = row.id === hoveredItemId ? " hovered" : "";
      const done = isDone(stamp, tick("m", row.id)) ? " done" : "";
      const count = row.count * copies;
      const size = row.noItem ? 1 : stackSize(row.id);
      const stacks = stackText(count, size);
      const stackHtml = stacks ? `<small class="stacks">${stacks}</small>` : "";
      const free = !row.role ? "" : row.free === row.count ? "Any solid block works" : `${row.free * copies} can be any solid block`;
      const freeHtml = row.role ? `<small class="free" title="${esc(ROLE_HINTS[row.role])}">${free}</small>` : "";
      return `<li class="${hover}${done}${swapClass(row.id)}" data-item="${esc(row.id)}" data-find="${esc(`${row.name} ${row.id}`)}">${iconHtml}${stackPillHtml(count, size)}<span class="count">${count}</span><span class="item-name">${esc(row.name)}${stackHtml}${freeHtml}${wasHtml(row.id)}</span>${undoHtml(row.id)}<span class="tick" aria-hidden="true"></span>${swapIcon}</li>`;
    };
    const raw = rawOf(stamp);
    const rows = raw
      ? sortRows(raw.rows, listSort, (row) => isDone(stamp, tick("r", row.id))).map((row) => rawRowHtml(stamp, row))
      : sortRows(toGather(stamp), listSort, (row) => isDone(stamp, tick("m", row.id))).map(materialRow);
    list.innerHTML = rows.join("") || "<li>No materials</li>";
    renderGathering(raw);
    renderVisibility(stamp);
    renderSettings(stamp);
    renderListTools(stamp);
    paintMaterialIcons();
    applyMaterialHover();
    paintNameLine();
  }

  /** What to gather for the open stamp, when the List shows that. */
  function rawOf(stamp: Stamp): { rows: ListedRaw[]; fuel: number; cut: boolean } | null {
    if (!gatherRaw || !recipes) return null;
    const copies = buildsOf(stamp);
    const blocks = toGather(stamp).filter((row) => !row.noItem).map(({ id, count }) => ({ id, count: count * copies }));
    const raw = rawResources(blocks, recipes);
    return { ...raw, rows: raw.rows.map((row) => ({ ...row, name: titleCaseId(row.id) })) };
  }

  function rawRowHtml(stamp: Stamp, { id, name, count, into }: ListedRaw): string {
    const size = stackSize(id);
    const stacks = stackText(count, size);
    const uses = into.map((block) => titleCaseId(block));
    const few = uses.length > INTO_SHOWN ? `${uses.slice(0, INTO_SHOWN).join(", ")} and ${uses.length - INTO_SHOWN} more` : uses.join(", ");
    return `<li class="${isDone(stamp, tick("r", id)) ? "done" : ""}" data-raw="${esc(id)}" data-find="${esc([name, id, ...uses].join(" "))}">${listIconHtml(id)}${stackPillHtml(count, size)}<span class="count">${count}</span><span class="item-name">${esc(name)}${stacks ? `<small class="stacks">${stacks}</small>` : ""}${few ? `<small class="free">For ${esc(few)}</small>` : ""}</span><span class="tick" aria-hidden="true"></span></li>`;
  }

  /** The switch between blocks and raw resources, and what the raw counts leave out. */
  function renderGathering(raw: ReturnType<typeof rawOf>): void {
    const head = root.querySelector("#hud-list-head") as HTMLElement;
    head.querySelector<HTMLElement>(".gather-as")!.hidden = !recipes;
    head.querySelector<HTMLElement>(".hud-slices-title")!.hidden = Boolean(recipes);
    head.querySelectorAll<HTMLButtonElement>("[data-gather]").forEach((button) => button.setAttribute("aria-pressed", String((button.dataset.gather === "raw") === Boolean(raw))));
    head.querySelector<HTMLElement>("[data-swap-mode]")!.hidden = Boolean(raw);
    const box = head.querySelector<HTMLInputElement>(".block-filter")!;
    box.placeholder = box.ariaLabel = raw ? "Filter resources" : "Filter blocks";
    box.title = raw ? "Finds what something is for, too: fence shows the logs for the fences" : "";
    const note = head.querySelector<HTMLElement>(".gather-note")!;
    note.textContent = [
      raw?.fuel ? `Smelting takes ${raw.fuel} more coal.` : "",
      raw?.cut ? "Counted with a stonecutter, which wastes the least." : "",
    ].filter(Boolean).join(" ");
    note.hidden = !note.textContent;
  }

  function setGatherRaw(on: boolean): void {
    gatherRaw = on;
    if (on && swapMode) setSwapMode(false);
    try {
      localStorage.setItem(GATHER_RAW_KEY, on ? "1" : "");
    } catch {
      /* keeps it for this visit */
    }
    renderMaterials();
    (root.querySelector("#hud-materials-list") as HTMLElement).scrollTop = 0;
  }

  /** The build's own blocks behind a row of the open lists. */
  function swapSources(id: string): SwapInfo["sources"] {
    return swapInfo?.stampId === shownId ? rowSources(swapInfo.sources, id) : [];
  }
  const swappedIn = (id: string) => swapSources(id).filter((item) => item.id !== id && (item.shown.id === id || item.alsoShown?.includes(id)));
  const swapClass = (id: string) => (swapMode && !swapSources(id).length ? " fixed" : "");
  const swapIcon = `<span class="swap-icon">${icon("swap", 18)}</span>`;

  /** What a swapped row was built as. */
  function wasHtml(id: string): string {
    const was = swappedIn(id).map((item) => esc(item.name)).join(", ");
    return was ? `<small class="was">was ${was}</small>` : "";
  }

  function undoHtml(id: string): string {
    return swapMode && swappedIn(id).length ? `<button type="button" class="swap-undo" data-swap-undo="${esc(id)}" title="Show the block this was built with">Undo</button>` : "";
  }

  function setSwapMode(on: boolean): void {
    swapMode = on;
    if (on && gatherRaw && currentListView() === "shopping") setGatherRaw(false);
    if (!on) swapPicker.close();
    listsPanel.classList.toggle("swapping", on);
    root.querySelectorAll("[data-swap-mode]").forEach((button) => button.setAttribute("aria-pressed", String(on)));
    if (on) {
      if (listsPanel.classList.contains("collapsed")) listsPanel.querySelector<HTMLButtonElement>(".panel-fold")?.click();
      if (currentListView() === "settings" || PLAN_TABS.includes(currentListView())) setListView("visibility");
    }
    renderMaterials();
  }

  function itemIconHtml(itemId: string): string {
    return itemAtlas && itemAtlas.icons[itemId]
      ? `<canvas class="item-icon" data-item-icon="${esc(itemId)}" width="${ITEM_ICON_DISPLAY}" height="${ITEM_ICON_DISPLAY}"></canvas>`
      : `<span class="item-icon item-icon-missing"></span>`;
  }

  const listIconHtml = (itemId: string): string => pictured(itemId, itemIconHtml(itemId));

  /** Every kind of block in the build with an eye for shown; clicking hides or shows them all. */
  function renderVisibility(stamp: Stamp): void {
    const list = root.querySelector("#hud-visible-list") as HTMLElement;
    const kinds = new Set((stamp.blockKinds ?? []).map((row) => row.id));
    list.innerHTML = listRows(stamp)
      .filter((row) => kinds.has(row.id))
      .map(({ id, name, count }) =>
        `<li class="${swapClass(id)}" data-block="${esc(id)}" role="checkbox" tabindex="0" aria-label="${esc(name)}">${listIconHtml(id)}<span class="count">${count}</span><span class="item-name">${esc(name)}${wasHtml(id)}</span>${undoHtml(id)}${swapIcon}<span class="eye">${icon("eye", 18)}${icon("eyeOff", 18)}</span></li>`)
      .join("");
    blockFilter.apply();
    syncVisibility();
  }

  /** Visibility and Design share one layout; the List has its own. */
  const inList = (el: Element) => Boolean(el.closest("#hud-list"));

  function setBlocksLayout(layout: string, forList: boolean): void {
    root.querySelectorAll("#hud-visible-list, #hud-design-blocks, #hud-materials-list").forEach((list) => {
      if (inList(list) === forList) list.classList.toggle("gallery", layout === "gallery");
    });
    root.querySelectorAll<HTMLButtonElement>("[data-blocks-layout]").forEach((btn) => {
      if (inList(btn) === forList) btn.setAttribute("aria-pressed", String(btn.dataset.blocksLayout === layout));
    });
  }

  function storedBlocksLayout(key: string): string {
    try {
      return localStorage.getItem(key) === "gallery" ? "gallery" : "list";
    } catch {
      return "list";
    }
  }

  function changeBlock(id: string, alone: boolean): void {
    if (alone) filter.solo(id);
    else filter.set(id, !filter.shown(id));
    onChange();
  }

  /** Mark rows shown or hidden in place, so the list keeps its scroll and focus. */
  function syncVisibility(): void {
    const stamp = catalog.stamps.find((item) => item.id === shownId);
    const kinds = stamp?.blockKinds ?? [];
    root.querySelectorAll<HTMLElement>("#hud-visible-list li[data-block]").forEach((row) => {
      const shown = filter.shown(row.dataset.block!);
      row.classList.toggle("off", !shown);
      if (swapMode) row.removeAttribute("aria-checked");
      else row.setAttribute("aria-checked", String(shown));
      row.setAttribute("role", swapMode ? "button" : "checkbox");
    });
    const here = kinds.filter((row) => !filter.shown(row.id)).length;
    const elsewhere = filter.hidden().filter((id) => !kinds.some((row) => row.id === id));
    const only = filter.only();
    const names = (ids: string[]) => ids.map((id) => titleCaseId(id)).join(", ");
    const note = root.querySelector("#hud-hidden-elsewhere") as HTMLElement;
    note.textContent = only
      ? `Showing only: ${names(only) || "nothing"}`
      : elsewhere.length ? `Also hidden, not in this build: ${names(elsewhere)}` : "";
    note.hidden = !note.textContent;
    (root.querySelector("#hud-blocks-all") as HTMLButtonElement).disabled = !filter.active();
    const off = here + hiddenLayers;
    const tab = root.querySelector<HTMLButtonElement>('[data-list="visibility"]')!;
    const badge = tab.querySelector<HTMLElement>(".tab-off")!;
    badge.textContent = String(off);
    badge.hidden = !off;
    tab.setAttribute("aria-label", off ? `Visibility, ${off} hidden` : "Visibility");
    tab.title = off
      ? `${hiddenLayers} layers and ${here} kinds of block hidden; 0 shows everything (L switches tabs)`
      : "Hide layers or kinds of block in the 3D view (L switches tabs)";
  }

  /** "Block: detail" as the block's name over its setting. */
  function settingName(label: string): string {
    const cut = label.indexOf(": ");
    if (cut < 0) return `<span class="item-name">${esc(label)}</span>`;
    return `<span class="item-name setting-name"><b>${esc(label.slice(0, cut))}</b><small>${esc(label.slice(cut + 2))}</small></span>`;
  }

  /** Hand settings counted from the schematic, then the stamp's setup steps. */
  function renderSettings(stamp: Stamp): void {
    const list = root.querySelector("#hud-settings-list") as HTMLElement;
    if (steps.typing(stamp.id)) return;
    steps.cancel();
    const setup = stamp.setup ?? [];
    const settings = stamp.settings ?? [];
    const blocks = settings.reduce((sum, row) => sum + row.count, 0);
    const setTab = root.querySelector<HTMLButtonElement>('[data-list="settings"]')!;
    const nothing = !setup.length && !settings.length;
    const inSteps = stamp.steps ?? 0;
    setTab.title = nothing && inSteps
      ? `Build it yourself in ${inSteps} steps (. starts, L switches tabs)`
      : nothing
      ? "How each block is set: which way it faces, open or closed, what it holds (L switches tabs)"
      : `${blocks} blocks to set up after placing (repeater delays, open trapdoors, items in hoppers), ${setup.length} steps before it works (L switches tabs)`;
    applyListView();
    const html =
      settings
        .map((row) => {
          const done = isDone(stamp, `s:${row.label}`) ? " done" : "";
          return `<li class="setting${done}" data-setting="${esc(row.label)}" data-key="${esc(row.label)}" title="Click to tick off">${listIconHtml(row.itemId)}<span class="count">${row.count * buildsOf(stamp)}</span>${settingName(row.label)}<span class="tick" aria-hidden="true"></span></li>`;
        })
        .join("") +
      (nothing && stamp.settings && !inSteps ? `<li class="meta">Nothing to set by hand in this build.</li>` : "") +
      (materialsLoaded.has(stamp.id) ? stepsHtml(setup) : "");
    const draw = () => (list.innerHTML = html);
    if (list.dataset.stamp === stamp.id) redraw(list, draw);
    else draw();
    list.dataset.stamp = stamp.id;
  }

  /** How many to build, and how much of the open list is ticked off. */
  function renderListTools(stamp: Stamp): void {
    const tools = root.querySelector("#hud-list-tools") as HTMLElement;
    const view = currentListView();
    tools.hidden = view === "visibility" || view === "design" || PLAN_TABS.includes(view) || (view === "settings" && !stamp.settings?.length);
    if (tools.hidden) return;
    const keys = view === "shopping"
      ? rawOf(stamp)?.rows.map((row) => tick("r", row.id)) ?? toGather(stamp).map((row) => tick("m", row.id))
      : (stamp.settings || []).map((row) => `s:${row.label}`);
    const done = keys.filter((key) => isDone(stamp, key)).length;
    const copies = buildsOf(stamp);
    tools.innerHTML = `
      <span class="builds-label" id="hud-builds-label">How many to build</span>
      <span class="builds" role="group" aria-labelledby="hud-builds-label" title="The counts below are for this many copies">
        <button type="button" data-builds="-1" aria-label="One fewer build" ${copies <= 1 ? "disabled" : ""}>−</button>
        <b aria-live="polite">${copies}</b>
        <button type="button" data-builds="1" aria-label="One more build">+</button>
      </span>
      <span class="ticked">${done} of ${keys.length} ${view === "shopping" ? "gathered" : "set"}</span>
      ${done ? `<button type="button" class="link" data-clear>Clear ticks</button>` : ""}`;
  }

  function toggleDone(key: string): void {
    const stamp = selectedStamp();
    if (!stamp) return;
    const list = gathered[stamp.id] ?? [];
    gathered[stamp.id] = list.includes(key) ? list.filter((k) => k !== key) : [...list, key];
    if (!gathered[stamp.id].length) delete gathered[stamp.id];
    writeMap(GATHERED_KEY, gathered);
    renderMaterials();
  }

  function paintMaterialIcons(within: ParentNode = root): void {
    const atlas = itemAtlas;
    const sheet = itemSheet;
    if (!atlas || !sheet) return;
    const size = window.devicePixelRatio || 1;
    within.querySelectorAll<HTMLCanvasElement>("canvas[data-item-icon]").forEach((canvas) => {
      const itemId = canvas.dataset.itemIcon;
      if (!itemId) return;
      // The list of a tab that is not open is painted when its tab is opened.
      if (canvas.closest<HTMLElement>(LATER_PANES)?.hidden) return;
      // A list that did not change keeps its pictures: only what is new, or shows another item, is painted.
      const has = paintedIcons.get(canvas);
      if (has && has.sheet === sheet && has.itemId === itemId && has.size === size) return;
      if (paintItemIcon(canvas, sheet, atlas, itemId)) paintedIcons.set(canvas, { sheet, itemId, size });
    });
  }
  /** The tabs' own lists, which `applyListView` shows and hides, and paints as it shows them. */
  const LATER_PANES = "#hud-visibility, #hud-list, #hud-settings-list, #hud-design, #hud-rooms, #hud-furnish";
  const paintedIcons = new WeakMap<HTMLCanvasElement, { sheet: HTMLImageElement; itemId: string; size: number }>();

  const currentListView = (): ListView => listView;

  let reportedView: ListView | null = null;

  function applyListView(): void {
    const view = currentListView();
    if (view !== reportedView) {
      reportedView = view;
      queueMicrotask(() => onListView(view));
    }
    root.querySelectorAll<HTMLButtonElement>("[data-list]").forEach((tab) => {
      const on = tab.dataset.list === view;
      tab.classList.toggle("active", on);
      tab.setAttribute("aria-selected", String(on));
    });
    const scope = root.querySelector("#hud-floor-scope") as HTMLElement;
    scope.hidden = !floorName || !FLOOR_TABS.includes(view);
    scope.querySelectorAll<HTMLButtonElement>("[data-scope]").forEach((button) => button.setAttribute("aria-pressed", String((button.dataset.scope === "floor") === floorOnly)));
    root.querySelector<HTMLElement>("#hud-plans")!.hidden = view !== "rooms" && view !== "furnish";
    for (const [pane, own] of [["#hud-visibility", "visibility"], ["#hud-list", "shopping"], ["#hud-steps", "settings"], ["#hud-settings-list", "settings"], ["#hud-design", "design"], ["#hud-rooms", "rooms"], ["#hud-furnish", "furnish"]]) {
      const element = root.querySelector(pane) as HTMLElement;
      const comes = element.hidden && view === own;
      element.hidden = view !== own;
      if (comes) fadeIn(element);
    }
    paintMaterialIcons();
    comeAndGo("#hud-info", view === "settings" && Boolean(selectedStamp()));
    paintNameLine();
    placeDesign();
  }

  /** The block shown in 3D or described, and whether it is selected. */
  let named = { name: "", held: false };
  /** Whether the view is a plan with rooms, which are what a click there chooses. */
  let roomsShown = false;
  /** The row under the pointer or the keyboard, which goes first. */
  let namedRow: HTMLElement | null = null;

  /** The foot of the panel names a block and says how many there are, as pictures have no names. */
  function paintNameLine(): void {
    const line = root.querySelector("#hud-block-name") as HTMLElement;
    // Drawn again under the pointer, it is another element.
    if (namedRow && !namedRow.isConnected) namedRow = listsPanel.querySelector(`:is(${NAMED_ROWS}):hover`);
    const row = namedRow;
    const text = (selector: string) => row?.querySelector(selector)?.textContent ?? "";
    const stamp = selectedStamp();
    const shown = !row && stamp ? (floorList ? toGather(stamp) : listRows(stamp)).find(({ name }) => name === named.name) : undefined;
    const name = row ? row.querySelector(".item-name")?.firstChild?.textContent ?? "" : named.name;
    const count = row ? text(".count") : shown ? String(shown.count * (currentListView() === "shopping" ? buildsOf(stamp!) : 1)) : "";
    const more = row ? (row.classList.contains("fixed") ? "can't be swapped" : text(".free")) : named.held ? "selected" : "";
    line.innerHTML = name
      ? `<b>${esc(name)}</b>${count ? ` <span>${esc(count)}</span>` : ""}${more ? ` · ${esc(more)}` : ""}`
      : roomsShown ? `${TOUCH ? "Tap" : "Click"} a room to choose it` : `${TOUCH ? "Tap" : "Point at"} a block to see its name`;
    line.title = !row && named.held ? "Right-click, or click empty space, to let go" : "";
  }

  function nameRow(row: HTMLElement | null): void {
    if (row === namedRow) return;
    namedRow = row;
    paintNameLine();
  }

  /** Panels that belong to a tab grow in and shrink away, and the ones around them follow. */
  function comeAndGo(selector: string, on: boolean): void {
    const panel = root.querySelector(selector) as HTMLElement;
    if (on) showPanel(panel);
    else hidePanel(panel);
  }

  /** Whether the open stamp has a block that takes a texture. */
  let texturable = false;

  /** Designing takes both columns: palettes under the stamps, and what is mixed under the block being textured. */
  function placeDesign(): void {
    const on = currentListView() === "design" && texturable;
    comeAndGo("#hud-mix", on);
    const stamp = selectedStamp();
    const palettes = stamp ? shapes.palettesOf(stamp) : [];
    showBuildPalettes(stamp, palettes);
    const panel = root.querySelector("#hud-palettes") as HTMLElement;
    const picks = panel.querySelector(".design-picks") as HTMLElement;
    const shown = (on || (currentListView() === "design" && palettes.length > 1)) && !sharing;
    // What is in the panel sets the height it grows to, and stays in it while it goes.
    if (shown && picks.hidden === on) {
      const from = panel.hidden ? null : panel.getBoundingClientRect().height;
      picks.hidden = !on;
      if (from !== null) animateResize(panel, from);
    }
    comeAndGo("#hud-palettes", shown);
  }

  let planTabs: HTMLElement[] = [];

  /** Put the tabs in this mode's order; they glide to their places. */
  function orderTabs(): void {
    const bar = root.querySelector(".list-tabs") as HTMLElement;
    const tabs = [...bar.querySelectorAll<HTMLElement>("[data-list]")];
    const from = new Map(tabs.map((tab) => [tab, tab.offsetLeft]));
    for (const tab of planTabs) {
      if (!TABS[mode].includes(tab.dataset.list as ListView)) tab.remove();
      else if (!tabs.includes(tab)) tabs.push(tab);
    }
    const focused = tabs.find((tab) => tab === document.activeElement);
    bar.append(...TABS[mode].map((view) => tabs.find((tab) => tab.dataset.list === view)!));
    focused?.focus({ preventScroll: true });
    if (reducedMotion()) return;
    for (const tab of tabs) {
      const by = from.get(tab)! - tab.offsetLeft;
      if (!from.has(tab)) fadeIn(tab);
      else if (by) tab.animate([{ transform: `translateX(${by}px)` }, { transform: "none" }], { duration: 260, easing: EASE });
    }
  }

  function setListView(view: ListView): void {
    swapPicker.close();
    listView = view;
    if (swapMode && (view === "settings" || view === "design" || PLAN_TABS.includes(view) || (view === "shopping" && gatherRaw))) setSwapMode(false);
    applyListView();
    const stamp = selectedStamp();
    if (stamp) renderListTools(stamp);
    applyMaterialHover();
  }

  /** Mark the rows of the block shown; `reveal` scrolls to them, only when it changes, so redrawing never moves the list. */
  function applyMaterialHover(reveal = false): void {
    root.querySelectorAll("#hud-visible-list li.hovered, #hud-design-blocks li.hovered, #hud-materials-list li.hovered, #hud-settings-list li.hovered").forEach((row) => row.classList.remove("hovered"));
    const marks = [
      hoveredItemId && root.querySelector<HTMLElement>(`#hud-visible-list li[data-block="${CSS.escape(hoveredItemId)}"]`),
      hoveredItemId && root.querySelector<HTMLElement>(`#hud-design-blocks li[data-shown="${CSS.escape(hoveredItemId)}"]`),
      hoveredItemId && root.querySelector<HTMLElement>(`#hud-materials-list li[data-item="${CSS.escape(hoveredItemId)}"]`),
      ...hoveredSettings.map((label) => root.querySelector<HTMLElement>(`#hud-settings-list li[data-setting="${CSS.escape(label)}"]`)),
    ];
    for (const row of marks) {
      if (!row) continue;
      row.classList.add("hovered");
      // Design keeps still: the block being textured stays in sight while the mouse crosses the build.
      if (reveal && row.offsetParent && !row.dataset.designBlock) row.scrollIntoView({ block: "nearest" });
    }
  }

  /** Share mode: cards flip over to show each stamp's licence, and clicks pick instead of open. */
  /** The cards show their share side; stays on for a moment after closing, while they turn back. */
  let sharing = false;
  /** Whether Share was last asked to be open. */
  let shareOpen = false;
  let shareClosing = 0;
  let packing = false;
  const picked = new Set<string>();
  const libraryPanel = () => root.querySelector(".hud-library") as HTMLElement;

  function shareTileHtml(stamp: Stamp, src: string): string {
    const lic = licenceOf(stamp.src, catalog.sources);
    const on = picked.has(stamp.id) ? " picked" : "";
    const badge = (text: string) => `<span class="lic lic-${lic.kind}" title="${esc(lic.title)}">${esc(text)}</span>`;
    const tip = esc(`${stamp.name} · ${lic.short}`);
    const pic = `<img class="${outlineOf(stamp)}" ${imgSrc(src)} alt="" decoding="async" draggable="false">`;
    const pickBox = `<span class="pick-box" aria-hidden="true"></span>`;
    if (state.layout === "list") {
      const name = `<span class="hud-row-name">${esc(stamp.name)}</span>`;
      const front = `<span class="face front">${pic}<span class="hud-row-text">${name}${rowFactsHtml(stamp, 1)}</span></span>`;
      const back = `<span class="face back"><span class="share-pic">${pic}${pickBox}</span><span class="hud-row-text">${name}<span class="hud-row-detail">${badge(lic.short)}</span></span></span>`;
      return `<button type="button" class="hud-thumb hud-row share-row flip${on}" data-id="${esc(stamp.id)}"${backdropAttrs(stamp)} title="${tip}" aria-pressed="${!!on}">${front}${back}</button>`;
    }
    return `<button type="button" class="hud-thumb flip${on}" data-id="${esc(stamp.id)}"${backdropAttrs(stamp)} title="${tip}" aria-pressed="${!!on}"><span class="face front">${pic}</span><span class="face back">${pic}${badge(lic.tiny)}${pickBox}</span></button>`;
  }

  function setPicked(id: string, value: boolean, refresh = true): void {
    if (value) picked.add(id);
    else picked.delete(id);
    if (!refresh) return;
    const tile = root.querySelector<HTMLElement>(`#hud-library-grid .hud-thumb[data-id="${CSS.escape(id)}"]`);
    tile?.classList.toggle("picked", value);
    tile?.setAttribute("aria-pressed", String(value));
    renderShareBar();
  }

  /** After many picks at once: redraw the visible tiles, and the bar. */
  function afterPicking(): void {
    renderNav();
    libraryGrid().refresh();
    renderShareBar();
  }

  function renderShareBar(): void {
    if (!sharing) return;
    const chosen = catalog.stamps.filter((stamp) => picked.has(stamp.id));
    (root.querySelector("#hud-share-count") as HTMLElement).textContent = packing
      ? (root.querySelector("#hud-share-count") as HTMLElement).textContent
      : chosen.length ? `${chosen.length.toLocaleString("en-US")} picked` : "";
    const mix = licenceMix(chosen.map((stamp) => stamp.src), catalog.sources);
    (root.querySelector("#hud-share-mix") as HTMLElement).innerHTML = [...mix]
      .map(([name, count]) => `<span>${count} ${esc(name)}</span>`)
      .join("");
    const here = gridStamps;
    const all = root.querySelector("#hud-share-all") as HTMLButtonElement;
    const allPicked = here.length > 0 && here.every((stamp) => picked.has(stamp.id));
    all.hidden = !here.length;
    all.textContent = allPicked ? `Unpick these ${here.length}` : `Pick all ${here.length} here`;
    (root.querySelector("#hud-share-go") as HTMLButtonElement).disabled = !chosen.length || packing;
    showShareBar(true);
    book?.refreshShare();
  }

  /** Swap the bottom row between the Share button and the pick bar, growing one in as the other folds away. */
  function showShareBar(on: boolean): void {
    const bar = root.querySelector("#hud-share-bar") as HTMLElement;
    const foot = root.querySelector("#hud-library-foot") as HTMLElement;
    if (on) {
      hidePanel(foot);
      showPanel(bar);
    } else {
      hidePanel(bar);
      showPanel(foot);
    }
  }

  /** `first` is picked to start with. */
  function setSharing(on: boolean, first = state.selectedId): void {
    if (on === shareOpen) return;
    shareOpen = on;
    clearTimeout(shareClosing);
    const toggle = root.querySelector("#hud-share-toggle") as HTMLButtonElement;
    toggle.setAttribute("aria-pressed", String(on));
    if (on) {
      sharing = true;
      placeDesign();
      if (first) picked.add(first);
      renderShareBar();
      const index = state.selectedId ? gridStamps.findIndex((stamp) => stamp.id === state.selectedId) : -1;
      if (index >= 0) {
        libraryGrid().reveal(index);
        root.querySelector(`#hud-library-grid .hud-thumb[data-id="${CSS.escape(state.selectedId)}"]`)?.scrollIntoView({ block: "center" });
      } else libraryGrid().refresh();
      renderNav();
      // Next frame, so the freshly drawn cards turn over instead of appearing flipped.
      requestAnimationFrame(() => requestAnimationFrame(() => libraryPanel().classList.toggle("sharing", shareOpen)));
      return;
    }
    picked.clear();
    libraryPanel().classList.remove("sharing");
    showShareBar(false);
    book?.refreshShare();
    shareClosing = window.setTimeout(() => {
      sharing = false;
      placeDesign();
      libraryGrid().refresh();
      renderNav();
      renderShareBar();
    }, 450);
  }

  async function sharePack(): Promise<void> {
    const chosen = catalog.stamps.filter((stamp) => picked.has(stamp.id));
    if (!chosen.length || packing) return;
    packing = true;
    const count = root.querySelector("#hud-share-count") as HTMLElement;
    renderShareBar();
    try {
      const blob = await buildPack(chosen, catalog.sources, (done, total) => {
        count.textContent = `Packing ${done} of ${total}…`;
        book?.refreshShare();
      });
      download(blob, `stamp-pack-${new Date().toISOString().slice(0, 10)}-${chosen.length}.zip`);
      packing = false;
      setSharing(false);
    } catch (error) {
      console.error(error);
      packing = false;
      renderShareBar();
      count.textContent = "Could not build the pack";
      book?.refreshShare();
    }
  }

  function render(): void {
    renderNav();
    renderLibrary();
    renderBlockFilter();
    if (sharing) renderShareBar();
    renderMaterials();
    startPage.show(!state.selectedId);
    save();
    book?.refresh();
    keepIn?.refresh();
    tagEditor?.refresh();
    repaintBackdrops();
    backdropPicker?.refresh();
  }

  /** Stamps in the place and with the blocks and tags chosen, ignoring the typed search; undefined is every stamp. */
  function scopeIds(words = ""): Set<string> | undefined {
    if (!filtered() && !words) return undefined;
    return new Set(filterStamps(catalog.stamps, group(), words, state.favorites, filterOptions()).map((stamp) => stamp.id));
  }

  const blockName = (id: string) => blockIndex?.names.get(id) ?? id.replace(/^minecraft:/, "").replaceAll("_", " ");

  /** Every block matching the search, kept until the search or what it looks in changes. */
  let ideas: { key: string; found: BlockSuggestion[] } = { key: "", found: [] };
  /** The search whose blocks are all shown, not only the first few. */
  let allIdeasFor = "";
  function blockIdeas(q: string, words = "", least = 2): BlockSuggestion[] {
    if (q.length < least) return [];
    needBlocks();
    if (!blockIndex) return [];
    const key = JSON.stringify([q, words, state.blocks, state.tags, state.tags.filter(isGroup).map(membersOf)]);
    // As many as there will be cards: a build's palettes share one, except where each is shown on its own.
    const buildOf = grouped() ? (id: string) => byId.get(id)?.shape ?? id : undefined;
    if (ideas.key !== key) ideas = { key, found: suggestBlocks(blockIndex, q, Infinity, scopeIds(words), state.blocks, buildOf, least) };
    return ideas.found;
  }

  /** The tags answering to `tag:`, the closest name first; without a name the ones on most builds here. */
  function tagIdeas(q: string, words: string): TagCount[] {
    const here = filtered() || words ? inScope(words) : catalog.stamps;
    const buildOf = grouped() ? (stamp: Stamp) => stamp.shape ?? stamp.id : (stamp: Stamp) => stamp.id;
    const mine = groups().filter(({ low }) => low.includes(q.toLowerCase())).map(({ key }) => {
      const ids = new Set(membersOf(key));
      const count = new Set(here.filter(({ id }) => ids.has(id)).map(({ id }) => id)).size;
      return { tag: key, count: count > 1 ? count : ids.size };
    });
    return [...mine.filter(({ count }) => count), ...commonTags(here, catalog.stamps, q, Infinity, buildOf, state.tags)]
      .filter(({ tag }) => !state.tags.includes(tag))
      .sort((a, b) => (q ? nameRank(tagName(a.tag), q) - nameRank(tagName(b.tag), q) : 0));
  }

  /** The suggestions for the term being typed, as they were last drawn, and which of them Enter takes. */
  let ideasShown: Term[] = [];
  let atIdea = 0;

  /** Choose a tag or block for the term being typed; the other words stay in the box. */
  function takeIdea({ kind, text }: Term): void {
    const { words, terms, open } = typed();
    setSearch(writeSearch(words, terms.filter((term) => term !== open)));
    if (kind === "tag") state.tags = [...state.tags, text];
    else state.blocks = [...state.blocks, text];
    // Next to alone here: look everywhere, as a click on a tag does.
    if (kind === "tag" && shapes.count(inScope(words)) < 2) {
      dropFilters();
      setSearch("");
      state.tags = [text];
    }
    atIdea = 0;
    render();
    scroller().scrollTop = 0;
  }

  /** A key pressed in a search box: the arrows go through the suggestions for a term and Enter takes one. */
  function onSearchKey(key: string): boolean {
    if (!typed().open || !ideasShown.length) return false;
    if (key === "Enter") {
      takeIdea(ideasShown[Math.min(atIdea, ideasShown.length - 1)]);
      return true;
    }
    if (key !== "ArrowDown" && key !== "ArrowUp") return false;
    atIdea = (atIdea + (key === "ArrowDown" ? 1 : ideasShown.length - 1)) % ideasShown.length;
    renderBlockFilter();
    book?.refresh();
    for (const idea of document.querySelectorAll(".block-idea.now")) idea.scrollIntoView({ block: "nearest" });
    return true;
  }

  /** The chips of the tags and blocks chosen, then the first blocks matching the search to add; "" when there are neither. */
  function blockFilterHtml(few = FEW_IDEAS): string {
    const chips = state.blocks.map(
      (id) =>
        `<button type="button" class="block-chip on" data-unblock="${esc(id)}" title="Stop filtering by ${esc(blockName(id))}">${listIconHtml(id)}<span>${esc(blockName(id))}</span><span class="x" aria-hidden="true">×</span></button>`,
    );
    const tagChips = state.tags.map(
      (tag) => `<button type="button" class="block-chip tag-chip on" data-untag="${esc(tag)}" title="Stop showing only stamps tagged ${esc(tagName(tag))}"><span>${esc(tagName(tag))}</span><span class="x" aria-hidden="true">×</span></button>`,
    );
    const group = (name: string, some: string[]) => (some.length ? `<span class="block-chips-label">${name}</span>${some.join("")}` : "");
    const { words, open } = typed();
    const whole = state.search.trim();
    const tags = open?.kind === "tag" ? tagIdeas(open.text, words) : [];
    const found = !open ? blockIdeas(words) : open.kind === "has" ? blockIdeas(open.text, words, 0) : [];
    if (allIdeasFor !== whole) allIdeasFor = "";
    const all = Boolean(whole) && allIdeasFor === whole;
    const noun = grouped() ? "build" : "stamp";
    const shown = found.slice(0, all ? undefined : few);
    const shownTags = tags.slice(0, all ? undefined : FEW_TAGS);
    ideasShown = open ? [...shownTags.map(({ tag }): Term => ({ kind: "tag", text: tag })), ...shown.map(({ id }): Term => ({ kind: "has", text: id }))] : [];
    const now = Math.min(atIdea, ideasShown.length - 1);
    const users = (count: number) => `${count.toLocaleString("en-US")} ${noun}${count === 1 ? "" : "s"}`;
    const addTags = shownTags.map(
      ({ tag, count }, at) => `<button type="button" class="block-idea tag-idea${at === now ? " now" : ""}" data-take-tag="${esc(tag)}" title="Show only the ${esc(users(count))} tagged ${esc(tagName(tag))}"><b>${esc(tagName(tag))}</b><small>${count.toLocaleString("en-US")}</small></button>`,
    );
    const add = shown.map(({ id, name, count }, at) => {
      return `<button type="button" class="block-idea${open && at === now ? " now" : ""}" data-block="${esc(id)}" title="${esc(`${name}: show only the ${users(count)} that ${count === 1 ? "uses" : "use"} it${chips.length ? " too" : ""}`)}">${listIconHtml(id)}<span><b>${esc(name)}</b><small>${users(count)}</small></span></button>`;
    });
    const many = Math.max(found.length, tags.length);
    const more = many > (tags.length ? FEW_TAGS : few) ? `<button type="button" class="link" data-all-ideas aria-expanded="${all}">${all ? "Show fewer" : `Show all ${many}`}</button>` : "";
    return [
      filtered() ? `<div class="block-chips">${group("Tagged", tagChips)}${group("Uses", chips)}</div>` : "",
      add.length ? `<div class="block-ideas-head"><span class="block-chips-label">${chips.length ? "Also uses" : "Uses the block"}</span>${more}</div><div class="block-ideas${all ? " all" : ""}">${add.join("")}</div>` : "",
      addTags.length ? `<div class="block-ideas-head"><span class="block-chips-label">${tagChips.length ? "Also tagged" : "Tagged"}</span>${more}</div><div class="block-ideas tag-ideas${all ? " all" : ""}">${addTags.join("")}</div>` : "",
    ].join("");
  }

  let filterDrawn = "";
  function renderBlockFilter(): void {
    const box = root.querySelector("#hud-block-filter") as HTMLElement;
    const html = blockFilterHtml();
    if (filterDrawn === html) return;
    filterDrawn = html;
    box.innerHTML = html;
    box.hidden = !html;
    paintMaterialIcons(box);
  }

  /** A click on a chip: add that block to the filter (clearing the typed search), or take a block or tag off. */
  function onBlockFilterClick(target: HTMLElement): boolean {
    if (target.closest("[data-all-ideas]")) {
      const q = state.search.trim();
      allIdeasFor = allIdeasFor === q ? "" : q;
      renderBlockFilter();
      return true;
    }
    const tag = target.closest<HTMLElement>("[data-take-tag]")?.dataset.takeTag;
    const add = target.closest<HTMLElement>("[data-block]");
    if (tag || (add && typed().open)) {
      takeIdea(tag ? { kind: "tag", text: tag } : { kind: "has", text: add!.dataset.block! });
      return true;
    }
    const drop = target.closest<HTMLElement>("[data-unblock]");
    const untag = target.closest<HTMLElement>("[data-untag]");
    if (!add && !drop && !untag) return false;
    if (untag) state.tags = state.tags.filter((tag) => tag !== untag.dataset.untag);
    else if (add) {
      state.blocks = [...state.blocks, add.dataset.block!];
      // The words were the block's name.
      setSearch(writeSearch("", typed().terms));
    } else {
      state.blocks = state.blocks.filter((id) => id !== drop!.dataset.unblock);
    }
    render();
    scroller().scrollTop = 0;
    return true;
  }

  /** Under the title of a collection: rename or delete it. */
  function renderPlaceTools(): void {
    const tools = root.querySelector("#hud-place-tools") as HTMLElement;
    const mine = collectionOf(group());
    if (!mine) {
      tools.hidden = true;
      tools.innerHTML = "";
      tools.dataset.for = "";
      return;
    }
    if (tools.dataset.for === mine.id && tools.querySelector("form, .confirm")) return;
    tools.dataset.for = mine.id;
    tools.hidden = false;
    tools.innerHTML = `<span class="meta">Your collection</span><button type="button" class="link" data-col-rename>Rename</button><button type="button" class="link" data-col-delete>Delete</button>`;
  }

  function onPlaceToolsClick(event: Event): void {
    const tools = event.currentTarget as HTMLElement;
    const target = event.target as HTMLElement;
    const mine = collectionOf(group());
    if (!mine) return;
    const reset = () => {
      tools.innerHTML = "";
      tools.dataset.for = "";
      renderPlaceTools();
    };
    if (target.closest("[data-col-rename]")) {
      tools.innerHTML = `<form class="rename"><input type="text" maxlength="40" aria-label="Collection name" value="${esc(mine.name)}"><button type="submit">Save</button><button type="button" class="link" data-col-cancel>Cancel</button><span class="hud-cat-error" role="status"></span></form>`;
      const input = tools.querySelector("input")!;
      input.focus();
      input.select();
      input.addEventListener("keydown", (key) => {
        if (key.key === "Escape") {
          key.stopPropagation();
          reset();
        }
      });
      tools.querySelector("form")!.addEventListener("submit", (submit) => {
        submit.preventDefault();
        const problem = checkCollectionName(input.value, collections, mine.id);
        if (problem) {
          tools.querySelector(".hud-cat-error")!.textContent = problem;
          return;
        }
        saveCollections(renameCollection(collections, mine.id, input.value));
        kept?.send({ do: "rename", id: mine.id, name: input.value });
        reset();
        render();
      });
      return;
    }
    if (target.closest("[data-col-delete]")) {
      tools.innerHTML = `<span class="confirm">Delete “${esc(mine.name)}”? Its stamps stay in the library.</span><button type="button" class="link danger" data-col-delete-yes>Delete</button><button type="button" class="link" data-col-cancel>Keep</button>`;
      return;
    }
    if (target.closest("[data-col-delete-yes]")) {
      saveCollections(removeCollection(collections, mine.id));
      kept?.send({ do: "delete", id: mine.id });
      reset();
      render();
      return;
    }
    if (target.closest("[data-col-cancel]")) reset();
  }

  /** Put a stamp in Favorites or a collection, or take it out. */
  function setKept(tab: string, stampId: string, on: boolean): void {
    if (tab === "favorites") {
      const others = keptFavorites().filter((id) => id !== stampId);
      state.favorites = on ? [...others, stampId] : others;
      save(state.favorites);
    } else saveCollections(setMember(readCollections(), collectionIdOf(tab)!, stampId, on));
    kept?.send({ do: "put", tab, stamp: stampId, on });
    render();
  }

  /** Show favorites and collections as the book's server has them. */
  function adoptKept(next: Kept): void {
    if (JSON.stringify(next) === JSON.stringify({ favorites: keptFavorites(), collections: readCollections() })) return;
    saveCollections(next.collections);
    state.favorites = next.favorites;
    save(state.favorites);
    render();
  }

  // Another tab changed what both show.
  window.addEventListener("storage", ({ key }) => {
    if (key === STORE) {
      const kept = keptFavorites();
      if (kept.join() === state.favorites.join()) return;
      state.favorites = kept;
    } else if (key === COLLECTIONS_KEY) {
      collections = readCollections();
      dropLostCollections();
    } else if (key === GATHERED_KEY) refill(gathered, GATHERED_KEY);
    else if (key === BUILDS_KEY) refill(builds, BUILDS_KEY);
    else return;
    render();
  });

  let kept: KeptSync | null = null;
  /** Names of Favorites and the collections a stamp is in. */
  const keptIn = (id: string) => [...(state.favorites.includes(id) ? ["Favorites"] : []), ...collectionsHolding(collections, id).map((item) => item.name)];

  root.innerHTML = `
    <div class="hud-col hud-col-left">
    <aside class="hud-library" aria-label="Stamps">
      <div class="hud-library-head">
        <div class="hud-nav">
          <button type="button" class="hud-home" id="hud-home" title="All stamps (Backspace)" aria-label="All stamps">${icon("bookOpen", 18)}</button>
          <h2><button type="button" class="hud-place" id="hud-library-title" title="Tags, Favorites and collections" aria-haspopup="dialog"></button></h2>
          <span class="hud-nav-count" id="hud-library-count"></span>
        </div>
        <input id="hud-search" type="search" placeholder="Search stamps or blocks" title="Type tag: for a tag or has: for a block" autocomplete="off">
        <div class="hud-block-filter" id="hud-block-filter" hidden></div>
        <div class="hud-library-tools has-sort">
          <span class="hud-layout" role="group" aria-label="Show as">
            <button type="button" data-layout="grid" title="Show as pictures (B switches)" aria-label="Pictures">${icon("grid", 15)}<b>Pictures</b></button>
            <button type="button" data-layout="list" title="Show as a list with names (B switches)" aria-label="List">${icon("rows", 15)}<b>List</b></button>
          </span>
          <select id="hud-sort" class="hud-sort" aria-label="Sort stamps" title="Sort by: Smallest/Largest = ground area the build covers; types = different blocks it uses">
            ${LIBRARY_SORTS.map((option) => `<option value="${option.value}">${esc(option.label)}</option>`).join("")}
          </select>
          <button type="button" class="backdrop-button" id="hud-backdrop"><i class="backdrop-chip"></i></button>
        </div>
        <div class="hud-place-tools" id="hud-place-tools" hidden></div>
      </div>
      <div class="hud-library-scroll">
        <div id="hud-library-grid" class="hud-library-grid"></div>
      </div>
      <button type="button" class="hud-pull" id="hud-pull" title="Pull out into the gallery (O)" aria-label="Open the gallery" tabindex="-1"></button>
      <div class="hud-library-foot" id="hud-library-foot">
        <span class="hud-size" role="group" aria-label="Size of the stamps">
          <button type="button" data-size-step="-1" title="Smaller" aria-label="Smaller">${icon("grid", 12)}</button>
          <input type="range" id="hud-size" min="0" max="${LIBRARY_SIZES.grid.length - 1}" step="1" title="Size of the stamps" aria-label="Size">
          <button type="button" data-size-step="1" title="Larger" aria-label="Larger">${icon("grid", 19)}</button>
        </span>
        <button type="button" class="hud-share-toggle hud-book-open" id="hud-book-open" title="Open the gallery (O)" aria-label="Open the gallery">${icon("maximize", 15)}</button>
        <button type="button" class="hud-share-toggle" id="hud-share-toggle" title="Share stamps: pick some to download as a pack, with their licences" aria-label="Share stamps" aria-pressed="false">${icon("share", 16)}</button>
      </div>
      <div class="hud-share-bar" id="hud-share-bar" hidden>
        <div class="hud-share-line">
          <span class="hud-share-count" id="hud-share-count"></span>
          <button type="button" class="link" id="hud-share-all"></button>
        </div>
        <div class="hud-share-mix" id="hud-share-mix"></div>
        <div class="hud-share-actions">
          <button type="button" id="hud-share-clear" title="Leave Share and clear the picks (Esc)">Cancel</button>
          <button type="button" class="primary" id="hud-share-go">Share</button>
        </div>
      </div>
    </aside>
    <aside class="hud-side hud-palettes" id="hud-palettes" aria-label="Palettes" hidden>
      <h2 class="hud-side-head">Palettes</h2>
      <div class="design-ui design-scroll"><section id="hud-build-palettes" aria-label="This build's palettes" hidden></section><div class="design-picks"></div></div>
    </aside>
    <div class="hud-corner" role="group" aria-label="App"></div>
    </div>
    <div class="hud-col hud-col-right">
    <aside class="hud-materials" id="hud-materials" hidden aria-label="Stamp lists">
      <div class="hud-materials-head">
        <h2 id="hud-materials-title"></h2>
        <div class="stamp-about">
          <div class="about-row">
            <p class="about-line"><span class="meta credit" id="hud-materials-credit" hidden></span><button type="button" id="hud-describe" hidden>Add a description</button></p>
            <p class="save-line" id="hud-changes"></p>
            <div id="hud-description" hidden></div>
            <div class="about-tags" id="hud-about-tags" role="group" aria-label="Tags" hidden></div>
          </div>
          <p class="meta in-collections" id="hud-in-collections" hidden></p>
          <dl class="stamp-facts" id="hud-facts" hidden></dl>
        </div>
        <span class="head-actions">
          <button type="button" class="star" id="hud-save-undo" aria-label="Undo all" disabled>${icon("undo", 20)}</button>
          <button type="button" class="star save-as" id="hud-save-new" aria-label="Save as" aria-expanded="false" aria-controls="hud-save" disabled>${icon("save", 20)}</button>
          <button type="button" class="star keep" id="hud-keep"></button>
          <button type="button" class="star" id="hud-game" title="Minecraft: put it in the game, or take photos" aria-label="Minecraft" aria-haspopup="dialog" aria-expanded="false" hidden>${icon("cube", 18)}</button>
        </span>
      </div>
      <div class="hud-stage">
      <div class="hud-lists">
      <section class="hud-floors" id="hud-floors" aria-label="Floors" hidden></section>
      <div class="list-tabs" role="tablist" aria-label="List">
        <button type="button" role="tab" data-list="visibility">Visibility<span class="tab-off" hidden></span></button>
        <button type="button" role="tab" data-list="design" title="Mix other blocks into one, in a pattern (L switches tabs)">Design</button>
        <button type="button" role="tab" data-list="settings">Block setup</button>
        <button type="button" role="tab" data-list="shopping" title="Everything to gather before you build (L switches tabs)">List</button>
        <button type="button" role="tab" data-list="rooms" title="The rooms on this floor: name them, and see what fits (L switches tabs)">Rooms</button>
        <button type="button" role="tab" data-list="furnish" title="Put furniture in the rooms (L switches tabs)">Furnish</button>
      </div>
      <div class="gather-as floor-scope" id="hud-floor-scope" role="group" aria-label="What to change and count" hidden>
        <button type="button" data-scope="floor">This floor</button>
        <button type="button" data-scope="house" title="Every floor, the walls and the roof">Whole house</button>
      </div>
      <div class="hud-plans" id="hud-plans" hidden></div>
      <div id="hud-steps" hidden></div>
      <div class="list-tools" id="hud-list-tools"></div>
      <div class="hud-visibility" id="hud-visibility">
        <section class="hud-blocks" aria-label="Blocks">
          <h3><span class="hud-slices-title">Blocks <small id="hud-block-count" title="Blocks and items in all"></small></span>
            ${swapButton}
            <button type="button" class="hud-slice-all" id="hud-blocks-all" title="Show every kind of block again">All</button>
          </h3>
          ${swapHint}
          <p class="meta" id="hud-hidden-elsewhere" hidden></p>
          ${blockToolsHtml()}
          <ol id="hud-visible-list"></ol>
        </section>
      </div>
      <section class="hud-list" id="hud-list" aria-label="List" hidden>
      <div class="list-head" id="hud-list-head">
        <h3><span class="hud-slices-title">Blocks</span>
          <span class="gather-as" role="group" aria-label="List" hidden>
            <button type="button" data-gather="blocks" title="The blocks to build with">Blocks</button>
            <button type="button" data-gather="raw" title="What to collect to make them: logs, sand, iron ingots">Raw resources</button>
          </span>
          ${swapButton}</h3>
        ${swapHint}
        <p class="meta gather-note" hidden></p>
        ${blockToolsHtml(`<select id="hud-list-sort" aria-label="Sort the list" title="Sort the list">${LIST_SORTS.map((option) => `<option value="${option.value}">${option.label}</option>`).join("")}</select>`)}
      </div>
      <ol id="hud-materials-list"></ol>
      </section>
      <ol id="hud-settings-list" data-motion="settings" hidden></ol>
      <div class="hud-design design-ui" id="hud-design" hidden></div>
      <div class="hud-rooms" id="hud-rooms" hidden></div>
      <div class="hud-rooms hud-furnish" id="hud-furnish" hidden></div>
      <div class="panel-foot">
        <p class="block-name" id="hud-block-name" aria-live="polite"></p>
        <button type="button" class="foot-photos" id="hud-photos" hidden></button>
      </div>
      </div>
      <section class="swap-screen" id="hud-swap-screen" aria-label="Choose a block"></section>
      </div>
    </aside>
    <aside class="hud-side hud-mix" id="hud-mix" aria-label="Composition" hidden>
      <h2 class="hud-side-head">Composition</h2>
      <div class="design-ui design-scroll"></div>
    </aside>
    <aside class="hud-info" id="hud-info" hidden aria-label="Block info" aria-live="polite">
      <h2 class="hud-info-head">Block</h2>
      <div id="hud-info-body">${BLOCK_INFO_HINT}</div>
    </aside>
    </div>
  `;

  const listsPanel = root.querySelector("#hud-materials") as HTMLElement;
  const swapPicker = mountSwapPicker(root.querySelector("#hud-swap-screen")!, listsPanel, {
    iconHtml: (id) => pictured(id, itemSpriteHtml(itemAtlas, id)),
    onPick: (from, to) => swapping.pick(from, to),
    onHeld: (from, held) => swapping.held(from, held),
    from: () => ({ visibility: "Visibility", shopping: "List", settings: "Block setup", design: "Design", rooms: "Rooms", furnish: "Furnish" })[currentListView()],
  });
  const showRooms = mountRoomsPanel(root.querySelector("#hud-rooms")!, (id) => listIconHtml(id), roomActions);
  const showFurnish = furnishActions && mountFurnishPanel(root.querySelector("#hud-furnish")!, furnishActions);
  const showPlans = planActions && mountPlansBar(root.querySelector("#hud-plans")!, LONGEST_NAME, planActions);
  const showBuildPalettes = mountBuildPalettes(root.querySelector("#hud-build-palettes")!, {
    onPick: pickStamp,
    onSend: (stamp) => putInGame(stamp.category, stamp.id),
  });
  const blockFilter = mountBlockFilter(root, "#hud-visible-list, #hud-design-blocks, #hud-materials-list");
  const designPanel = mountDesignPanel({
    blocks: root.querySelector("#hud-design")!,
    mix: root.querySelector("#hud-mix .design-ui")!,
    palettes: root.querySelector("#hud-palettes .design-picks")!,
  }, {
    iconHtml: (id) => pictured(id, itemSpriteHtml(itemAtlas, id)),
    sliceHtml: (id) => itemSpriteHtml(itemAtlas, id),
    onBlocksDrawn: () => blockFilter.apply(),
    onTexturable(some) {
      texturable = some;
      placeDesign();
    },
    onTexture: (id, texture) => swapping.texture(id, texture),
    onDress: (palette) => swapping.dress(palette),
    onSwap: (own, shown) => swapPicker.open(shown, own),
  });
  /** Kept to draw again once the block pictures arrive. */
  let designInfo: DesignInfo | null = null;
  async function rename(id: string, name: string): Promise<void> {
    const stamp = byId.get(id);
    if (!stamp) return;
    stamp.name = await renameStamp(stamp.category, id, name);
    showNewNames();
  }
  const title = mountRenameTitle(root.querySelector("#hud-materials-title")!, root.querySelector(".hud-materials-head .head-actions")!, rename);
  const showTags = mountAboutTags(root.querySelector("#hud-about-tags")!, (tag) => {
    toggleTag(tag);
    // What it shows is in the stamps panel, or on a phone in the book.
    if (document.documentElement.hasAttribute("data-phone")) book?.open();
    else if (root.querySelector(".hud-library.collapsed")) root.querySelector<HTMLElement>(".hud-library-head")!.click();
  }, () => tagEditor?.press(state.selectedId));
  const showDescription = mountDescription(root.querySelector("#hud-description")!, root.querySelector("#hud-describe")!, (id, text) => describe(id, "description", text));
  const stepsPager = mountStepsPager(root.querySelector("#hud-steps")!, { html: listIconHtml, paint: paintMaterialIcons }, onStep);
  const steps = mountSetupSteps(root.querySelector("#hud-settings-list")!, selectedStamp, (id, setup) => describe(id, "setup", setup), () => {
    const stamp = selectedStamp();
    if (stamp) renderSettings(stamp);
  });
  /** Keeps a new description or setup notes, and shows the new summary in the lists. */
  async function describe(id: string, field: "description" | "setup", now: string | string[]): Promise<void> {
    const stamp = byId.get(id);
    if (!stamp) return;
    const { value, summary } = await describeStamp(stamp.category, id, field, stamp[field] ?? (field === "setup" ? [] : ""), now);
    Object.assign(stamp, { [field]: value, summary: summary || undefined });
    showNewNames();
  }
  /** Names changed: draws them again wherever they are. */
  function showNewNames(): void {
    render();
    vgrid?.refresh();
    const open = selectedStamp();
    if (changes && open?.id === changes.stampId) setChanges({ ...changes, stampName: open.name });
  }
  /** What was last said to differ from the file. */
  let changes: StampChanges | null = null;
  const setChanges = (now: StampChanges | null) => showChanges((changes = now));
  const showChanges = mountSaveAs({
    row: root.querySelector("#hud-changes")!,
    undo: root.querySelector("#hud-save-undo")!,
    save: root.querySelector("#hud-save-new")!,
  }, saving, {
    palettes: () => {
      const stamp = selectedStamp();
      return stamp ? shapes.palettesOf(stamp).length : 1;
    },
    open: (id) => {
      const stamp = byId.get(id);
      if (stamp) pickStamp(stamp);
    },
  });
  async function saveAsNew(stampId: string, name: string, layers?: KeptLayers): Promise<void> {
    const stamp = byId.get(stampId);
    if (!stamp) return;
    const { id, ...game } = await saveSwapped({ category: stamp.category, id: stamp.id, name, swaps: swapping.cells(), furniture: swapping.furniture(), layers });
    keepSaved({ id, name, from: { id: stamp.id, name: stamp.name }, ...game });
    reopenAt(STORE, id);
  }
  /** What the picker shows for the open stamp, kept to draw again once the block pictures arrive. */
  let swapInfo: SwapInfo | null = null;
  /** Clicking a row swaps its block instead of hiding it or ticking it off. */
  let swapMode = false;
  /** The List shows what to gather instead of the blocks themselves, once the recipes are there. */
  let gatherRaw = false;
  let listSort: ListSort = "most";
  try {
    gatherRaw = localStorage.getItem(GATHER_RAW_KEY) === "1";
    listSort = LIST_SORTS.find((option) => option.value === localStorage.getItem(LIST_SORT_KEY))?.value ?? "most";
  } catch {
    /* starts with the blocks */
  }
  let recipes: Recipes | null = null;
  let canPut = false;
  /** Beside the Minecraft button, only while photos are being taken. */
  let panelPhotos: PhotoButton | null = null;

  /** Asks once what the game can do here, when there is a stamp to do it with. */
  function askGame(): void {
    if (panelPhotos) return;
    panelPhotos = mountPhotoButton(root.querySelector<HTMLButtonElement>("#hud-photos")!, () => showGame());
    void hasGame().then((has) => {
      canPut = has;
      showGame();
    });
  }

  keepIn = mountKeepIn({
    button: () => document.querySelector<HTMLButtonElement>(".book-view [data-keep-open]") ?? root.querySelector("#hud-keep")!,
    openStamp: () => state.selectedId,
    places: (id) => {
      const pictureFor = (ids: string[]) => {
        const first = ids.map((member) => byId.get(member)).find(Boolean);
        return first?.thumb ?? first?.previews?.[0] ?? null;
      };
      return [
        { tab: "favorites", name: "Favorites", count: state.favorites.length, picture: null, holds: state.favorites.includes(id) },
        ...collections.map((item) => ({ tab: collectionTab(item.id), name: item.name, count: item.ids.length, picture: pictureFor(item.ids), holds: item.ids.includes(id) })),
      ];
    },
    setKept,
    make: (name, id) => {
      const problem = checkCollectionName(name, collections);
      if (problem) return problem;
      const { list, made } = addCollection(collections, name, [id]);
      saveCollections(list);
      kept?.send({ do: "make", id: made.id, name: made.name, stamps: [id] });
      render();
      return null;
    },
  });
  root.querySelector("#hud-keep")!.addEventListener("click", () => {
    const stamp = selectedStamp();
    if (stamp) keepIn?.press(stamp.id);
  });
  const libraryButton = document.createElement("button");
  libraryFile = mountLibraryFile({
    button: () => document.querySelector<HTMLButtonElement>(".book-view [data-library-file]") ?? document.querySelector<HTMLButtonElement>("#start-page [data-library-file]") ?? libraryButton,
    stamps: catalog.stamps.length,
    bought: catalog.stamps.some(({ src }) => licenceOf(src, catalog.sources).kind === "bought"),
  });
  tagEditor = mountTagEditor({
    button: () => document.querySelector<HTMLButtonElement>(".book-view [data-edit-tags]") ?? root.querySelector("#hud-about-tags [data-edit-tags]")!,
    openStamp: () => state.selectedId,
    tagsOf: (id) => byId.get(id)?.tags ?? [],
    palettes: (id) => shapes.palettesOf(byId.get(id)!).length,
    ideas: (typed, id) => {
      if (!typed) {
        const mine = new Set(byId.get(id)?.tags);
        const like = catalog.stamps.filter(({ tags = [] }) => tags.some((tag) => mine.has(tag)));
        return commonTags(like.length ? like : catalog.stamps, catalog.stamps, "", TAG_IDEAS + mine.size)
          .filter(({ tag }) => !mine.has(tag))
          .slice(0, TAG_IDEAS)
          .map(({ tag }) => ({ tag, count: shapes.count(catalog.stamps.filter(({ tags }) => tags?.includes(tag))) }));
      }
      // One tag for the same thing: "castles" finds "castle".
      const one = typed.length > 3 ? typed.replace(/s$/, "") : typed;
      return commonTags(catalog.stamps, catalog.stamps, one, Infinity).sort((a, b) => nameRank(a.tag, typed) - nameRank(b.tag, typed) || nameRank(a.tag, one) - nameRank(b.tag, one)).slice(0, TAG_IDEAS);
    },
    async change(id, { add = [], remove = [] }) {
      const now = await changeTags(shapes.palettesOf(byId.get(id)!), add, remove);
      for (const [each, tags] of Object.entries(now)) Object.assign(byId.get(each) ?? {}, { tags });
      readTags();
      const open = selectedStamp();
      if (open) showTags(open, state.tags);
      book?.refreshPage();
    },
    // Only now, so that the build stays where it is while its tags change.
    done: () => {
      state.tags = state.tags.filter((tag) => isGroup(tag) || tagsInUse.has(tag));
      if (narrowed()) gridKey = "";
      render();
      vgrid?.refresh();
    },
  });
  const gameButton = root.querySelector<HTMLButtonElement>("#hud-game")!;
  const gameMenu = mountGameMenu({
    button: () => document.querySelector<HTMLButtonElement>(".book-view [data-game]") ?? gameButton,
    put: (stamp) => putInGame(stamp.category, stamp.id),
    canPut: () => canPut,
    photos: () => book?.photos() ?? panelPhotos,
  });
  const showGame = () => {
    gameButton.hidden = !gameMenu.ready();
    book?.refreshPage();
  };
  gameButton.addEventListener("click", () => {
    const stamp = selectedStamp();
    if (stamp) gameMenu.press(stamp);
  });
  backdropPicker = mountBackdropPicker({
    button: () => document.querySelector<HTMLButtonElement>(".book-view .book-backdrop") ?? root.querySelector<HTMLButtonElement>("#hud-backdrop")!,
    backdrops: () => backdrops,
    place: backdropPlace,
    name: backdropName,
    choose: (place, id) => changeBackdrops(setBackdrop(backdrops, place, id)),
    show: (on) => changeBackdrops({ ...backdrops, on }),
  });
  root.querySelector("#hud-backdrop")!.addEventListener("click", () => backdropPicker!.press());
  /** The stamps of this place with the blocks and tags chosen, whatever else is typed. */
  const inScope = (words = "") => filterStamps(catalog.stamps, group(), words, state.favorites, filterOptions());
  /** Show only the stamps with a tag, among those shown already, or stop that. */
  function toggleTag(tag: string): void {
    if (state.tags.includes(tag)) state.tags = state.tags.filter((other) => other !== tag);
    else {
      state.tags = [...state.tags, tag];
      state.search = searchBox().value = "";
      // Next to alone here: look everywhere.
      if (shapes.count(inScope()) < 2) {
        dropFilters();
        state.tags = [tag];
      }
    }
    render();
    scroller().scrollTop = 0;
  }
  /** Every stamp, or those in Favorites or a collection among the ones shown already. */
  function goTo(tab: string): void {
    if (tab) toggleTag(tab);
    else goHome();
    book?.toStart();
  }
  const placeButton = root.querySelector<HTMLButtonElement>("#hud-library-title")!;
  placeButton.addEventListener("click", () => placeMenu.press());
  const placeMenu = mountPlaceMenu({
    button: () => document.querySelector<HTMLButtonElement>(".book-view .book-place") ?? placeButton,
    places: () => [
      { tab: "", label: "All stamps", count: shapes.count(catalog.stamps), unit: "build", picture: `<span class="hud-cat-thumb hud-cat-thumb-empty">${icon("bookOpen", 18)}</span>`, attrs: "" },
      ...groups().map(({ key }) => ({ tab: key, label: tagName(key), count: membersOf(key).length, unit: "stamp", picture: groupPicture(key), attrs: placeBackdropAttrs(key) })),
    ],
    tags(query) {
      const found = commonTags(filtered() ? inScope() : catalog.stamps, catalog.stamps, query, MENU_TAGS, grouped() ? undefined : (stamp) => stamp.id, state.tags);
      return [...withPictures(found.slice(0, MENU_PICTURES)), ...found.slice(MENU_PICTURES)];
    },
    tagsOn: () => state.tags,
    goTo,
    toggleTag(tag) {
      toggleTag(tag);
      book?.toStart();
    },
  });
  const corner = root.querySelector<HTMLElement>(".hud-corner")!;
  book = mountBookView({
    stamps: () => gridStamps,
    place: placeName,
    placeMenu,
    goTo,
    search: () => state.search,
    setSearch: typeSearch,
    onSearchKey,
    // Wider than the panel, so more fit in as much height; on a phone it is not.
    whyEmpty,
    filtersHtml: () => blockFilterHtml(document.documentElement.hasAttribute("data-phone") ? FEW_IDEAS : 6),
    onFilterClick: onBlockFilterClick,
    selectedId: () => state.selectedId,
    palettes: (stamp) => (grouped() ? shapes.palettesOf(stamp).length : 1),
    open: (stamp, picture) => {
      takeOff(stamp.id, picture);
      makeRoomFor(stamp);
      pickStamp(stamp);
    },
    all: () => catalog.stamps,
    palettesOf: shapes.palettesOf,
    blocks: (stamp) => blockList(stamp.materials),
    effort: effortText,
    filtering: (id) => state.blocks.includes(id),
    tagged: (tag) => state.tags.includes(tag),
    narrowed: () => filtered() || Boolean(state.search.trim()),
    toggleTag,
    rename,
    describeAs: (id, text) => describe(id, "description", text),
    game: gameMenu,
    toPanel: () => book?.leave(),
    sorts: () => LIBRARY_SORTS,
    sort: () => state.sort,
    setSort(value) {
      state.sort = sortMenu.value = value as LibrarySort;
      render();
    },
    sides: () => ({ left: root.querySelector<HTMLElement>(".hud-library")!, right: root.querySelector<HTMLElement>("#hud-materials") }),
    corner: () => corner,
    share: {
      on: () => shareOpen,
      begin: (first) => setSharing(true, first),
      cancel: () => {
        if (!packing) setSharing(false);
      },
      has: (id) => picked.has(id),
      set(ids, value) {
        if (packing) return;
        for (const id of ids) setPicked(id, value, false);
        afterPicking();
      },
      state: () => ({
        text: root.querySelector("#hud-share-count")!.textContent || "None picked",
        ready: picked.size > 0 && !packing,
        busy: packing,
        mix: [...root.querySelectorAll("#hud-share-mix span")].map((kind) => kind.textContent).join(" · "),
      }),
      go: () => void sharePack(),
    },
    onClose() {
      panelPhotos?.check();
      if (document.documentElement.hasAttribute("data-phone")) return;
      const tile = root.querySelector<HTMLElement>("#hud-library-grid .hud-thumb.selected");
      tile?.scrollIntoView({ block: "nearest" });
      pointOut(tile?.querySelector<HTMLElement>(".card") ?? tile, 300);
    },
    layout: () => (state.layout === "list" ? "list" : "pictures"),
    setLayout: (layout) => setLayout(layout === "list" ? "list" : "grid"),
    isStarred: (id) => state.favorites.includes(id),
    toggleStar: (id) => setKept("favorites", id, !state.favorites.includes(id)),
    collectionsOf: (id) => collectionsHolding(collections, id).map((item) => item.name),
    keptIn,
    pressKeep: (id) => keepIn?.press(id),
    closeKeep: () => {
      keepIn?.close();
      tagEditor?.close();
      libraryFile.close();
    },
    libraryFile: () => libraryFile.press(),
    editTags: (id) => tagEditor?.press(id),
    backdrop: {
      press: () => backdropPicker!.press(),
      refresh: () => backdropPicker!.refresh(),
      close: () => backdropPicker!.close(),
    },
    facts: factsHtml,
    licence: (stamp) => licenceOf(stamp.src, catalog.sources),
    details: loadMaterials,
    paintIcons: (el) => paintMaterialIcons(el),
    iconHtml: listIconHtml,
  });
  shadeEdges(root.querySelector<HTMLElement>(".hud-library-scroll")!);
  root.querySelector("#hud-book-open")!.addEventListener("click", () => book?.open());
  bindPull(root.querySelector<HTMLElement>("#hud-pull")!, () => book?.open());
  root.querySelector("#hud-block-filter")!.addEventListener("click", (event) => onBlockFilterClick(event.target as HTMLElement));
  root.querySelector("#hud-place-tools")!.addEventListener("click", onPlaceToolsClick);

  const fold = (panel: string, head: string, key: string, name: string) =>
    makeCollapsible(root.querySelector(panel) as HTMLElement, root.querySelector(head) as HTMLElement, key, name);
  fold(".hud-library", ".hud-library-head", "library", "stamps");
  fold("#hud-palettes", "#hud-palettes h2", "palettes", "palettes");
  fold("#hud-mix", "#hud-mix h2", "mix", "composition");
  root.querySelector("#hud-home")!.addEventListener("click", () => goHome());
  root.querySelector(".hud-layout")!.addEventListener("click", (event) => {
    const btn = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-layout]");
    if (btn) setLayout(btn.dataset.layout as LibraryLayout);
  });
  const sortMenu = root.querySelector("#hud-sort") as HTMLSelectElement;
  sortMenu.value = state.sort;
  sortMenu.addEventListener("change", () => {
    state.sort = sortMenu.value as LibrarySort;
    render();
    scroller().scrollTop = 0;
  });
  applyLayout();
  fold(".hud-materials", ".hud-materials-head", "materials", "materials");
  fold(".hud-info", ".hud-info-head", "block-info", "block info");
  root.querySelectorAll<HTMLButtonElement>("[data-list]").forEach((tab) =>
    tab.addEventListener("click", () => setListView(tab.dataset.list as ListView)),
  );
  planTabs = PLAN_TABS.map((view) => root.querySelector<HTMLElement>(`[data-list="${view}"]`)!);
  for (const tab of planTabs) tab.remove();
  root.querySelector("#hud-floor-scope")!.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-scope]");
    if (!button || (button.dataset.scope === "floor") === floorOnly) return;
    floorOnly = !floorOnly;
    swapPicker.close();
    applyListView();
    swapping.scope(floorOnly);
  });
  let rowKey = "";
  const emitRow = (row: ListRowHover | null) => {
    const key = row ? `${row.kind}|${row.kind === "material" ? row.itemId : row.label}` : "";
    if (key === rowKey) return;
    rowKey = key;
    onRowHover(row);
  };
  for (const type of ["pointerover", "focusin"]) {
    listsPanel.addEventListener(type, (event) => nameRow((event.target as HTMLElement).closest<HTMLElement>(NAMED_ROWS)));
  }
  listsPanel.addEventListener("focusout", () => nameRow(null));
  listsPanel.addEventListener("pointerleave", () => nameRow(null));
  listsPanel.addEventListener("pointerover", (event) => {
    const li = (event.target as HTMLElement).closest<HTMLElement>("li[data-item], li[data-block], li[data-shown], li[data-setting]");
    if (!li) return emitRow(null);
    const itemId = li.dataset.item ?? li.dataset.block ?? li.dataset.shown;
    if (itemId) emitRow({ kind: "material", itemId });
    else emitRow({ kind: "setting", label: li.dataset.setting! });
  });
  listsPanel.addEventListener("pointerleave", () => emitRow(null));
  listsPanel.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    const stamp = selectedStamp();
    if (!stamp) return;
    const go = target.closest<HTMLElement>("[data-open-tab]");
    if (go) {
      openGroup(go.dataset.openTab!);
      return;
    }
    const gather = target.closest<HTMLElement>("[data-gather]")?.dataset.gather;
    if (gather) {
      setGatherRaw(gather === "raw");
      return;
    }
    if (target.closest("[data-swap-mode]")) {
      setSwapMode(!swapMode);
      return;
    }
    const undo = target.closest<HTMLElement>("[data-swap-undo]")?.dataset.swapUndo;
    if (undo) {
      for (const item of swappedIn(undo)) swapping.pick(item.id, item.id);
      return;
    }
    if (target.closest("#hud-blocks-all")) {
      filter.showAll();
      onChange();
      return;
    }
    const layoutButton = target.closest<HTMLElement>("[data-blocks-layout]");
    if (layoutButton) {
      const layout = layoutButton.dataset.blocksLayout!;
      setBlocksLayout(layout, inList(layoutButton));
      try {
        localStorage.setItem(inList(layoutButton) ? LIST_LAYOUT_KEY : BLOCKS_LAYOUT_KEY, layout);
      } catch {
        /* keeps it for this visit */
      }
      return;
    }
    const kind = target.closest<HTMLElement>("li[data-block]");
    if (kind) {
      if (swapMode) swapPicker.open(kind.dataset.block!);
      else changeBlock(kind.dataset.block!, event.altKey);
      return;
    }
    const step = target.closest<HTMLButtonElement>("[data-builds]");
    if (step) {
      builds[stamp.id] = Math.max(1, Math.min(99, buildsOf(stamp) + Number(step.dataset.builds)));
      if (builds[stamp.id] === 1) delete builds[stamp.id];
      writeMap(BUILDS_KEY, builds);
      renderMaterials();
      return;
    }
    if (target.closest("[data-clear]")) {
      const prefix = currentListView() !== "shopping" ? "s:" : tick(rawOf(stamp) ? "r" : "m", "");
      gathered[stamp.id] = (gathered[stamp.id] ?? []).filter((key) => !key.startsWith(prefix));
      if (!gathered[stamp.id].length) delete gathered[stamp.id];
      writeMap(GATHERED_KEY, gathered);
      renderMaterials();
      return;
    }
    const li = target.closest<HTMLElement>("li[data-item], li[data-raw], li[data-setting]");
    if (li?.dataset.raw) toggleDone(tick("r", li.dataset.raw));
    else if (li?.dataset.item && swapMode) swapPicker.open(li.dataset.item);
    else if (li) toggleDone(li.dataset.item ? tick("m", li.dataset.item) : `s:${li.dataset.setting}`);
  });

  listsPanel.addEventListener("keydown", (event) => {
    const kind = (event.target as HTMLElement).closest<HTMLElement>("li[data-block]");
    if (!kind || (event.key !== " " && event.key !== "Enter")) return;
    if ((event.target as HTMLElement).closest("button")) return;
    event.preventDefault();
    if (swapMode) swapPicker.open(kind.dataset.block!);
    else changeBlock(kind.dataset.block!, event.altKey);
  });
  paintNameLine();
  setBlocksLayout(storedBlocksLayout(BLOCKS_LAYOUT_KEY), false);
  setBlocksLayout(storedBlocksLayout(LIST_LAYOUT_KEY), true);
  const listSorter = root.querySelector("#hud-list-sort") as HTMLSelectElement;
  listSorter.value = listSort;
  listSorter.addEventListener("change", () => {
    listSort = listSorter.value as ListSort;
    try {
      localStorage.setItem(LIST_SORT_KEY, listSort);
    } catch {
      /* keeps it for this visit */
    }
    renderMaterials();
    (root.querySelector("#hud-materials-list") as HTMLElement).scrollTop = 0;
  });
  setupDragToToggle(root.querySelector<HTMLElement>("#hud-visible-list")!, {
    itemSelector: "li[data-block]",
    getKey: (row) => (swapMode ? null : row.dataset.block ?? null),
    getValue: (id) => filter.shown(id),
    setValue(id, shown) {
      if (filter.shown(id) === shown) return;
      filter.set(id, shown);
      onChange();
    },
  });

  const parseHash = (): { tab: string; id: string } | null => {
    const hash = location.hash.replace(/^#\/?/, "");
    if (!hash) return null;
    const [tab, id] = hash.split("/");
    // Links from when the folders were places to go still open their stamp.
    const place = tab ? decodeURIComponent(tab) : "";
    return { tab: place === "favorites" || collectionOf(place) ? place : "", id: id ? decodeURIComponent(id) : "" };
  };
  const opened = parseHash();
  if (opened?.tab && !state.tags.includes(opened.tab)) state.tags = [opened.tab];
  // Only an address opens a stamp; without one the start page offers the last.
  state.selectedId = opened && byId.has(opened.id) ? opened.id : "";
  /** Back at a stamp that was open before. The library stays where it is when it shows that stamp, else it goes back too. */
  function returnTo(stamp: Stamp, tab: string, search: string): void {
    const go = (place: string, words: string) => {
      dropFilters();
      if (place === "favorites" || collectionOf(place)) state.tags = [place];
      setSearch(words);
    };
    state.selectedId = stamp.id;
    if (!showsHere(stamp)) {
      go(tab, search);
      const found = visibleStamps();
      if (grouped() ? shapeIndex(found, stamp) < 0 : !found.includes(stamp)) go("", "");
    }
    render();
    show(stamp);
  }
  // Back and Forward, and a link pasted into an open tab (or typed in the address bar), which opens that stamp.
  window.addEventListener("popstate", () => {
    const stop = trail.arrived();
    if (sharing) setSharing(false);
    if (book?.isOpen()) book.close();
    if (stop) {
      const stamp = byId.get(stop.id);
      if (stamp && stamp.id !== state.selectedId) returnTo(stamp, stop.tab, stop.search);
      return;
    }
    const next = parseHash();
    if (!next) return;
    const stamp = next.id ? catalog.stamps.find((item) => item.id === next.id) : undefined;
    const another = stamp && stamp.id !== state.selectedId;
    // Both at once, so it is one stop.
    if (another) state.selectedId = stamp.id;
    if (next.tab && next.tab !== group()) openGroup(next.tab);
    if (another) makeRoomFor(stamp);
    if (another) pickStamp(stamp);
  });

  bindLibraryClicks();
  root.querySelector("#hud-share-toggle")!.addEventListener("click", () => setSharing(!shareOpen));
  const sizeSlider = root.querySelector("#hud-size") as HTMLInputElement;
  sizeSlider.addEventListener("input", () => setSize(Number(sizeSlider.value)));
  // After dragging, the arrow keys go back to browsing the stamps.
  sizeSlider.addEventListener("pointerup", () => sizeSlider.blur());
  for (const btn of root.querySelectorAll<HTMLButtonElement>("[data-size-step]")) {
    btn.addEventListener("click", () => setSize(state.sizes[state.layout] + Number(btn.dataset.sizeStep)));
  }
  root.querySelector("#hud-share-clear")!.addEventListener("click", () => setSharing(false));
  root.querySelector("#hud-share-go")!.addEventListener("click", () => void sharePack());
  root.querySelector("#hud-share-all")!.addEventListener("click", () => {
    const here = gridStamps;
    const all = here.every((stamp) => picked.has(stamp.id));
    for (const stamp of here) setPicked(stamp.id, !all, false);
    afterPicking();
  });
  document.addEventListener("keydown", (event) => {
    // With a window open over it, Esc closes that and keeps the picks.
    if (sharing && event.key === "Escape" && !packing && !isDialogOpen()) {
      event.preventDefault();
      setSharing(false);
    }
  });
  const search = root.querySelector("#hud-search") as HTMLInputElement;
  mountImport({
    search,
    store: STORE,
    known: new Set(catalog.stamps.map((s) => s.id)),
    folders: catalog.categories,
    onCatalog: (entries) => {
      const names = new Map(entries.map((entry) => [entry.id, entry.name]));
      const renamed = catalog.stamps.filter((stamp) => (names.get(stamp.id) ?? stamp.name) !== stamp.name);
      for (const stamp of renamed) stamp.name = names.get(stamp.id)!;
      if (!takeNewPhotos(catalog.stamps, entries) && !renamed.length) return;
      showNewNames();
      book?.refresh();
    },
  });
  search.value = state.search || "";
  search.addEventListener("input", (event) => {
    typeSearch((event.target as HTMLInputElement).value);
  });
  search.addEventListener("keydown", (event) => {
    if (!event.isComposing && onSearchKey(event.key)) event.preventDefault();
  });

  document.addEventListener("keydown", (event) => {
    if (sharing || !ARROW_KEYS.has(event.key) || event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.target as HTMLElement | null;
    if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT")) {
      return;
    }
    const stamps = gridStamps;
    const current = stamps.findIndex((stamp) => stamp.id === state.selectedId);
    const next = nextLibraryIndex(current, stamps.length, event.key, libraryColumns());
    if (next === null) return;
    event.preventDefault();
    passing = true;
    pickStamp(stamps[next]);
    passing = false;
  });

  const showItems = ([atlas, sheet]: [ItemAtlas | null, HTMLImageElement]) => {
    itemAtlas = atlas;
    itemSheet = sheet;
    renderMaterials();
    stepsPager.redraw();
    swapPicker.update(swapInfo);
    designPanel.update(designInfo);
  };
  const showRecipes = (loaded: Recipes | null) => {
    recipes = loaded;
    renderMaterials();
  };
  void Promise.all([loadItemAtlas(), loadItemSheet()]).then(showItems);
  void loadRecipes().then(showRecipes);
  import.meta.hot?.on("stamp:items", () => {
    void reloadItems().then(showItems).catch(console.warn);
    void loadRecipes().then(showRecipes);
  });

  if (state.blocks.length) needBlocks();
  render();

  const initial = selectedStamp();
  if (initial) show(initial);

  // Only the book's own server keeps favorites and collections; anywhere else they stay in this browser.
  if (import.meta.hot) {
    kept = syncKept({ mine: () => ({ favorites: keptFavorites(), collections: readCollections() }), adopt: adoptKept });
    import.meta.hot.on("stamp:kept", kept.refresh);
  }

  return {
    select(stampId) {
      if (stampId) {
        const stamp = catalog.stamps.find((item) => item.id === stampId);
        if (stamp) {
          state.selectedId = stamp.id;
          makeRoomFor(stamp);
        }
      }
      render();
    },
    selected: selectedStamp,
    pick(stampId) {
      const stamp = byId.get(stampId);
      if (!stamp || !showsHere(stamp)) return false;
      pickStamp(stamp);
      return true;
    },
    visibleIds: () => gridStamps.map((stamp) => stamp.id),
    toggleLayout() {
      setLayout(state.layout === "list" ? "grid" : "list");
    },
    focusSearch() {
      const library = root.querySelector<HTMLElement>(".hud-library");
      if (library?.classList.contains("collapsed")) library.querySelector<HTMLButtonElement>(".panel-fold")?.click();
      search.focus();
      search.select();
    },
    back: goHome,
    start: goToStart,
    gallery: { home: goToStart, open: () => book?.open(), leave: () => book?.leave(), isOpen: () => Boolean(book?.isOpen()) },
    surprise: () => startPage.surprise(),
    step: (way) => trail.go(way),
    mountBackForward(host) {
      paintBackForward = mountBackForward(host, trail, (id) => byId.get(id)?.name ?? "");
    },
    stepsPager,
    listView: currentListView,
    toggleListView() {
      const tabs = TABS[mode];
      setListView(tabs[(tabs.indexOf(currentListView()) + 1) % tabs.length]);
    },
    openListView(view) {
      const panel = root.querySelector("#hud-materials") as HTMLElement;
      if (panel.classList.contains("collapsed")) panel.querySelector<HTMLButtonElement>(".panel-fold")?.click();
      setListView(view);
    },
    syncVisibility(layers) {
      hiddenLayers = layers;
      syncVisibility();
    },
    showBlockInfo(html, name = "", held = false, subject = "") {
      const panel = root.querySelector("#hud-info") as HTMLElement;
      const body = root.querySelector("#hud-info-body") as HTMLElement;
      // The panel keeps one height (styles.css): growing with each block would push the end of the list above out of reach.
      // Told the same again whenever the pointer moves; drawing it again would take a control away mid-click.
      if (html !== infoHtml) {
        infoHtml = html;
        const used = body.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
        const at = used && [...body.querySelectorAll("button, select")].indexOf(used);
        const { scrollTop } = panel;
        const draw = () => (body.innerHTML = html || (roomsShown ? PLAN_INFO_HINT : BLOCK_INFO_HINT));
        if (subject && subject === infoSubject) redraw(body, draw);
        else draw();
        infoSubject = subject;
        panel.scrollTop = used ? scrollTop : 0;
        if (at !== null) body.querySelectorAll<HTMLElement>("button, select")[at]?.focus({ preventScroll: true });
        paintMaterialIcons(body);
      }
      named = { name, held };
      paintNameLine();
    },
    renameOpen: () => title.start(),
    toggleCollections() {
      const stamp = selectedStamp();
      if (stamp) keepIn?.press(stamp.id);
    },
    openBook() {
      book?.open();
    },
    toggleStar() {
      const stamp = selectedStamp();
      if (stamp) setKept("favorites", stamp.id, !state.favorites.includes(stamp.id));
    },
    setSettings(stampId, rows, blockKinds) {
      const stamp = catalog.stamps.find((item) => item.id === stampId);
      if (!stamp) return;
      stamp.settings = rows;
      stamp.blockKinds = blockKinds;
      arrivedId = stampId;
      if (state.selectedId === stampId) renderMaterials();
    },
    setSwaps(stampId, info, swapped) {
      const stamp = byId.get(stampId);
      if (stamp) stamp.swapped = swapped;
      swapInfo = info;
      swapPicker.update(info);
    },
    setMode(next, floor = "") {
      floorName = floor;
      root.querySelector<HTMLElement>('[data-scope="floor"]')!.title = floor;
      if (next === mode) return applyListView();
      leftOn[mode] = currentListView();
      mode = next;
      orderTabs();
      const left = leftOn[mode] ?? currentListView();
      const view = TABS[mode].includes(left) ? left : TABS[mode][0];
      if (view === currentListView()) applyListView();
      else setListView(view);
    },
    setRooms(info) {
      showRooms(info);
      if (roomsShown !== Boolean(info?.rooms.length)) {
        roomsShown = !roomsShown;
        paintNameLine();
        if (!infoHtml) root.querySelector("#hud-info-body")!.innerHTML = roomsShown ? PLAN_INFO_HINT : BLOCK_INFO_HINT;
      }
      paintMaterialIcons(root.querySelector("#hud-rooms")!);
    },
    setPlans: (info) => showPlans?.(info),
    setFurnish(info) {
      showFurnish?.(info);
    },
    setFloorList(list) {
      floorList = list;
    },
    setExtras(stampId, extras, later = false) {
      const stamp = byId.get(stampId);
      if (!stamp) return;
      stamp.extras = extras;
      if (!later && state.selectedId === stampId) renderMaterials();
    },
    setDesign(info) {
      designInfo = info;
      designPanel.update(info);
    },
    designBlock(id) {
      const phone = document.documentElement.hasAttribute("data-phone");
      const swapping = listsPanel.classList.contains("picking");
      designPanel.choose(id);
      const row = () => root.querySelector<HTMLElement>(`#hud-design-blocks li.picked[data-design-block="${CSS.escape(id)}"]`);
      // On a phone the lists are a long way from the build, so swapping goes on with the block tapped, if it can be swapped.
      if (phone && swapping) return row() ? designPanel.swap() : undefined;
      swapPicker.close();
      // A block clicked in the view shows its row, whatever the filter says, and clear of the tabs that stay on top.
      if (row()?.hidden) blockFilter.clear();
      row()?.scrollIntoView({ block: phone ? "center" : "nearest" });
    },
    saveAsNew,
    setChanges,
    toggleSwapMode() {
      if (currentListView() !== "design") setSwapMode(!swapMode);
      else if (listsPanel.classList.contains("picking")) swapPicker.close();
      else designPanel.swap();
    },
    highlightMaterial(itemId, settingLabels = []) {
      const next = itemId || "";
      if (next === hoveredItemId && settingLabels.join("\n") === hoveredSettings.join("\n")) return;
      hoveredItemId = next;
      hoveredSettings = settingLabels;
      applyMaterialHover(true);
    },
  };
}
