import type { Stamp } from "./stampBook";

type Tagged = Pick<Stamp, "id" | "name" | "category"> & Partial<Pick<Stamp, "tags" | "words" | "facts" | "paletteBlocks" | "shape">>;

/** The palettes of a build share a card. */
const sharedCard = (stamp: Tagged) => stamp.shape ?? stamp.id;

/** A tag and how many builds choosing it shows. */
export type TagCount = { tag: string; count: number };

/** Everything about a stamp the search box looks through, in lower case. */
export function searchText(stamp: Tagged): string {
  const facts = (stamp.facts || []).map((row) => row[1]).join(" ");
  return `${stamp.name} ${stamp.id} ${stamp.category.replaceAll("_", " ")} ${[...(stamp.tags || []), ...(stamp.words || [])].join(" ")} ${stamp.paletteBlocks ?? ""} ${facts}`.toLowerCase();
}

/** How many builds have each tag. */
function buildsPerTag<T extends Tagged>(stamps: T[], buildOf: (stamp: T) => string): { counts: Map<string, number>; builds: number } {
  const builds = new Set<string>();
  const byTag = new Map<string, Set<string>>();
  for (const stamp of stamps) {
    const build = buildOf(stamp);
    builds.add(build);
    for (const tag of stamp.tags || []) {
      if (!byTag.has(tag)) byTag.set(tag, new Set());
      byTag.get(tag)!.add(build);
    }
  }
  return { counts: new Map([...byTag].map(([tag, found]) => [tag, found.size])), builds: builds.size };
}

/**
 * The tags on most builds here, or every one with `query` in it, each with how many builds choosing it shows: here, or
 * everywhere when it would be next to alone here. One that all the builds here have would sort out nothing, unless it is
 * `chosen` already, so that it can be taken off. `buildOf` says which stamps here share a card.
 */
export function commonTags<T extends Tagged>(here: T[], everywhere: T[], query: string, most: number, buildOf: (stamp: T) => string = sharedCard, chosen: string[] = []): TagCount[] {
  const q = query.trim().toLowerCase();
  const { counts, builds } = buildsPerTag(here, buildOf);
  const all = q && here !== everywhere ? buildsPerTag(everywhere, sharedCard).counts : counts;
  return [...all]
    .filter(([tag, count]) => (q ? tag.toLowerCase().includes(q) : chosen.includes(tag) || (count > 1 && count < builds)))
    .map(([tag, count]) => ({ tag, count: chosen.includes(tag) || (counts.get(tag) ?? 0) > 1 ? counts.get(tag) ?? 0 : count }))
    .sort((a, b) => Number(chosen.includes(b.tag)) - Number(chosen.includes(a.tag)) || b.count - a.count || a.tag.localeCompare(b.tag))
    .slice(0, most);
}
