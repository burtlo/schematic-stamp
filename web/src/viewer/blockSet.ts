/**
 * Changing how a build's blocks are set: a gate open or closed, a repeater's delay, water in a block. Only what a player
 * sets in place is on offer; what the game works out by itself, like a lamp's light, is not. As with swaps, the loaded
 * schematic is never edited: changes are kept by cell and go on top of any swaps, as drawn and as saved.
 */
import { baseName } from "../schem/meshBuild";
import { parseState } from "../schem/itemId";
import type { SchematicVolume } from "../schem/parseSchem";
import type { SwappedCells } from "./blockSwap";

/** A setting on offer, with its values in the order shown. */
export type Changeable = { prop: string; label: string; options: { value: string; text: string }[] };

/** New values by cell of the build. */
export type SettingChanges = ReadonlyMap<number, Record<string, string>>;

const either = (yes: string, no: string) => [{ value: "true", text: yes }, { value: "false", text: no }];
const upTo = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => ({ value: String(from + i), text: String(from + i) }));

const OFFERED: (Changeable & { on: RegExp })[] = [
  // Iron ones only move with power, so they would not stay as set.
  { prop: "open", label: "Door", on: /^(?!iron_).*(_trapdoor|_door|_fence_gate)$/, options: either("Open", "Closed") },
  { prop: "delay", label: "Delay", on: /^repeater$/, options: upTo(1, 4) },
  { prop: "mode", label: "Mode", on: /^comparator$/, options: [{ value: "compare", text: "Compare" }, { value: "subtract", text: "Subtract" }] },
  { prop: "powered", label: "Switch", on: /^lever$/, options: either("On", "Off") },
  { prop: "inverted", label: "Works by", on: /^daylight_detector$/, options: [{ value: "false", text: "Day" }, { value: "true", text: "Night" }] },
  { prop: "note", label: "Note", on: /^note_block$/, options: upTo(0, 24) },
  { prop: "lit", label: "Light", on: /(^|_)(campfire|candle|candle_cake|copper_bulb)$/, options: either("Lit", "Out") },
  { prop: "waterlogged", label: "Water", on: /./, options: either("In it", "None") },
];
const LABELS: [RegExp, string][] = [[/_trapdoor$/, "Trapdoor"], [/_fence_gate$/, "Gate"]];

/** Water puts these out, and they can't be lit under it. */
const FLAME = /(campfire|candle)$/;

const nameOf = (state: string) => baseName(state).replace(/^minecraft:/, "");

/** What can be changed about a block; nothing for one the schematic doesn't give that setting. */
export function changeable(state: string): Changeable[] {
  const name = nameOf(state);
  const { props } = parseState(state);
  return OFFERED.filter(({ prop, on }) => props[prop] !== undefined && on.test(name) && !(prop === "waterlogged" && props.type === "double")).map(({ prop, label, options }) => ({
    prop,
    label: prop === "open" ? LABELS.find(([kind]) => kind.test(name))?.[1] ?? label : label,
    options,
  }));
}

/** A state with some of its settings changed; ones it doesn't have are left out. */
export function withSettings(state: string, set: Record<string, string>): string {
  return state.replace(/([a-z_0-9]+)=([^,\]]+)/g, (whole, prop: string) => (set[prop] === undefined ? whole : `${prop}=${set[prop]}`));
}

const isUpper = (state: string) => parseState(state).props.half === "upper";

/** Every block of this one's kind that the build set the same way, whichever way they face. */
export function alike(original: SchematicVolume, cell: number): number[] {
  const kind = (state: string) => {
    const { props } = parseState(state);
    return [baseName(state), ...changeable(state).map(({ prop }) => props[prop])].join();
  };
  const own = kind(original.palette[original.blocks[cell]]);
  const same = original.palette.map((state) => kind(state) === own);
  const cells: number[] = [];
  original.blocks.forEach((index, at) => {
    if (same[index]) cells.push(at);
  });
  return cells;
}

/** How many blocks these cells are: a door's two halves are one. */
export function countBlocks(volume: SchematicVolume, cells: number[]): number {
  return cells.filter((cell) => !isUpper(volume.palette[volume.blocks[cell]])).length || cells.length;
}

