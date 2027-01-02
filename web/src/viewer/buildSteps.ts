/**
 * Builds made in a set order: a schematic for each step, the last one finished. What to do in a step is worked out by
 * comparing its schematic with the one before.
 */
import { FRAME, standBox, standItems, type Stand } from "../schem/armorStand";
import { settingsSummary, titleCaseId, type ItemNamer, type SettingsRow } from "../schem/blockSettings";
import { itemIdFromState } from "../schem/itemId";
import { baseName } from "../schem/meshBuild";
import type { SchematicVolume } from "../schem/parseSchem";
import { itemsFor } from "./blockSwap";

/** One row of stamp.json's "steps"; `schem` is a path inside the stamp's folder. */
export type BuildStep = {
  title: string;
  schem: string;
  note?: string;
  /** The game does this one by itself, like a piston extending; there is nothing to place. */
  auto?: boolean;
};

export type StepItem = { id: string; name: string; count: number };

/** Block indices that differ from the step before. A block replaced by another kind is in both `placed` and `removed`. */
export type StepChanges = {
  placed: number[];
  removed: number[];
  /** Same kind of block, set another way: a trapdoor opened, a repeater turned up. */
  set: number[];
};

/** Armour stands, cushions and frames that differ from the step before; `set` ones were moved, or had something put on or taken off. */
export type StandChanges = { placed: Stand[]; removed: Stand[]; set: { from: Stand; to: Stand }[] };

/** Further than this and it is another stand, not the same one pushed along. */
const PUSHED = 1.5;

const STEP_FILE = /^(schematic|steps\/[\w-]+)\.schem$/;

/** The steps in a stamp.json, or none when any row is unusable: a build with a step missing would mislead. */
export function readSteps(raw: unknown): BuildStep[] {
  if (!Array.isArray(raw)) return [];
  const steps: BuildStep[] = [];
  for (const row of raw as Partial<BuildStep>[]) {
    if (!row || typeof row.title !== "string" || typeof row.schem !== "string" || !STEP_FILE.test(row.schem)) return [];
    steps.push({ title: row.title, schem: row.schem, ...(typeof row.note === "string" && row.note ? { note: row.note } : {}), ...(row.auto === true ? { auto: true } : {}) });
  }
  return steps;
}

export function sameSize(a: SchematicVolume, b: SchematicVolume): boolean {
  return a.width === b.width && a.height === b.height && a.length === b.length;
}

const besides = new WeakMap<SchematicVolume, SchematicVolume>();

/**
 * The volume with every item frame kept beside the blocks. One in an empty cell is read as a block, and would seem to be
 * taken away when a pressure plate goes over it.
 */
function framesBeside(volume: SchematicVolume): SchematicVolume {
  const known = besides.get(volume);
  if (known) return known;
  let out = volume;
  if (volume.palette.some((state) => FRAME.test(state))) {
    const { width, length } = volume;
    const palette = [...volume.palette, "minecraft:air"];
    const blocks = volume.blocks.slice();
    const stands = [...(volume.stands ?? [])];
    blocks.forEach((index, cell) => {
      if (!FRAME.test(palette[index])) return;
      const layer = cell % (width * length);
      stands.push({ x: (layer % width) + 0.5, y: Math.floor(cell / (width * length)), z: Math.floor(layer / width) + 0.5, state: palette[index] });
      blocks[cell] = palette.length - 1;
    });
    out = { ...volume, palette, blocks, stands };
  }
  besides.set(volume, out);
  return out;
}

/** Soil turned with a hoe is the same block, set another way: no dirt comes back. */
const hoed = (was: string, now: string): boolean => baseName(now) === "minecraft:farmland" && /^minecraft:(dirt|grass_block|dirt_path)$/.test(baseName(was));

export function stepChanges(earlier: SchematicVolume | null, later: SchematicVolume, empty: ReadonlySet<string>): StepChanges {
  const before = earlier && framesBeside(earlier);
  const after = framesBeside(later);
  const out: StepChanges = { placed: [], removed: [], set: [] };
  const isEmpty = (state: string) => empty.has(baseName(state));
  after.blocks.forEach((index, cell) => {
    const now = after.palette[index];
    const was = before ? before.palette[before.blocks[cell]] : "minecraft:air";
    if (now === was) return;
    if (!isEmpty(now) && (baseName(now) === baseName(was) || hoed(was, now))) {
      out.set.push(cell);
      return;
    }
    if (!isEmpty(was)) out.removed.push(cell);
    if (!isEmpty(now)) out.placed.push(cell);
  });
  return out;
}

export function standChanges(before: SchematicVolume | null, after: SchematicVolume): StandChanges {
  const same = (a: Stand, b: Stand) => a.x === b.x && a.y === b.y && a.z === b.z && a.state === b.state;
  const was = before ? (framesBeside(before).stands ?? []) : [];
  const now = framesBeside(after).stands ?? [];
  const removed = was.filter((stand) => !now.some((other) => same(stand, other)));
  const out: StandChanges = { placed: [], removed, set: [] };
  for (const to of now.filter((stand) => !was.some((other) => same(stand, other)))) {
    const apart = (stand: Stand) => baseName(stand.state) !== baseName(to.state) ? Infinity : Math.hypot(stand.x - to.x, stand.y - to.y, stand.z - to.z);
    const from = removed.length ? removed.reduce((a, b) => (apart(b) < apart(a) ? b : a)) : null;
    if (from && apart(from) < PUSHED) {
      removed.splice(removed.indexOf(from), 1);
      out.set.push({ from, to });
    } else out.placed.push(to);
  }
  return out;
}

