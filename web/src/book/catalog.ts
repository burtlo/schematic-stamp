/** What a stamp is, as the catalog lists it, and what is read of it later: its own file and its blocks. */
import { picturesOf, type PhotoInfo } from "./photos";
import { type SettingsRow, type StampBlockNote } from "../schem/blockSettings";
import { type BlockRow } from "../viewer/visibility";
import { type SourceInfo } from "./sharePack";
import { readSteps, type BuildStep, type StepItem } from "../viewer/buildSteps";
import { type SwappedRow } from "../viewer/blockSwap";

/** How strictly a block must match: absent means exactly this block. */
export type MaterialRole = "power" | "any";

export type MaterialRow = { id: string; name: string; count: number; role?: MaterialRole };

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

export type StampJson = {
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

export const materialRequests = new Map<string, Promise<void>>();

/** Stamps whose materials.json and stamp.json have arrived. */
export const materialsLoaded = new Set<string>();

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
