import { itemIdFromState } from "../schem/itemId";
import { baseName } from "../schem/meshBuild";

/** One kind of block in a build, by the item you place for it, and how many cells it fills. */
export type BlockRow = { id: string; count: number };

/** Every kind of block in a build, most common first, leaving out air and the like. */
export function blockRows(blocks: ArrayLike<number>, palette: string[], empty: ReadonlySet<string>): BlockRow[] {
  const cells = new Array<number>(palette.length).fill(0);
  for (let i = 0; i < blocks.length; i++) cells[blocks[i]]++;
  const counts = new Map<string, number>();
  palette.forEach((state, index) => {
    if (!cells[index] || empty.has(state) || empty.has(baseName(state))) return;
    const id = itemIdFromState(state);
    counts.set(id, (counts.get(id) ?? 0) + cells[index]);
  });
  return [...counts].map(([id, count]) => ({ id, count })).sort((a, b) => b.count - a.count || a.id.localeCompare(b.id));
}

/**
 * Which kinds of block are shown. Lasts for the visit and carries across stamps: normally everything
 * is shown except the kinds hidden; after `solo`, nothing is shown except the kinds picked.
 */
export type BlockFilter = {
  shown: (id: string) => boolean;
  set: (id: string, shown: boolean) => void;
  /** Show only this kind; on the kind already alone, go back to what was hidden before. */
  solo: (id: string) => void;
  showAll: () => void;
  /** Kinds hidden one by one; empty while only some are shown. */
  hidden: () => string[];
  /** The kinds shown when only some are, else null. */
  only: () => string[] | null;
  active: () => boolean;
};

export function createBlockFilter(): BlockFilter {
  const hidden = new Set<string>();
  let only: Set<string> | null = null;
  let soloed = "";
  return {
    shown: (id) => (only ? only.has(id) : !hidden.has(id)),
    set(id, shown) {
      if (only ? shown : !shown) (only ?? hidden).add(id);
      else (only ?? hidden).delete(id);
    },
    solo(id) {
      only = only && soloed === id ? null : new Set([id]);
      soloed = only ? id : "";
    },
    showAll() {
      hidden.clear();
      only = null;
      soloed = "";
    },
    hidden: () => (only ? [] : [...hidden]),
    only: () => (only ? [...only] : null),
    active: () => only !== null || hidden.size > 0,
  };
}

/** For each palette entry, whether its kind of block is hidden. */
export function hiddenStates(palette: string[], filter: Pick<BlockFilter, "shown">): boolean[] {
  return palette.map((state) => !filter.shown(itemIdFromState(state)));
}
