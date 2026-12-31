/**
 * Trying other blocks in a build: which cells may change, what replaces them, and the lists that follow.
 * The loaded schematic is never edited; a swapped copy is drawn, and saving sends the changed cells.
 */
import { baseName, type McAssets } from "../schem/meshBuild";
import { parseState, toItemId } from "../schem/itemId";
import type { SchematicVolume } from "../schem/parseSchem";
import { textureCells, type TextureChoice } from "./texture";

/** A block on offer. */
export type SwapBlock = {
  /** The item you place it with, as the lists name it, e.g. "minecraft:redstone". */
  id: string;
  /** The block that makes, e.g. "minecraft:redstone_wire". */
  base: string;
  name: string;
  /** Blocks of one family take the same settings; "#2" and so on tells apart ones of a shape that do not. */
  family: string;
  /** A full block that carries power and stays where it is put. */
  solid: boolean;
  /** An ordinary building block, so a build's own copies of it may be swapped for a preferred one. */
  plain: boolean;
  /** Fills two spaces, like a door, so it can only replace its own kind. */
  twoCells: boolean;
};

/** The settings that change how a family's blocks look, and what each starts at. */
export type Family = { props: Record<string, string[]>; usual: Record<string, string> };

/** Every block on offer (tools/swap_blocks.py). */
export type SwapCatalog = {
  /** By item id. */
  blocks: Map<string, SwapBlock>;
  families: Record<string, Family>;
  /** From a block to the one its item makes on the side of another block: a torch's wall torch. */
  walls: Record<string, { base: string; family: string }>;
  familyOf: Map<string, string>;
  /** Shapes that only decorate, so a circuit works the same with any block of one. */
  looks: Set<string>;
  /** False when the exported assets are from before every block was offered. */
  complete: boolean;
};

/** One kind of block in a build and the cells it may be swapped in. */
export type SwapSource = {
  id: string;
  cells: number[];
  /** Solid blocks touching a piston, which stay as built unless asked for. */
  held: number[];
  /** How many of `cells` touch redstone, which the shopping list counts apart. */
  power: number;
  /** Those cells. */
  powered: number[];
  /** A solid block the build would work the same without. */
  solid: boolean;
  /** Each of its blocks fills two spaces, so only its own family can replace it. */
  twoCells: boolean;
};

/** What a kind of block is shown as; `held` takes in the ones touching a piston too. */
export type Swap = { to: string; held?: boolean };

/** From block id to what is shown instead. */
export type SwapChoice = Record<string, Swap>;

/** Items moved from one shopping-list row to another, by the row's role ("" for exact blocks). */
export type SwappedRow = { from: string; to: string; toName: string; solid: boolean; moves: Record<"power" | "any" | "", { take: number; give: number }> };

const REDSTONE_PART =
  /^minecraft:(redstone_wire|redstone_torch|redstone_wall_torch|repeater|comparator|lever|observer|target|daylight_detector|tripwire_hook|sculk_sensor|calibrated_sculk_sensor|lightning_rod|.+_button|.+_pressure_plate)$/;
const MACHINE_PART = /^minecraft:(.*piston|hopper|dropper|dispenser|crafter|redstone_block|redstone_lamp|note_block|tripwire|.*rail|.*copper_bulb|slime_block|honey_block|.*_door|.*_trapdoor|.*_fence_gate)$/;
const PISTON_PART = /^minecraft:(piston|sticky_piston|piston_head)$/;
const SCULK_SENSOR = /^minecraft:(calibrated_)?sculk_sensor$/;
const WOOL = /_wool$/;
const IMMOVABLE = /^minecraft:(obsidian|crying_obsidian)$/;
const FALLS = /^minecraft:(sand|red_sand|gravel|suspicious_sand|suspicious_gravel|.*concrete_powder|.*anvil|dragon_egg)$/;
/** Drawn from entities or made by another block, so not there to swap. */
const NOT_A_BLOCK = /^minecraft:(item_frame|glow_item_frame|piston_head|moving_piston)$/;
/** Settings worth keeping between blocks of different shapes. */
const CARRIED = ["facing", "axis", "half", "rotation"];
const SIDES = { north: [0, 0, -1], east: [1, 0, 0], south: [0, 0, 1], west: [-1, 0, 0] } as const;
/** Shapes that can stand in water, as HOLDS_WATER in tools/swap_blocks.py. */
const HOLDS_WATER = /^(stairs|slab|fence|wall|glass_pane|bars|trapdoor|leaves|chain|lantern|chest|grate|lightning_rod|sign|wall_sign|hanging_sign|wall_hanging_sign)$/;
/** Shapes that join the blocks beside them. */
const JOINS = /^(fence|wall|glass_pane|bars)$/;

