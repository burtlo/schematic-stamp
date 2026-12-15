import { baseName } from "./meshBuild";

const WALL_SUFFIX_SWAPS: Array<[string, string]> = [
  ["_wall_hanging_sign", "_hanging_sign"],
  ["_wall_sign", "_sign"],
  ["_wall_banner", "_banner"],
  ["_wall_fan", "_fan"],
  ["_wall_torch", "_torch"],
  ["_wall_skull", "_skull"],
  ["_wall_head", "_head"],
];

export function parseState(state: string): { base: string; props: Record<string, string> } {
  const bracket = state.indexOf("[");
  if (bracket === -1) return { base: state, props: {} };
  const base = state.slice(0, bracket);
  const props: Record<string, string> = {};
  for (const part of state.slice(bracket + 1, state.endsWith("]") ? -1 : undefined).split(",")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    props[part.slice(0, eq).trim()] = part.slice(eq + 1).trim();
  }
  return { base, props };
}

export function toItemId(base: string): string {
  if (base === "minecraft:wall_torch") return "minecraft:torch";
  if (base === "minecraft:soul_wall_torch") return "minecraft:soul_torch";
  if (base === "minecraft:redstone_wall_torch") return "minecraft:redstone_torch";
  if (base === "minecraft:redstone_wire") return "minecraft:redstone";
  if (base === "minecraft:tripwire") return "minecraft:string";
  if (base === "minecraft:chain") return "minecraft:iron_chain";
  for (const [old, next] of WALL_SUFFIX_SWAPS) {
    if (base.endsWith(old)) return base.slice(0, -old.length) + next;
  }
  return base;
}

export function itemIdFromState(state: string): string {
  return toItemId(baseName(state));
}
