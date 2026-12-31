/**
 * The colour behind the drawn pictures, set for a category, a collection, Favorites, a tag or everything, so that small
 * decorations tell themselves apart from large builds. Kept in this browser, like the collections.
 * No picture is drawn again: the filter that traces the build (pictureOutline.ts) lays it on another colour.
 */
import type { Collection } from "./collections";

/** Mid tones, so the white line around a build shows on each. The first is what the pictures are drawn on. */
export const BACKDROPS = [
  { id: "sky", name: "Sky", rgb: "120,166,255" },
  { id: "teal", name: "Teal", rgb: "86,184,184" },
  { id: "meadow", name: "Meadow", rgb: "116,184,120" },
  { id: "honey", name: "Honey", rgb: "226,178,88" },
  { id: "clay", name: "Clay", rgb: "214,136,100" },
  { id: "rose", name: "Rose", rgb: "228,140,164" },
  { id: "lilac", name: "Lilac", rgb: "164,142,224" },
  { id: "stone", name: "Stone", rgb: "134,144,160" },
] as const;

export type BackdropId = (typeof BACKDROPS)[number]["id"];
/** What is set, by place: a library tab ("barrels", "favorites", "c:castle"), "tag:interior", or "all". */
export type Backdrops = { on: boolean; colors: Record<string, BackdropId> };

export const BACKDROPS_KEY = "stamp-book:backdrops";
export const EVERYWHERE = "all";
export const tagPlace = (tag: string) => `tag:${tag.toLowerCase()}`;

const known = (id: unknown): id is BackdropId => BACKDROPS.some((color) => color.id === id);

export function readBackdrops(storage: Pick<Storage, "getItem"> = localStorage): Backdrops {
  try {
    const raw = JSON.parse(storage.getItem(BACKDROPS_KEY) || "{}");
    return { on: raw?.on !== false, colors: Object.fromEntries(Object.entries(raw?.colors ?? {}).filter(([, id]) => known(id))) as Backdrops["colors"] };
  } catch {
    return { on: true, colors: {} };
  }
}

export function writeBackdrops(set: Backdrops, storage: Pick<Storage, "setItem"> = localStorage): void {
  try {
    storage.setItem(BACKDROPS_KEY, JSON.stringify(set));
  } catch {
    /* keeps them for this visit */
  }
}

/** Choose a place's colour, or with null let it follow the rest again. */
export function setBackdrop(set: Backdrops, place: string, id: BackdropId | null): Backdrops {
  const { [place]: _, ...others } = set.colors;
  return { on: id ? true : set.on, colors: id ? { ...others, [place]: id } : others };
}

/** A place's own colour, or the one for everything. */
export function placeBackdrop(set: Backdrops, place: string): BackdropId {
  return (set.on && (set.colors[place] ?? set.colors[EVERYWHERE])) || "sky";
}

/**
 * The colour behind a stamp: what you put together yourself says more than a tag, and a tag more than the category.
 * In a collection with a colour everything has that colour, whatever else it is in.
 */
export function stampBackdrop(
  set: Backdrops,
  stamp: { id: string; category: string; tags?: string[] },
  { collections, favorites, here }: { collections: Collection[]; favorites: string[]; here: string },
): BackdropId {
  if (!set.on || !Object.keys(set.colors).length) return "sky";
  const kept = [...collections.map((item) => ({ place: `c:${item.id}`, ids: item.ids })), { place: "favorites", ids: favorites }];
  const mine = kept.filter(({ place, ids }) => set.colors[place] && ids.includes(stamp.id)).map(({ place }) => place);
  const places = [...mine.filter((place) => place === here), ...mine, ...(stamp.tags ?? []).map(tagPlace), stamp.category, EVERYWHERE];
  return set.colors[places.find((place) => set.colors[place]) ?? ""] ?? "sky";
}

type Painted = { id: string };
let colorOf: (key: string) => BackdropId = () => "sky";
const placeKey = (place: string) => `place ${place}`;

/** Say how to look a colour up: for a stamp by its id, for a place by its name. */
export function mountBackdrops(stamp: (id: string) => BackdropId, place: (place: string) => BackdropId): void {
  colorOf = (key) => (key.startsWith("place ") ? place(key.slice(6)) : stamp(key));
  if (document.getElementById("backdrop-colors")) return;
  const style = document.createElement("style");
  style.id = "backdrop-colors";
  style.textContent = BACKDROPS.map(({ id, rgb }) =>
    `${id === "sky" ? ":root, " : ""}[data-backdrop="${id}"]{--backdrop:rgb(${rgb});${[1, 2, 3].map((width) => `--outline-${width}:url(#picture-outline-${width}${id === "sky" ? "" : `-${id}`});`).join("")}}`).join("\n");
  document.head.append(style);
}

const attrs = (key: string) => ` data-backdrop-for="${key.replace(/[&"<]/g, (ch) => `&#${ch.charCodeAt(0)};`)}" data-backdrop="${colorOf(key)}"`;
/** For the tag around a stamp's picture. */
export const backdropAttrs = (stamp: Painted) => attrs(stamp.id);
export const placeBackdropAttrs = (place: string) => attrs(placeKey(place));

/** The same for an element that shows one stamp after another. */
export function paintBackdrop(el: HTMLElement, stamp: Painted): void {
  el.dataset.backdropFor = stamp.id;
  el.dataset.backdrop = colorOf(stamp.id);
}

/** Give everything on screen the colour it should have now, without drawing it again. */
export function repaintBackdrops(): void {
  for (const el of document.querySelectorAll<HTMLElement>("[data-backdrop-for]")) {
    const color = colorOf(el.dataset.backdropFor!);
    if (el.dataset.backdrop !== color) el.dataset.backdrop = color;
  }
}