export const shapeOf = (family: string | undefined): string => (family ?? "").split("#")[0];

export function swapCatalog(assets: Pick<McAssets, "solids" | "blocks" | "families" | "walls" | "looks">): SwapCatalog {
  const solids = new Map((assets.solids ?? []).map(([state, name, plain]) => [baseName(state), { state, name, plain: plain === 1 }]));
  const families: Record<string, Family> = { ...assets.families };
  let rows = assets.blocks;
  if (!rows) {
    rows = [...solids].map(([base, { state, name }]) => {
      const usual = parseState(state).props;
      const keys = Object.keys(usual);
      const family = ["solid", ...keys].join("#");
      families[family] = { usual, props: Object.fromEntries(keys.map((key) => [key, key === "axis" ? ["x", "y", "z"] : [usual[key]]])) };
      return [base, base, name, family];
    });
  }
  const blocks = new Map(rows.map(([id, base, name, family]) => [id, { id, base, name, family, solid: solids.has(base), plain: solids.get(base)?.plain === true, twoCells: TWO_CELLS.test(Object.values(families[family]?.usual ?? {}).join()) }]));
  const walls = Object.fromEntries(Object.entries(assets.walls ?? {}).map(([base, [wall, family]]) => [base, { base: wall, family }]));
  const familyOf = new Map([...blocks.values(), ...Object.values(walls)].map(({ base, family }) => [base, family]));
  return { blocks, families, walls, familyOf, looks: new Set(assets.looks ?? ["solid"]), complete: Boolean(assets.blocks) };
}

/** The half or part that a block filling two spaces starts at. */
const TWO_CELLS = /(^|,)(lower|foot)(,|$)/;

function fillsTwo(state: string): boolean {
  const { half, part } = parseState(state).props;
  return half === "upper" || half === "lower" || part === "foot" || part === "head";
}

/**
 * The build's blocks that can be swapped, most used first. `isSolid` says which may give way to a preferred
 * block: not wool in a build with sculk sensors, where it blocks sound.
 */
export function swapSources(volume: SchematicVolume, isSolid: (id: string) => boolean, empty: ReadonlySet<string> = new Set(["minecraft:air"])): SwapSource[] {
  const { width, height, length, blocks, palette } = volume;
  const layer = width * length;
  const bases = palette.map(baseName);
  const quiet = usesAny(volume, SCULK_SENSOR);
  const skipped = palette.map((state, i) => empty.has(bases[i]) || NOT_A_BLOCK.test(bases[i]) || (PISTON_PART.test(bases[i]) && parseState(state).props.extended === "true"));
  const solid = bases.map((id) => isSolid(id) && !(quiet && WOOL.test(id)));
  const redstone = bases.map((id) => REDSTONE_PART.test(id));
  const piston = bases.map((id) => PISTON_PART.test(id));
  const kinds = palette.map((state, i): SwapSource => ({ id: toItemId(bases[i]), cells: [], held: [], power: 0, powered: [], solid: solid[i], twoCells: fillsTwo(state) }));
  const found = new Map<string, SwapSource>();
  for (let cell = 0; cell < blocks.length; cell++) {
    const kind = blocks[cell];
    if (skipped[kind] ?? true) continue;
    let source = found.get(kinds[kind].id);
    if (!source) found.set(kinds[kind].id, (source = kinds[kind]));
    if (!solid[kind]) {
      source.cells.push(cell);
      continue;
    }
    const x = cell % width;
    const y = Math.floor(cell / layer);
    const z = Math.floor(cell / width) % length;
    const around = [
      x > 0 ? blocks[cell - 1] : -1,
      x < width - 1 ? blocks[cell + 1] : -1,
      z > 0 ? blocks[cell - width] : -1,
      z < length - 1 ? blocks[cell + width] : -1,
      y > 0 ? blocks[cell - layer] : -1,
      y < height - 1 ? blocks[cell + layer] : -1,
    ];
    if (around.some((other) => piston[other])) source.held.push(cell);
    else {
      source.cells.push(cell);
      if (around.some((other) => redstone[other])) source.power = source.powered.push(cell);
    }
  }
  return [...found.values()].sort((a, b) => b.cells.length + b.held.length - (a.cells.length + a.held.length));
}

function usesAny(volume: SchematicVolume, pattern: RegExp): boolean {
  const matches = volume.palette.map((state) => pattern.test(baseName(state)));
  return matches.includes(true) && volume.blocks.some((index) => matches[index]);
}

