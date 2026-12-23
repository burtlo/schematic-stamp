/**
 * Trying another solid block in a build: which cells may change, what replaces them, and the lists that follow.
 * The loaded schematic is never edited; a swapped copy is drawn, and saving sends the changed cells.
 */
import { baseName } from "../schem/meshBuild";
import { parseState, toItemId } from "../schem/itemId";
import { idxXyz, type SchematicVolume } from "../schem/parseSchem";

export type SolidBlock = {
  /** Block id, e.g. "minecraft:oak_log". */
  id: string;
  name: string;
  /** The state it is placed in, e.g. "minecraft:oak_log[axis=y]". */
  state: string;
  /** An ordinary building block, so a build's own copies of it may be swapped too. */
  plain: boolean;
};

/** One kind of solid block in a build and the cells it may be swapped in. */
export type SwapSource = {
  id: string;
  cells: number[];
  /** How many of the cells touch redstone, which the shopping list counts apart. */
  power: number;
};

/** From block id to the block id shown instead. */
export type SwapChoice = Record<string, string>;

/** Blocks moved from one shopping-list row to another. */
export type SwappedRow = { from: string; to: string; toName: string; power: number; any: number };

const REDSTONE_PART =
  /^minecraft:(redstone_wire|redstone_torch|redstone_wall_torch|repeater|comparator|lever|observer|target|daylight_detector|tripwire_hook|sculk_sensor|calibrated_sculk_sensor|lightning_rod|.+_button|.+_pressure_plate)$/;
const PISTON_PART = /^minecraft:(piston|sticky_piston|piston_head)$/;
const SCULK_SENSOR = /^minecraft:(calibrated_)?sculk_sensor$/;
const WOOL = /_wool$/;
const IMMOVABLE = /^minecraft:(obsidian|crying_obsidian)$/;

export function solidBlocks(rows: [string, string, number][] | undefined): SolidBlock[] {
  return (rows ?? []).map(([state, name, plain]) => ({ id: baseName(state), name, state, plain: plain === 1 }));
}

/**
 * The build's swappable solid blocks, most used first. Blocks touching a piston stay as built (as in
 * block_roles, tools/schem_io.py), and so does wool in a build with sculk sensors, where it blocks sound.
 */
export function swapSources(volume: SchematicVolume, isSolid: (id: string) => boolean): SwapSource[] {
  const { width, height, length, blocks, palette } = volume;
  const bases = palette.map(baseName);
  const quiet = usesAny(volume, SCULK_SENSOR);
  const swappable = bases.map((id) => isSolid(id) && !(quiet && WOOL.test(id)));
  const redstone = bases.map((id) => REDSTONE_PART.test(id));
  const piston = bases.map((id) => PISTON_PART.test(id));
  const found = new Map<string, SwapSource>();
  for (let y = 0; y < height; y++) {
    for (let z = 0; z < length; z++) {
      for (let x = 0; x < width; x++) {
        const cell = idxXyz(x, y, z, width, length);
        const kind = blocks[cell];
        if (!swappable[kind]) continue;
        const around = [
          x > 0 ? blocks[cell - 1] : -1,
          x < width - 1 ? blocks[cell + 1] : -1,
          z > 0 ? blocks[cell - width] : -1,
          z < length - 1 ? blocks[cell + width] : -1,
          y > 0 ? blocks[cell - width * length] : -1,
          y < height - 1 ? blocks[cell + width * length] : -1,
        ];
        if (around.some((other) => piston[other])) continue;
        const source = found.get(bases[kind]) ?? { id: bases[kind], cells: [], power: 0 };
        source.cells.push(cell);
        if (around.some((other) => redstone[other])) source.power++;
        found.set(source.id, source);
      }
    }
  }
  return [...found.values()].sort((a, b) => b.cells.length - a.cells.length);
}

function usesAny(volume: SchematicVolume, pattern: RegExp): boolean {
  const matches = volume.palette.map((state) => pattern.test(baseName(state)));
  return matches.includes(true) && volume.blocks.some((index) => matches[index]);
}

/** Why a block could stop this build working, or "". */
export function swapWarning(volume: SchematicVolume, to: string): string {
  if (WOOL.test(to) && usesAny(volume, SCULK_SENSOR)) return "Wool blocks sound, so the sculk sensors here may not hear.";
  if (IMMOVABLE.test(to) && usesAny(volume, PISTON_PART)) return "Pistons can't push this block.";
  return "";
}

/** The state to place for `block` where `state` stood: a pillar keeps the way it was lying. */
function placedState(block: SolidBlock, state: string): string {
  const { axis } = parseState(state).props;
  return axis && block.state.includes("axis=") ? block.state.replace(/axis=[xyz]/, `axis=${axis}`) : block.state;
}

/** The changed cells grouped by their new state, as drawn and as saved. */
export function swapCells(volume: SchematicVolume, sources: SwapSource[], choice: SwapChoice, solids: Map<string, SolidBlock>): { to: string; cells: number[] }[] {
  const byState = new Map<string, number[]>();
  for (const source of sources) {
    const block = solids.get(choice[source.id]);
    if (!block || block.id === source.id) continue;
    for (const cell of source.cells) {
      const to = placedState(block, volume.palette[volume.blocks[cell]]);
      const cells = byState.get(to) ?? [];
      cells.push(cell);
      byState.set(to, cells);
    }
  }
  return [...byState].map(([to, cells]) => ({ to, cells }));
}

