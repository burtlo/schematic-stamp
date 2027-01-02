/**
 * Search by block: which stamps use a given block. The index (blocks.json, written beside catalog.json)
 * is fetched the first time someone types in the search box, so opening the book stays as fast as before.
 */

export type BlockIndexFile = { blocks: [string, string][]; uses: number[][] };

export type BlockIndex = {
  /** Block id → its name, in the order blocks.json lists them. */
  names: Map<string, string>;
  /** Block id → ids of the stamps that use it. */
  stampsWith: Map<string, Set<string>>;
};

export type BlockSuggestion = { id: string; name: string; count: number };

/** Join blocks.json to the catalog; null when they were built from different libraries (row counts differ). */
export function buildBlockIndex(file: BlockIndexFile, stampIds: string[]): BlockIndex | null {
  if (!file || !Array.isArray(file.blocks) || !Array.isArray(file.uses) || file.uses.length !== stampIds.length) return null;
  const names = new Map<string, string>();
  const stampsWith = new Map<string, Set<string>>();
  for (const [id, name] of file.blocks) {
    names.set(id, name);
    stampsWith.set(id, new Set());
  }
  file.uses.forEach((row, index) => {
    for (const blockIndex of row) {
      const block = file.blocks[blockIndex];
      if (block) stampsWith.get(block[0])!.add(stampIds[index]);
    }
  });
  return { names, stampsWith };
}

let request: Promise<BlockIndex | null> | null = null;

/** Fetch and join the index once; later calls share the answer. */
export function loadBlockIndex(stampIds: () => string[], url = "/blocks.json"): Promise<BlockIndex | null> {
  request ??= fetch(url)
    .then((res) => (res.ok ? res.json() : null))
    .then((file: BlockIndexFile | null) => (file ? buildBlockIndex(file, stampIds()) : null))
    .catch(() => null);
  return request;
}

/** "minecraft:copper_bulb" → "copper bulb", for matching what people type. */
const plainId = (id: string) => id.replace(/^minecraft:/, "").replaceAll("_", " ");

/**
 * Blocks whose name or id matches the query, ranked: names that start with it, then words that start
 * with it, then anywhere; ties go to the block more stamps use. `within` counts only stamps in view, and stamps with
 * the same `buildOf` count once, as they share a card. Nothing is suggested for fewer than `least` letters.
 */
export function suggestBlocks(index: BlockIndex, query: string, limit = 6, within?: Set<string>, skip: string[] = [], buildOf?: (stampId: string) => string, least = 2): BlockSuggestion[] {
  const q = query.trim().toLowerCase().replace(/^minecraft:/, "").replaceAll("_", " ");
  if (q.length < least) return [];
  const found: (BlockSuggestion & { rank: number })[] = [];
  for (const [id, name] of index.names) {
    if (skip.includes(id)) continue;
    const lower = name.toLowerCase();
    const plain = plainId(id);
    let rank = -1;
    if (lower.startsWith(q) || plain.startsWith(q)) rank = 0;
    else if (lower.split(/\s+/).some((word) => word.startsWith(q))) rank = 1;
    else if (lower.includes(q) || plain.includes(q)) rank = 2;
    if (rank < 0) continue;
    const users = index.stampsWith.get(id)!;
    let count = users.size;
    if (within || buildOf) {
      const counted = new Set<string>();
      for (const stampId of users) if (!within || within.has(stampId)) counted.add(buildOf ? buildOf(stampId) : stampId);
      count = counted.size;
    }
    if (count) found.push({ id, name, count, rank });
  }
  return found
    .sort((a, b) => a.rank - b.rank || b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, limit)
    .map(({ id, name, count }) => ({ id, name, count }));
}

/** Ids of the stamps that use every one of the blocks (an empty list matches nothing). */
export function stampsUsingAll(index: BlockIndex, blockIds: string[]): Set<string> {
  if (!blockIds.length) return new Set();
  const sets = blockIds.map((id) => index.stampsWith.get(id) ?? new Set<string>()).sort((a, b) => a.size - b.size);
  const result = new Set<string>();
  for (const stampId of sets[0]) if (sets.every((set) => set.has(stampId))) result.add(stampId);
  return result;
}