/** Why a block could stop this build working wherever it goes, or "". */
export function swapWarning(volume: SchematicVolume, to: string): string {
  if (WOOL.test(to) && usesAny(volume, SCULK_SENSOR)) return "Wool blocks sound, so the sculk sensors here may not hear.";
  if (IMMOVABLE.test(to) && usesAny(volume, PISTON_PART)) return "Pistons can't push this block.";
  return "";
}

const sameFamily = (catalog: SwapCatalog, a: string, b: string) => a === b || (catalog.familyOf.has(a) && catalog.familyOf.get(a) === catalog.familyOf.get(b));

/** Everything to know about one swap before keeping it. */
export function swapWarnings(volume: SchematicVolume, source: SwapSource, swap: Swap, catalog: SwapCatalog): string[] {
  const target = catalog.blocks.get(swap.to);
  if (!target || target.id === source.id) return [];
  const cells = [...source.cells, ...(swap.held ? source.held : [])];
  const from = baseName(volume.palette[volume.blocks[cells[0] ?? source.held[0]]]);
  const same = sameFamily(catalog, from, target.base);
  const holding = same ? 0 : cells.filter((cell) => volume.contents?.has(cell)).length;
  const wet = same || HOLDS_WATER.test(shapeOf(target.family)) ? 0 : cells.filter((cell) => parseState(volume.palette[volume.blocks[cell]]).props.waterlogged === "true").length;
  const working = (id: string) => REDSTONE_PART.test(id) || MACHINE_PART.test(id);
  return [
    swapWarning(volume, target.id),
    holding ? `${holding === 1 ? "One of these holds" : `${holding} of these hold`} something, which is lost.` : "",
    wet ? `${wet === 1 ? "One of these has" : `${wet} of these have`} water in it, which is lost.` : "",
    !same && (working(from) || working(target.base)) ? "This is a working part, so the build may stop working." : "",
    source.power && !target.solid ? "This isn't a full solid block, so it may not carry redstone power." : "",
    swap.held && source.held.length ? "Blocks touching a piston may move differently." : "",
    FALLS.test(target.base) && !FALLS.test(from) ? "This block falls when nothing is under it." : "",
  ].filter(Boolean);
}

/** Whether some swap could change how a circuit works, so saving leaves its tests out (as in tools/swap_blocks.py). */
export function changesCircuit(sources: SwapSource[], choice: SwapChoice, catalog: SwapCatalog, textures: TextureChoice = {}): boolean {
  const mixed = sources.some((source) => textures[source.id]?.mix.some(({ id }) => changesCircuit([source], { [source.id]: { to: id } }, catalog)));
  return mixed || sources.some((source) => {
    const target = catalog.blocks.get(choice[source.id]?.to);
    if (!target || target.id === source.id) return false;
    if (choice[source.id].held && source.held.length) return true;
    const from = catalog.blocks.get(source.id);
    const shape = shapeOf(from?.family);
    return !from || !catalog.looks.has(shape) || shapeOf(target.family) !== shape || (shape !== "solid" && target.family !== from.family);
  });
}

/** The state to place for `block` where `state` stood; `joined` says whether a side has something to join. */
function placedState(block: SwapBlock, state: string, catalog: SwapCatalog, joined: (side: keyof typeof SIDES) => boolean): string {
  const { base: from, props: had } = parseState(state);
  const fromFamily = catalog.familyOf.get(from);
  const onWall = Object.values(catalog.walls).some((wall) => wall.base === from);
  const { base, family } = (onWall && catalog.walls[block.base]) || block;
  const { props, usual } = catalog.families[family] ?? { props: {}, usual: {} };
  const placed: Record<string, string> = { ...usual };
  if (fromFamily === family && shapeOf(family) !== "solid") Object.assign(placed, had);
  else {
    for (const key of CARRIED) if (props[key]?.includes(had[key])) placed[key] = had[key];
    if (had.waterlogged === "true" && HOLDS_WATER.test(shapeOf(family))) placed.waterlogged = "true";
    if (JOINS.test(shapeOf(family))) {
      for (const side of Object.keys(SIDES) as (keyof typeof SIDES)[]) {
        const join = side in had ? had[side] !== "false" && had[side] !== "none" : joined(side);
        placed[side] = props[side].includes("low") ? (join ? "low" : "none") : String(join);
      }
    }
  }
  const keys = Object.keys(placed).sort();
  return keys.length ? `${base}[${keys.map((key) => `${key}=${placed[key]}`).join(",")}]` : base;
}

export type SwappedCells = { to: string; cells: number[] };

