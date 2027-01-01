/**
 * Changes made to a stamp and not saved as a stamp of their own, kept in the browser as they are made. A page can go at
 * any time: a phone that wakes up loads it again, and so does a new version of the app.
 */
import type { SettingChanges } from "./blockSet";
import type { Swap, SwapChoice } from "./blockSwap";
import { type FloorEdit, withoutEmpty } from "./floorSwaps";
import { PATTERNS, type Texture, type TextureChoice } from "./texture";

export type Edits = { swaps: SwapChoice; textures: TextureChoice; floors: FloorEdit[]; settings: SettingChanges };

/** The build they were made in: cells mean nothing in another one. */
export type EditedBuild = { id: string; size?: string; blocks?: number };

const PREFIX = "stamp-book:edits:";

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const isCount = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0;
const only = <T>(value: unknown, fits: (entry: unknown) => entry is T): Record<string, T> =>
  isObject(value) ? Object.fromEntries(Object.entries(value).filter((entry): entry is [string, T] => fits(entry[1]))) : {};

const isText = (value: unknown): value is string => typeof value === "string";
const isSwap = (value: unknown): value is Swap => isObject(value) && isText(value.to) && ["boolean", "undefined"].includes(typeof value.held);
const isTexture = (value: unknown): value is Texture =>
  isObject(value) &&
  [value.base, value.size, value.grit, value.seed].every(Number.isFinite) &&
  isText(value.pattern) && value.pattern in PATTERNS &&
  Array.isArray(value.mix) && value.mix.every((part) => isObject(part) && isText(part.id) && Number.isFinite(part.weight));
const isTextureOrNone = (value: unknown): value is Texture | null => value === null || isTexture(value);

/** How many cells are off, then on, then off again, and so on. */
export function toRuns(cells: Uint8Array): number[] {
  const runs: number[] = [];
  let on = 0;
  let from = 0;
  for (let at = 0; at <= cells.length; at++) {
    if (at < cells.length && cells[at] === on) continue;
    runs.push(at - from);
    from = at;
    on = 1 - on;
  }
  return runs;
}

export function fromRuns(runs: number[]): Uint8Array {
  const cells = new Uint8Array(runs.reduce((sum, run) => sum + run, 0));
  let at = 0;
  runs.forEach((run, i) => cells.fill(i % 2, at, (at += run)));
  return cells;
}

/** As text to keep, or "" when nothing differs from the build. */
export function editsText({ size, blocks }: EditedBuild, { swaps, textures, floors, settings }: Edits): string {
  if (!Object.keys(swaps).length && !Object.keys(textures).length && !floors.length && !settings.size) return "";
  return JSON.stringify({ size, blocks, swaps, textures, floors: floors.map((floor) => ({ ...floor, cells: toRuns(floor.cells) })), settings: [...settings] });
}

/** What was kept for a build, or null when there is nothing that fits it. */
export function parseEdits(text: string | null, build: EditedBuild): Edits | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text || "null");
  } catch {
    return null;
  }
  if (!isObject(raw) || raw.size !== build.size || raw.blocks !== build.blocks) return null;
  const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
  const floors = list(raw.floors).flatMap((floor): FloorEdit[] =>
    isObject(floor) && isText(floor.key) && isText(floor.name) && Array.isArray(floor.cells) && floor.cells.every(isCount)
      ? [{ key: floor.key, name: floor.name, cells: fromRuns(floor.cells), swaps: only(floor.swaps, isSwap), textures: only(floor.textures, isTextureOrNone) }]
      : []);
  const settings = new Map(list(raw.settings).flatMap((entry) => (Array.isArray(entry) && isCount(entry[0]) ? [[entry[0], only(entry[1], isText)] as const] : [])));
  return { swaps: only(raw.swaps, isSwap), textures: only(raw.textures, isTexture), floors: withoutEmpty(floors), settings };
}

/** Reads a stamp's edits the first time it is opened, and writes them when they changed here. */
export function createKeptEdits(storage: Pick<Storage, "getItem" | "setItem" | "removeItem">) {
  /** What the browser has as far as this page knows, so that it only writes its own changes over another tab's. */
  const known = new Map<string, string>();
  return {
    /** Null too for a stamp that was read before: the page has its edits by then. */
    read(build: EditedBuild): Edits | null {
      if (known.has(build.id)) return null;
      let edits: Edits | null = null;
      try {
        edits = parseEdits(storage.getItem(PREFIX + build.id), build);
      } catch {
        /* blocked: nothing was kept */
      }
      known.set(build.id, edits ? editsText(build, edits) : "");
      return edits;
    },
    write(build: EditedBuild, edits: Edits): void {
      const text = editsText(build, edits);
      if (known.get(build.id) === text) return;
      known.set(build.id, text);
      try {
        if (text) storage.setItem(PREFIX + build.id, text);
        else storage.removeItem(PREFIX + build.id);
      } catch {
        /* full or blocked: holds for this visit */
      }
    },
  };
}
