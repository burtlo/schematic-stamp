/** The stamps opened last, newest first, kept between visits for the start page. */
const RECENT_KEY = "schematic-stamp-recent";
export const RECENT_COUNT = 24;

export function readRecent(storage: Pick<Storage, "getItem"> = localStorage): string[] {
  try {
    const kept: unknown = JSON.parse(storage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(kept) ? kept.filter((id): id is string => typeof id === "string").slice(0, RECENT_COUNT) : [];
  } catch {
    return [];
  }
}

export function writeRecent(recent: string[], storage: Pick<Storage, "setItem"> = localStorage): void {
  try {
    storage.setItem(RECENT_KEY, JSON.stringify(recent));
  } catch {
    // Full or blocked: remembered until the page closes.
  }
}

/** Put a stamp first. `same` says which others are the same build in other blocks: only the last palette opened stays. */
export function addRecent(recent: string[], id: string, same: (other: string) => boolean = () => false): string[] {
  return [id, ...recent.filter((other) => other !== id && !same(other))].slice(0, RECENT_COUNT);
}
