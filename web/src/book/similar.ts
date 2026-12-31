/** Builds like the one shown, and which of its tags are worth showing. */
import type { Stamp } from "./stampBook";

type Looked = Pick<Stamp, "id" | "category" | "name" | "tags" | "main" | "blocks" | "shape">;

/** Below this two builds only happen to share a little. */
const ENOUGH = 3;
/** Four times as many blocks is no longer about the same size. */
const SIZE_APART = Math.log(4);

const counted = new WeakMap<readonly Looked[], Map<string, number>>();

function tagCounts(all: readonly Looked[]): Map<string, number> {
  let counts = counted.get(all);
  if (!counts) {
    counts = new Map();
    for (const { tags } of all) for (const tag of new Set(tags)) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    counted.set(all, counts);
  }
  return counts;
}

/** The builds most like this one, best first: by tags (rare ones say more), main blocks, category and size. One of each build, in the palette nearest to this one. */
export function similarBuilds<T extends Looked>(stamp: T, all: readonly T[], most = 12): T[] {
  const counts = tagCounts(all);
  const own = stamp.shape ?? stamp.id;
  const weight = new Map([...new Set(stamp.tags)].map((tag) => [tag, Math.log(all.length / (counts.get(tag) ?? 1)) / Math.log(Math.max(2, all.length))]));
  const main = new Set(stamp.main);
  const best = new Map<string, { other: T; score: number }>();
  for (const other of all) {
    const key = other.shape ?? other.id;
    if (key === own) continue;
    let score = other.category === stamp.category ? 1 : 0;
    for (const tag of other.tags ?? []) score += 2 * (weight.get(tag) ?? 0);
    for (const block of other.main ?? []) if (main.has(block)) score += 1;
    if (stamp.blocks && other.blocks) score += 1.5 * Math.max(0, 1 - Math.abs(Math.log(other.blocks / stamp.blocks)) / SIZE_APART);
    if (score >= ENOUGH && score > (best.get(key)?.score ?? 0)) best.set(key, { other, score });
  }
  return [...best.values()].sort((a, b) => b.score - a.score).slice(0, most).map(({ other }) => other);
}

/** Tags that say something its name and category do not. */
export function tellingTags({ name, category, tags }: Looked): string[] {
  const said = ` ${name} ${category.replaceAll("_", " ")} `.toLowerCase();
  return [...new Set(tags)].filter((tag) => {
    const word = tag.replaceAll("_", " ").toLowerCase();
    return word && ![` ${word} `, ` ${word}s `].some((words) => said.includes(words));
  });
}