/** The space the blocks of all these volumes take up together, from corner to corner, or null when there are none. */
export function occupiedBox(volumes: SchematicVolume[], empty: ReadonlySet<string>): { min: [number, number, number]; max: [number, number, number] } | null {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const { width, length, blocks, palette, stands = [] } of volumes) {
    const air = palette.map((state) => empty.has(baseName(state)));
    blocks.forEach((index, cell) => {
      if (air[index]) return;
      const layer = cell % (width * length);
      [layer % width, Math.floor(cell / (width * length)), Math.floor(layer / width)].forEach((v, i) => {
        min[i] = Math.min(min[i], v);
        max[i] = Math.max(max[i], v + 1);
      });
    });
    for (const box of stands.map(standBox)) {
      box.min.forEach((v, i) => (min[i] = Math.min(min[i], v)));
      box.max.forEach((v, i) => (max[i] = Math.max(max[i], v)));
    }
  }
  return min[0] === Infinity ? null : { min, max };
}

/** The items the blocks in `cells` are placed from, most first. The second half of a door or bed adds nothing. */
export function stepItems(volume: SchematicVolume, cells: number[]): StepItem[] {
  const counts = new Map<string, number>();
  for (const cell of cells) {
    const state = volume.palette[volume.blocks[cell]];
    const count = baseName(state) === "minecraft:piston_head" ? 0 : itemsFor(state);
    if (count) counts.set(itemIdFromState(state), (counts.get(itemIdFromState(state)) ?? 0) + count);
  }
  return listed(counts);
}

const listed = (counts: Map<string, number>): StepItem[] =>
  [...counts].map(([id, count]) => ({ id, name: titleCaseId(id), count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

const patternsOf = (state: string) => /patterns=([^,\]]+)/.exec(state)?.[1].split("+") ?? [];

/** The dyes for the patterns a banner got at the loom. */
const loomDyes = (was: string, now: string) =>
  patternsOf(now).slice(patternsOf(was).length).map((pattern) => `minecraft:${pattern.split(":")[1]}_dye`);

export type StepWork = { place: StepItem[]; remove: StepItem[]; set: StepItem[] };

/** What there is to place, break and set in a step, with armour stands and what is put on them. */
export function stepWork(before: SchematicVolume | null, after: SchematicVolume, empty: ReadonlySet<string>): StepWork {
  const blocks = stepChanges(before, after, empty);
  const stands = standChanges(before, after);
  const without = (items: string[], others: string[]) => {
    const left = [...others];
    return items.filter((id) => !left.includes(id) || !left.splice(left.indexOf(id), 1));
  };
  const joined = (items: StepItem[], ids: string[]) => {
    const counts = new Map(items.map(({ id, count }) => [id, count]));
    for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1);
    return listed(counts);
  };
  const put = stands.set.flatMap(({ from, to }) => without(standItems(to), standItems(from)));
  const dyes = before ? blocks.set.flatMap((cell) => loomDyes(before.palette[before.blocks[cell]], after.palette[after.blocks[cell]])) : [];
  const taken = stands.set.flatMap(({ from, to }) => without(standItems(from), standItems(to)));
  return {
    place: joined(stepItems(after, blocks.placed), [...stands.placed.flatMap(standItems), ...put, ...dyes]),
    remove: joined(before ? stepItems(before, blocks.removed) : [], [...stands.removed.flatMap(standItems), ...taken]),
    set: stepItems(after, blocks.set),
  };
}

/** What to set by hand in a step: the settings there are after it at blocks that did not have them before. */
export function stepSettings(before: SchematicVolume | null, after: SchematicVolume, name: ItemNamer = titleCaseId): SettingsRow[] {
  const listed = (volume: SchematicVolume, only?: ReadonlySet<number>) => settingsSummary(volume.blocks, volume.palette, name, volume.contents, itemIdFromState, only);
  const had = new Map(before ? listed(before).map(({ label, cells }) => [label, new Set(cells)]) : []);
  return listed(after).flatMap(({ label, cells }) => {
    const fresh = new Set(cells.filter((cell) => !had.get(label)?.has(cell)));
    return fresh.size ? listed(after, fresh).filter((row) => row.label === label && row.count) : [];
  });
}

/**
 * Items to have ready besides the finished build's own, like a piston that comes away again. Counts how many are in
 * use at the busiest moment, taking it that whatever is broken comes back.
 */
export function stepExtras(steps: BuildStep[], volumes: SchematicVolume[], empty: ReadonlySet<string>): StepItem[] {
  const inUse = new Map<string, number>();
  const most = new Map<string, number>();
  volumes.forEach((volume, at) => {
    if (steps[at]?.auto) return;
    const before = at ? volumes[at - 1] : null;
    const { place, remove } = stepWork(before, volume, empty);
    for (const { id, count } of remove) inUse.set(id, (inUse.get(id) ?? 0) - count);
    for (const { id, count } of place) {
      inUse.set(id, (inUse.get(id) ?? 0) + count);
      most.set(id, Math.max(most.get(id) ?? 0, inUse.get(id)!));
    }
  });
  return [...most]
    .map(([id, count]) => ({ id, name: titleCaseId(id), count: count - Math.max(0, inUse.get(id) ?? 0) }))
    .filter((item) => item.count > 0)
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}
