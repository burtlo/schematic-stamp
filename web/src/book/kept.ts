/**
 * Favorites and collections as the book's server keeps them, in library/collections.json, so that every browser and the
 * game's voice mod have the same ones. A browser sends what changed, not the whole list, so two of them can change
 * different things. Both sides use applyChange.
 */
import { addCollection, collectionIdOf, removeCollection, renameCollection, setMember, type Collection } from "./collections";

export type Kept = { favorites: string[]; collections: Collection[] };
export type KeptChange =
  /** What a browser had before the server kept any; nothing is taken out. */
  | { do: "merge"; favorites: string[]; collections: Collection[] }
  | { do: "put"; tab: string; stamp: string; on: boolean }
  | { do: "make"; id: string; name: string; stamps: string[] }
  | { do: "rename"; id: string; name: string }
  | { do: "delete"; id: string };

const isText = (value: unknown, most: number): value is string => typeof value === "string" && value.length > 0 && value.length <= most;
const isStamp = (value: unknown): value is string => isText(value, 200) && /^[\w.-]+$/.test(value);
const isName = (value: unknown): value is string => isText(value, 200) && value.trim().length > 0 && value.trim().length <= 40;
const areStamps = (value: unknown): value is string[] => Array.isArray(value) && value.every(isStamp);
const isCollection = (value: any): value is Collection => value && isText(value.id, 60) && isName(value.name) && areStamps(value.ids);

/** Whether this is a list of favorites and collections. */
export const isKept = (value: any): value is Kept => value && areStamps(value.favorites) && Array.isArray(value.collections) && value.collections.every(isCollection);

export function isChange(value: any): value is KeptChange {
  switch (value?.do) {
    case "merge":
      return isKept(value);
    case "put":
      return isStamp(value.stamp) && typeof value.on === "boolean" && (value.tab === "favorites" || (isText(value.tab, 62) && collectionIdOf(value.tab) !== null));
    case "make":
      return isText(value.id, 60) && isName(value.name) && areStamps(value.stamps);
    case "rename":
      return isText(value.id, 60) && isName(value.name);
    case "delete":
      return isText(value.id, 60);
    default:
      return false;
  }
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Put these stamps in the collection of that name, made when there is none. */
function withCollection(list: Collection[], { id, name, ids }: Collection): Collection[] {
  const there = list.find((item) => sameName(item.name, name));
  if (there) return ids.reduce((all, stamp) => setMember(all, there.id, stamp, true), list);
  if (list.some((item) => item.id === id)) return addCollection(list, name, ids).list;
  return [...list, { id, name: name.trim(), ids: [...new Set(ids)] }];
}

export function applyChange(kept: Kept, change: KeptChange): Kept {
  const { favorites, collections } = kept;
  switch (change.do) {
    case "merge":
      return { favorites: [...new Set([...favorites, ...change.favorites])], collections: change.collections.reduce(withCollection, collections) };
    case "put": {
      if (change.tab !== "favorites") return { favorites, collections: setMember(collections, collectionIdOf(change.tab)!, change.stamp, change.on) };
      const others = favorites.filter((id) => id !== change.stamp);
      return { favorites: change.on ? (others.length < favorites.length ? favorites : [...others, change.stamp]) : others, collections };
    }
    case "make":
      return { favorites, collections: withCollection(collections, { id: change.id, name: change.name, ids: change.stamps }) };
    case "rename":
      if (collections.some((item) => item.id !== change.id && sameName(item.name, change.name))) return kept;
      return { favorites, collections: renameCollection(collections, change.id, change.name) };
    case "delete":
      return { favorites, collections: removeCollection(collections, change.id) };
  }
}

const UNSENT = "stamp-book:kept-unsent";
/** Set once what this browser had is on the server; until then the server's list does not replace it. */
const JOINED = "stamp-book:kept-joined";

type Unsent = { key: string; change: KeptChange };

export type KeptSync = { send: (change: KeptChange) => void; refresh: () => void };

/**
 * Keeps this browser's favorites and collections the same as the server's. What could not be sent is kept and sent with
 * the next change. Where there is no server that keeps them, this browser goes on alone.
 */
export function syncKept({
  mine,
  adopt,
  storage = localStorage,
  ask = (body) => fetch("/import/kept", body === undefined ? undefined : { method: "POST", headers: { "x-stamp-import": "1" }, body }),
}: {
  mine: () => Kept;
  adopt: (kept: Kept) => void;
  storage?: Pick<Storage, "getItem" | "setItem">;
  ask?: (body?: string) => Promise<Pick<Response, "ok" | "json">>;
}): KeptSync {
  const unsent = (): Unsent[] => {
    try {
      const list = JSON.parse(storage.getItem(UNSENT) || "[]");
      return Array.isArray(list) ? list.filter((item) => item && isText(item.key, 80) && isChange(item.change)) : [];
    } catch {
      return [];
    }
  };
  const keep = (list: Unsent[]) => {
    try {
      storage.setItem(UNSENT, JSON.stringify(list));
    } catch {
      /* no room: the next change that gets through is enough */
    }
  };
  let busy = false;
  let again = false;
  async function run(): Promise<void> {
    if (busy) {
      again = true;
      return;
    }
    busy = true;
    try {
      const joined = storage.getItem(JOINED) === "1";
      const list = unsent();
      const changes: KeptChange[] = joined ? list.map(({ change }) => change) : [{ do: "merge", ...mine() }];
      const reply = await ask(changes.length ? JSON.stringify({ changes }) : undefined);
      const kept: unknown = reply.ok ? await reply.json() : null;
      if (!isKept(kept)) return;
      if (!joined) storage.setItem(JOINED, "1");
      const sent = new Set(list.map(({ key }) => key));
      const left = unsent().filter(({ key }) => !sent.has(key));
      keep(left);
      adopt(left.reduce((all, { change }) => applyChange(all, change), kept));
      if (left.length) again = true;
    } catch {
      /* not reached; tried again with the next change */
    } finally {
      busy = false;
      if (again) {
        again = false;
        void run();
      }
    }
  }
  void run();
  return {
    send(change) {
      keep([...unsent(), { key: `${Date.now()}-${Math.random().toString(36).slice(2)}`, change }]);
      void run();
    },
    refresh: () => void run(),
  };
}
