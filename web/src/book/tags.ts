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

/** How many builds a search for each word finds, looking through the stamps once. */
function countSearches<T extends Tagged>(stamps: T[], words: string[], buildOf: (stamp: T) => string): Map<string, number> {
  const wanted = words.map((word) => ({ word, low: word.toLowerCase(), found: new Set<string>() }));
  if (wanted.length) {
    for (const stamp of stamps) {
      const text = searchText(stamp);
      for (const { low, found } of wanted) if (text.includes(low)) found.add(buildOf(stamp));
    }
  }
  return new Map(wanted.map(({ word, found }) => [word, found.size]));
}

/**
 * The tags on most builds here, or every one with `query` in it. A tag is a search, so its count is what that search
 * finds: here, or everywhere when it is next to alone here. One that all the builds here have would sort out nothing.
 * `buildOf` says which stamps here share a card.
 */
export function commonTags<T extends Tagged>(here: T[], everywhere: T[], query: string, most: number, buildOf: (stamp: T) => string = sharedCard): TagCount[] {
  const q = query.trim().toLowerCase();
  const { counts, builds } = q ? buildsPerTag(everywhere, sharedCard) : buildsPerTag(here, buildOf);
  const tags = [...counts]
    .filter(([tag, count]) => (q ? tag.toLowerCase().includes(q) : count > 1 && count < builds))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, most)
    .map(([tag]) => tag);
  const found = countSearches(here, tags, buildOf);
  const alone = here === everywhere ? [] : tags.filter((tag) => found.get(tag)! < 2);
  for (const [tag, count] of countSearches(everywhere, alone, sharedCard)) found.set(tag, count);
  return tags.map((tag) => ({ tag, count: found.get(tag)! })).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}