/** The lower half of a door or tall plant, or the foot of a bed, so both halves take the same block. */
export function mainCell(volume: SchematicVolume, cell: number): number {
  const { half, part, facing } = parseState(volume.palette[volume.blocks[cell]]).props;
  if (half === "upper") return cell - volume.width * volume.length;
  if (part !== "head" || !(facing in SIDES)) return cell;
  const [dx, , dz] = SIDES[facing as keyof typeof SIDES];
  return cell - dx - dz * volume.width;
}

/** The cells of one kind that change, by the block they change to: its swap, with its texture's blocks mixed in. */
function targets(volume: SchematicVolume, source: SwapSource, choice: SwapChoice, textures: TextureChoice, catalog: SwapCatalog): { block: SwapBlock; cells: number[] }[] {
  const swap = choice[source.id];
  const texture = textures[source.id];
  const cells = swap?.held ? [...source.cells, ...source.held] : source.cells;
  const base = catalog.blocks.get(swap?.to);
  const which = texture?.mix.length ? textureCells(source.twoCells ? cells.map((cell) => mainCell(volume, cell)) : cells, volume.width, volume.length, texture) : null;
  if (!which) return base && base.id !== source.id ? [{ block: base, cells }] : [];
  const byBlock = new Map<SwapBlock, number[]>();
  cells.forEach((cell, i) => {
    const block = which[i] ? catalog.blocks.get(texture.mix[which[i] - 1].id) ?? base : base;
    if (!block || block.id === source.id) return;
    const own = byBlock.get(block);
    if (own) own.push(cell);
    else byBlock.set(block, [cell]);
  });
  return [...byBlock].map(([block, own]) => ({ block, cells: own }));
}

/** The states to place for `block` in these cells of one kind. */
function placeBlock(volume: SchematicVolume, source: SwapSource, block: SwapBlock, cells: number[], catalog: SwapCatalog, byState: Map<string, number[]>): void {
  const { width, length, blocks, palette } = volume;
  const joins = JOINS.test(shapeOf(block.family));
  const ids = palette.map((state) => toItemId(baseName(state)) === source.id);
  const full = palette.map((state) => shapeOf(catalog.familyOf.get(baseName(state))) === "solid");
  const known = new Map<string, string>();
  for (const cell of cells) {
    const joined = (side: keyof typeof SIDES): boolean => {
      const [dx, , dz] = SIDES[side];
      const x = (cell % width) + dx;
      const z = (Math.floor(cell / width) % length) + dz;
      if (x < 0 || z < 0 || x >= width || z >= length) return false;
      const other = blocks[cell + dx + dz * width];
      return ids[other] || full[other];
    };
    const sides = joins ? Object.keys(SIDES).map((side) => joined(side as keyof typeof SIDES)).join() : "";
    const key = `${blocks[cell]}|${sides}`;
    let to = known.get(key);
    if (to === undefined) known.set(key, (to = placedState(block, palette[blocks[cell]], catalog, joined)));
    const placed = byState.get(to);
    if (placed) placed.push(cell);
    else byState.set(to, [cell]);
  }
}

/** The changed cells grouped by their new state, as drawn and as saved. */
export function swapCells(volume: SchematicVolume, sources: SwapSource[], choice: SwapChoice, catalog: SwapCatalog, textures: TextureChoice = {}): SwappedCells[] {
  const byState = new Map<string, number[]>();
  for (const source of sources) {
    for (const { block, cells } of targets(volume, source, choice, textures, catalog)) placeBlock(volume, source, block, cells, catalog, byState);
  }
  return [...byState].map(([to, cells]) => ({ to, cells }));
}

/** A copy of the build with the swaps made; the same object when there are none. */
export function swapVolume(volume: SchematicVolume, swaps: SwappedCells[], catalog: SwapCatalog): SchematicVolume {
  if (!swaps.length) return volume;
  const blocks = volume.blocks.slice();
  const palette = volume.palette.slice();
  const contents = volume.contents && new Map(volume.contents);
  for (const { to, cells } of swaps) {
    let index = palette.indexOf(to);
    if (index < 0) index = palette.push(to) - 1;
    for (const cell of cells) {
      if (contents?.has(cell) && !sameFamily(catalog, baseName(palette[blocks[cell]]), baseName(to))) contents.delete(cell);
      blocks[cell] = index;
    }
  }
  return { ...volume, blocks, palette, contents };
}

