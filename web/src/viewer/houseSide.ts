/** A house cut open and seen from its wider side, one place for each block: what the floors are drawn on. */
import { idxXyz } from "../schem/meshBuild";
import type { SchematicVolume } from "../schem/parseSchem";

/** By (height - 1 - y) * width + place: nothing, something behind or before the cut, or a block that is cut through. */
export type HouseSide = { width: number; height: number; cells: Uint8Array };

export const BEYOND = 1;
export const CUT = 2;

/** `isSolid` leaves out what is no part of the building, like air and torches. */
export function houseSide({ width, height, length, blocks, palette }: Pick<SchematicVolume, "width" | "height" | "length" | "blocks" | "palette">, isSolid: (state: string) => boolean): HouseSide {
  const solid = palette.map(isSolid);
  const alongX = width >= length;
  const [wide, deep] = alongX ? [width, length] : [length, width];
  const at = (place: number, y: number, depth: number) => solid[blocks[alongX ? idxXyz(place, y, depth, width, length) : idxXyz(depth, y, place, width, length)]];
  // The cut with the most room in it: places with something over and under them.
  let [best, most] = [deep >> 1, -1];
  for (let depth = 0; depth < deep; depth++) {
    let hollow = 0;
    for (let place = 0; place < wide; place++) {
      let gap = 0;
      let under = false;
      for (let y = 0; y < height; y++) {
        if (!at(place, y, depth)) gap += under ? 1 : 0;
        else [hollow, gap, under] = [hollow + gap, 0, true];
      }
    }
    if (hollow > most) [best, most] = [depth, hollow];
  }
  const cells = new Uint8Array(wide * height);
  for (let y = 0; y < height; y++) for (let place = 0; place < wide; place++) {
    const to = (height - 1 - y) * wide + place;
    if (at(place, y, best)) cells[to] = CUT;
    else for (let depth = 0; depth < deep && !cells[to]; depth++) if (at(place, y, depth)) cells[to] = BEYOND;
  }
  return { width: wide, height, cells };
}