/** A copy of the build with the swaps made; the same object when there are none. */
export function swapVolume(volume: SchematicVolume, swaps: { to: string; cells: number[] }[]): SchematicVolume {
  if (!swaps.length) return volume;
  const blocks = volume.blocks.slice();
  const palette = volume.palette.slice();
  for (const { to, cells } of swaps) {
    let index = palette.indexOf(to);
    if (index < 0) index = palette.push(to) - 1;
    for (const cell of cells) blocks[cell] = index;
  }
  return { ...volume, blocks, palette };
}

export function swappedRows(sources: SwapSource[], choice: SwapChoice, solids: Map<string, SolidBlock>): SwappedRow[] {
  return sources.flatMap((source) => {
    const block = solids.get(choice[source.id]);
    if (!block || block.id === source.id) return [];
    return [{ from: toItemId(source.id), to: toItemId(block.id), toName: block.name, power: source.power, any: source.cells.length - source.power }];
  });
}

/** Shopping-list rows after swapping. Lists outside Redstone have no roles, so their rows hold every count together. */
export function swapMaterials<Role extends string, Row extends { id: string; name: string; count: number; role?: Role }>(rows: Row[], swapped: SwappedRow[]): Row[] {
  if (!swapped.length) return rows;
  const out = rows.map((row) => ({ ...row }));
  const taken: { row: Row; to: string; name: string; count: number }[] = [];
  for (const { from, to, toName, power, any } of swapped) {
    for (const [role, count] of [["power", power], ["any", any]] as const) {
      const row = out.find((item) => item.id === from && item.role === role) ?? out.find((item) => item.id === from && !item.role);
      if (!row || !count) continue;
      const moved = Math.min(count, row.count);
      row.count -= moved;
      taken.push({ row, to, name: toName, count: moved });
    }
  }
  for (const { row, to, name, count } of taken) {
    const same = out.find((item) => item.id === to && item.role === row.role);
    if (same) same.count += count;
    else out.splice(out.indexOf(row), 0, { ...row, id: to, name, count });
  }
  return out.filter((row) => row.count > 0);
}

/** Blocks matching every word typed, best first: "cy con" finds Cyan Concrete. No text lists them all, kinds together. */
export function searchSolids(solids: SolidBlock[], query: string): SolidBlock[] {
  const words = query.toLowerCase().replaceAll("_", " ").split(/\s+/).filter(Boolean);
  if (!words.length) {
    const kind = (block: SolidBlock) => block.name.split(" ").pop()!;
    return [...solids].sort((a, b) => Number(b.plain) - Number(a.plain) || kind(a).localeCompare(kind(b)) || a.name.localeCompare(b.name));
  }
  const rank = (block: SolidBlock): number => {
    const parts = `${block.name} ${block.id.replace("minecraft:", "").replaceAll("_", " ")}`.toLowerCase().split(" ");
    let score = 0;
    for (const word of words) {
      const best = parts.includes(word) ? 0 : parts.some((part) => part.startsWith(word)) ? 1 : parts.some((part) => part.includes(word)) ? 3 : -1;
      if (best < 0) return -1;
      score += best;
    }
    return score;
  };
  return solids
    .map((block) => ({ block, score: rank(block) }))
    .filter((item) => item.score >= 0)
    .sort((a, b) => a.score - b.score || a.block.name.split(" ").length - b.block.name.split(" ").length || a.block.name.localeCompare(b.block.name))
    .map((item) => item.block);
}

const PREFERENCE_KEY = "stamp-book:solid-block";
const RECENT_LIMIT = 10;

/** The block someone likes to build with, used in every redstone stamp until they go back to as built. */
export type SolidPreference = { block: string | null; recent: string[] };

export function readPreference(): SolidPreference {
  try {
    const value = JSON.parse(localStorage.getItem(PREFERENCE_KEY) || "{}");
    const recent = Array.isArray(value.recent) ? value.recent.filter((id: unknown) => typeof id === "string") : [];
    return { block: typeof value.block === "string" ? value.block : null, recent };
  } catch {
    return { block: null, recent: [] };
  }
}

export function writePreference(value: SolidPreference): void {
  try {
    localStorage.setItem(PREFERENCE_KEY, JSON.stringify(value));
  } catch {
    /* keeps it for this visit */
  }
}

export function withRecent(value: SolidPreference, id: string): SolidPreference {
  return { ...value, recent: [id, ...value.recent.filter((other) => other !== id)].slice(0, RECENT_LIMIT) };
}

/**
 * What to show in a build: swaps picked for it, and the preferred block in place of its main solid block.
 * Only redstone stamps take the preference (elsewhere the blocks are the look), and not one saved with its
 * own blocks, nor one the block could break.
 */
export function chooseSwaps(
  volume: SchematicVolume,
  sources: SwapSource[],
  own: SwapChoice,
  preferred: string | null,
  stamp: { category: string; madeFrom?: string },
): SwapChoice {
  const main = sources[0]?.id;
  const carries = main && preferred && preferred !== main && takesPreference(stamp) && !swapWarning(volume, preferred);
  return { ...(carries ? { [main]: preferred } : {}), ...own };
}

export const takesPreference = (stamp: { category: string; madeFrom?: string }): boolean => stamp.category === "redstone" && !stamp.madeFrom;