/** The changes with one more made in these cells. `built` is the build before any, so setting a block back forgets it. */
export function changeSetting(built: SchematicVolume, changes: SettingChanges, cells: number[], prop: string, value: string): SettingChanges {
  const { blocks, palette, width, length } = built;
  const next = new Map(changes);
  const all = new Set(cells);
  if (prop === "open") {
    // Both halves of a door move together.
    for (const cell of cells) {
      const state = palette[blocks[cell]];
      const { half } = parseState(state).props;
      if (half !== "upper" && half !== "lower") continue;
      const other = cell + (half === "upper" ? -1 : 1) * width * length;
      if (baseName(palette[blocks[other]] ?? "") === baseName(state)) all.add(other);
    }
  }
  for (const cell of all) {
    const state = palette[blocks[cell]];
    if (!changeable(state).some((setting) => setting.prop === prop)) continue;
    const set = { ...next.get(cell), [prop]: value };
    if (FLAME.test(nameOf(state)) && value === "true") {
      if (prop === "waterlogged") set.lit = "false";
      if (prop === "lit") set.waterlogged = "false";
    }
    const { props } = parseState(state);
    for (const key of Object.keys(set)) if (props[key] === set[key]) delete set[key];
    if (Object.keys(set).length) next.set(cell, set);
    else next.delete(cell);
  }
  return next;
}

export function sameChanges(a: SettingChanges, b: SettingChanges): boolean {
  const covers = (some: SettingChanges, other: SettingChanges) => [...some].every(([cell, set]) => Object.entries(set).every(([prop, value]) => other.get(cell)?.[prop] === value));
  return covers(a, b) && covers(b, a);
}

/** The cells whose block is set differently from the build, grouped by their new state. */
export function settingCells(built: SchematicVolume, changes: SettingChanges): SwappedCells[] {
  const byState = new Map<string, number[]>();
  for (const [cell, set] of changes) {
    const state = built.palette[built.blocks[cell]];
    // A swap may have put a block here that has no such setting.
    const offered = new Set(changeable(state).map(({ prop }) => prop));
    const to = withSettings(state, Object.fromEntries(Object.entries(set).filter(([prop]) => offered.has(prop))));
    if (to === state) continue;
    const cells = byState.get(to);
    if (cells) cells.push(cell);
    else byState.set(to, [cell]);
  }
  return [...byState].map(([to, cells]) => ({ to, cells }));
}

/** Swaps and changed settings as one list, with each cell in it once. */
export function mergeCells(swapped: SwappedCells[], set: SwappedCells[]): SwappedCells[] {
  if (!set.length) return swapped;
  const again = new Set(set.flatMap(({ cells }) => cells));
  return [...swapped.map(({ to, cells }) => ({ to, cells: cells.filter((cell) => !again.has(cell)) })), ...set].filter(({ cells }) => cells.length);
}

/**
 * What the changes come to in a few words each, for the name of a saved copy, e.g. "Jungle Fence Gate closed", or
 * "2× Jungle Fence Gate closed" while others of the kind stay open.
 */
export function settingWords(set: SwappedCells[], built: SchematicVolume, name: (state: string) => string): string[] {
  const after = new Map(set.flatMap(({ to, cells }) => cells.map((cell) => [cell, to] as const)));
  const said = new Map<string, { kind: string; prop: string; value: string; cells: number[] }>();
  for (const [cell, to] of after) {
    const { base, props } = parseState(to);
    const had = parseState(built.palette[built.blocks[cell]]).props;
    for (const { prop, options } of changeable(to)) {
      if (had[prop] === props[prop]) continue;
      const text = options.find(({ value }) => value === props[prop])?.text.toLowerCase() ?? props[prop];
      const what = prop === "waterlogged" ? (props[prop] === "true" ? "waterlogged" : "dry") : /^\d/.test(text) ? `${prop} ${text}` : text;
      const words = `${name(to)} ${what}`;
      const row = said.get(words) ?? { kind: base, prop, value: props[prop], cells: [] };
      row.cells.push(cell);
      said.set(words, row);
    }
  }
  /** Whether every block of a kind is set this way by now. */
  const everyOne = ({ kind, prop, value }: { kind: string; prop: string; value: string }) =>
    Array.from(built.blocks).every((block, cell) => {
      const { base, props } = parseState(after.get(cell) ?? built.palette[block]);
      return base !== kind || props[prop] === value;
    });
  return [...said].map(([words, row]) => (everyOne(row) ? words : `${countBlocks(built, row.cells)}× ${words}`));
}