/** How many items a block takes, as tools/schem_io.py counts them: a double slab is two, a door's top half none. */
export function itemsFor(state: string): number {
  const { base, props } = parseState(state);
  if (props.half === "upper" || (props.part === "head" && base.endsWith("_bed"))) return 0;
  if (props.type === "double" && base.endsWith("_slab")) return 2;
  if (base === "minecraft:snow") return Math.max(1, Number(props.layers ?? 1));
  return Math.max(1, Number(props.candles ?? props.pickles ?? props.flower_amount ?? props.segment_amount ?? 1));
}

export function swappedRows(volume: SchematicVolume, sources: SwapSource[], choice: SwapChoice, catalog: SwapCatalog, textures: TextureChoice = {}): SwappedRow[] {
  return sources.flatMap((source) => {
    const powered = new Set(source.powered);
    const held = new Set(source.held);
    return targets(volume, source, choice, textures, catalog).map(({ block, cells }): SwappedRow => {
      const row = { from: source.id, to: block.id, toName: block.name, solid: block.solid };
      if (source.solid) {
        // Solid blocks count once each, by what they are there for.
        const same = (count: number) => ({ take: count, give: count });
        const power = cells.filter((cell) => powered.has(cell)).length;
        const exact = cells.filter((cell) => held.has(cell)).length;
        return { ...row, moves: { power: same(power), any: same(cells.length - power - exact), "": same(exact) } };
      }
      const byState = new Map<string, number[]>();
      placeBlock(volume, source, block, cells, catalog, byState);
      const take = cells.reduce((sum, cell) => sum + itemsFor(volume.palette[volume.blocks[cell]]), 0);
      const give = [...byState].reduce((sum, [to, own]) => sum + own.length * itemsFor(to), 0);
      return { ...row, moves: { power: { take: 0, give: 0 }, any: { take: 0, give: 0 }, "": { take, give } } };
    });
  });
}

/** Shopping-list rows after swapping. Lists outside Redstone have no roles, so their rows hold every count together. */
export function swapMaterials<Role extends string, Row extends { id: string; name: string; count: number; role?: Role }>(rows: Row[], swapped: SwappedRow[]): Row[] {
  if (!swapped.length) return rows;
  const out = rows.map((row) => ({ ...row }));
  const taken: { row: Row; to: string; name: string; count: number; solid: boolean }[] = [];
  for (const { from, to, toName, solid, moves } of swapped) {
    for (const role of ["power", "any", ""] as const) {
      const { take, give } = moves[role];
      const row = out.find((item) => item.id === from && (item.role ?? "") === role) ?? out.find((item) => item.id === from && !item.role);
      if (!row || !take) continue;
      const moved = Math.min(take, row.count);
      row.count -= moved;
      taken.push({ row, to, name: toName, solid, count: Math.round((give * moved) / take) });
    }
  }
  for (const { row, to, name, count, solid } of taken) {
    // Only a solid block still fits a row that asks for one.
    const role = solid ? row.role : undefined;
    const same = out.find((item) => item.id === to && item.role === role);
    if (same) same.count += count;
    else out.splice(out.indexOf(row), 0, { ...row, id: to, name, count, role });
  }
  return out.filter((row) => row.count > 0);
}

/** Blocks matching every word typed, best first: "cy con" finds Cyan Concrete. No text lists them all, kinds together. */
export function searchBlocks(blocks: SwapBlock[], query: string): SwapBlock[] {
  const words = query.toLowerCase().replaceAll("_", " ").split(/\s+/).filter(Boolean);
  if (!words.length) {
    const kind = (block: SwapBlock) => block.name.split(" ").pop()!;
    return [...blocks].sort((a, b) => Number(b.plain) - Number(a.plain) || kind(a).localeCompare(kind(b)) || a.name.localeCompare(b.name));
  }
  const rank = (block: SwapBlock): number => {
    const parts = `${block.name} ${block.id.replace("minecraft:", "").replaceAll("_", " ")}`.toLowerCase().split(" ");
    let score = 0;
    for (const word of words) {
      const best = parts.includes(word) ? 0 : parts.some((part) => part.startsWith(word)) ? 1 : parts.some((part) => part.includes(word)) ? 3 : -1;
      if (best < 0) return -1;
      score += best;
    }
    return score;
  };
  return blocks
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

/** The build's main solid block, which the preferred one stands in for. */
export const mainSolid = (sources: SwapSource[]): string | undefined => sources.find((source) => source.solid && source.cells.length)?.id;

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
  const main = mainSolid(sources);
  const carries = main && preferred && preferred !== main && takesPreference(stamp) && !swapWarning(volume, preferred);
  return { ...(carries ? { [main]: { to: preferred } } : {}), ...own };
}

export const takesPreference = (stamp: { category: string; madeFrom?: string }): boolean => stamp.category === "redstone" && !stamp.madeFrom;
