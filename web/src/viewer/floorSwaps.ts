/**
 * Other blocks on one floor of a house only. A floor's own swaps and textures go before the ones for the whole house;
 * where it has none, it follows the house.
 */
import type { FloorPlan } from "./floors";
import { mainCell, type SwapChoice, swapCells, type SwapCatalog, type SwappedCells, type SwappedRow, swappedRows, type SwapSource } from "./blockSwap";
import type { SchematicVolume } from "../schem/parseSchem";
import type { Texture, TextureChoice } from "./texture";

/** By cell: 1 for what belongs to a floor. */
export type FloorCells = Uint8Array;

/** A texture of null takes the house's away. */
export type FloorEdit = { key: string; name: string; cells: FloorCells; swaps: SwapChoice; textures: Record<string, Texture | null> };

/** Blocks that change together: the ones the whole house's choice is for, or one floor's. */
export type SwapPart = { floor?: string; sources: SwapSource[]; swaps: SwapChoice; textures: TextureChoice };

/** What belongs to a floor: from the boards one stands on up to what is lifted off to look at it. */
export function floorCells({ base, top, room, ceiling, eaves }: FloorPlan, height: number): FloorCells {
  const area = room.length;
  const cells = new Uint8Array(area * height);
  for (let y = Math.max(0, base - 1); y < Math.min(top, height); y++) for (let column = 0; column < area; column++) {
    if ((eaves[column] && y >= eaves[column]) || (room[column] && y >= ceiling[column])) continue;
    cells[y * area + column] = 1;
  }
  return cells;
}

/** A kind's blocks on and off a floor. A door or a bed goes whole, by its main half. */
function split(volume: SchematicVolume, source: SwapSource, floor: FloorCells): { on: SwapSource; off: SwapSource } {
  const isOn = (cell: number) => floor[source.twoCells ? mainCell(volume, cell) : cell] === 1;
  const only = (keep: (cell: number) => boolean): SwapSource => {
    const powered = source.powered.filter(keep);
    return { ...source, cells: source.cells.filter(keep), held: source.held.filter(keep), powered, power: powered.length };
  };
  return { on: only(isOn), off: only((cell) => !isOn(cell)) };
}

const some = (source: SwapSource) => source.cells.length + source.held.length > 0;

/** The kinds of block on a floor, with only the blocks there. */
export function sourcesOn(volume: SchematicVolume, sources: SwapSource[], floor: FloorCells): SwapSource[] {
  return sources.map((source) => split(volume, source, floor).on).filter(some).sort((a, b) => b.cells.length + b.held.length - (a.cells.length + a.held.length));
}

/** What a floor shows: its own choices over the house's. */
export function choicesOn(swaps: SwapChoice, textures: TextureChoice, edit: FloorEdit | undefined): { swaps: SwapChoice; textures: TextureChoice } {
  if (!edit) return { swaps, textures };
  const mixed = Object.entries({ ...textures, ...edit.textures }).filter((entry): entry is [string, Texture] => entry[1] !== null);
  return { swaps: { ...swaps, ...edit.swaps }, textures: Object.fromEntries(mixed) };
}

/** Cut the kinds of block up by whose choice they follow. Of floors that overlap, the one changed last goes first. */
export function swapParts(volume: SchematicVolume, sources: SwapSource[], swaps: SwapChoice, textures: TextureChoice, edits: FloorEdit[]): SwapPart[] {
  let rest = sources;
  const parts = [...edits].reverse().map((edit): SwapPart => {
    const own = new Set([...Object.keys(edit.swaps), ...Object.keys(edit.textures)]);
    const on: SwapSource[] = [];
    rest = rest.map((source) => {
      if (!own.has(source.id)) return source;
      const cut = split(volume, source, edit.cells);
      on.push(cut.on);
      return cut.off;
    });
    return { floor: edit.name, sources: on.filter(some), ...choicesOn(swaps, textures, edit) };
  });
  return [{ sources: rest.filter(some), swaps, textures }, ...parts.reverse()].filter((part) => part.sources.length);
}

/** The changed cells of all parts, grouped by their new state. */
export function partCells(volume: SchematicVolume, parts: SwapPart[], catalog: SwapCatalog): SwappedCells[] {
  const byState = new Map<string, number[]>();
  for (const part of parts) for (const { to, cells } of swapCells(volume, part.sources, part.swaps, catalog, part.textures)) {
    byState.set(to, [...(byState.get(to) ?? []), ...cells]);
  }
  return [...byState].map(([to, cells]) => ({ to, cells }));
}

export const partRows = (volume: SchematicVolume, parts: SwapPart[], catalog: SwapCatalog): SwappedRow[] =>
  parts.flatMap((part) => swappedRows(volume, part.sources, part.swaps, catalog, part.textures));

/** Show one of a floor's blocks as another there; as itself again, it only needs saying where the house has it swapped. */
export function swapOn(edit: FloorEdit, house: SwapChoice, from: string, to: string, held: boolean): FloorEdit {
  const { [from]: _, ...swaps } = edit.swaps;
  if (to !== from || (house[from] && house[from].to !== from)) swaps[from] = { to, held };
  return { ...edit, swaps };
}

export function textureOn(edit: FloorEdit, house: TextureChoice, from: string, texture: Texture | null): FloorEdit {
  const { [from]: _, ...textures } = edit.textures;
  if (texture || house[from]) textures[from] = texture;
  return { ...edit, textures };
}

/** A choice for the whole house is for every floor, so none keeps its own. */
export function followHouse(edits: FloorEdit[], from: string, what: "swaps" | "textures"): FloorEdit[] {
  return withoutEmpty(edits.map((edit) => {
    const { [from]: _, ...others } = edit[what];
    return { ...edit, [what]: others };
  }));
}

export const withoutEmpty = (edits: FloorEdit[]): FloorEdit[] => edits.filter(({ swaps, textures }) => Object.keys(swaps).length + Object.keys(textures).length > 0);
