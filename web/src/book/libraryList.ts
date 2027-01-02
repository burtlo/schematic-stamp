/** The list of stamps: which are shown, in what order and at what size, and where the arrow keys go. */
import { collectionIdOf } from "./collections";
import { searchText } from "./tags";
import { type Stamp } from "./catalog";

export type LibraryLayout = "grid" | "list";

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

export const USUAL_SIZE = 2;

/** A size that exists, from whatever was stored or asked for. */
export function librarySize(value: unknown): number {
  const last = LIBRARY_SIZES.grid.length - 1;
  return typeof value === "number" && Number.isFinite(value) ? Math.min(last, Math.max(0, Math.round(value))) : USUAL_SIZE;
}

export const ARROW_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]);

export function esc(value: string): string {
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

export const footprint = (stamp: Stamp) => (stamp.fit ? stamp.fit[0] * stamp.fit[2] : Infinity);

export const volume = (stamp: Stamp) => (stamp.fit ? stamp.fit[0] * stamp.fit[1] * stamp.fit[2] : Infinity);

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
