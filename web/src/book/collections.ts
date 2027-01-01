/**
 * Collections: your own named groups of stamps ("Castle build", "Clocks to try"), shown from this browser's copy; kept.ts keeps it the same as the server's.
 * A stamp can sit in any number of them. Favorites is kept apart, as it is always there; one list ticks them all (keepIn.ts).
 */

export type Collection = { id: string; name: string; ids: string[] };

export const COLLECTIONS_KEY = "stamp-book:collections";
/** Navigation tabs for a collection are this prefix plus its id, next to "favorites" and the categories. */
export const COLLECTION_TAB = "c:";

export const collectionTab = (id: string) => `${COLLECTION_TAB}${id}`;
export const collectionIdOf = (tab: string) => (tab.startsWith(COLLECTION_TAB) ? tab.slice(COLLECTION_TAB.length) : null);

export function readCollections(storage: Pick<Storage, "getItem"> = localStorage): Collection[] {
  try {
    const raw = JSON.parse(storage.getItem(COLLECTIONS_KEY) || "[]");
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((item) => item && typeof item.id === "string" && typeof item.name === "string" && Array.isArray(item.ids))
      .map((item) => ({ id: item.id, name: item.name, ids: item.ids.filter((id: unknown) => typeof id === "string") }));
  } catch {
    return [];
  }
}

export function writeCollections(list: Collection[], storage: Pick<Storage, "setItem"> = localStorage): void {
  try {
    storage.setItem(COLLECTIONS_KEY, JSON.stringify(list));
  } catch {
    /* keeps them for this visit */
  }
}

/** A short id from the name, made unique among the others: "Castle build" → "castle-build", then "castle-build-2". */
export function collectionId(name: string, taken: Iterable<string>): string {
  const base = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32) || "collection";
  const used = new Set(taken);
  if (!used.has(base)) return base;
  let n = 2;
  while (used.has(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}

/** The trimmed name, or an error to show: empty, too long, or already used (ignoring case). */
export function checkCollectionName(name: string, list: Collection[], except?: string): string | null {
  const clean = name.trim();
  if (!clean) return "Give it a name";
  if (clean.length > 40) return "Keep it under 40 letters";
  if (list.some((item) => item.id !== except && item.name.toLowerCase() === clean.toLowerCase())) return "You already have one called that";
  return null;
}

export function addCollection(list: Collection[], name: string, ids: string[] = []): { list: Collection[]; made: Collection } {
  const made = { id: collectionId(name, list.map((item) => item.id)), name: name.trim(), ids: [...new Set(ids)] };
  return { list: [...list, made], made };
}

export function renameCollection(list: Collection[], id: string, name: string): Collection[] {
  return list.map((item) => (item.id === id ? { ...item, name: name.trim() } : item));
}

export function removeCollection(list: Collection[], id: string): Collection[] {
  return list.filter((item) => item.id !== id);
}

/** Put the stamp in or take it out; value omitted flips it. */
export function setMember(list: Collection[], id: string, stampId: string, value?: boolean): Collection[] {
  return list.map((item) => {
    if (item.id !== id) return item;
    const has = item.ids.includes(stampId);
    const want = value ?? !has;
    if (want === has) return item;
    return { ...item, ids: want ? [...item.ids, stampId] : item.ids.filter((other) => other !== stampId) };
  });
}

/** Names of the collections a stamp is in, in list order. */
export function collectionsHolding(list: Collection[], stampId: string): Collection[] {
  return list.filter((item) => item.ids.includes(stampId));
}
