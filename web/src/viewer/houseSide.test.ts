import assert from "node:assert/strict";
import { test } from "node:test";
import { idxXyz } from "../schem/meshBuild";
import { BEYOND, CUT, houseSide } from "./houseSide";

test("cuts a house where its room is, and sees it from the wider side", () => {
  const [width, height, length] = [5, 4, 4];
  const palette = ["minecraft:air", "minecraft:stone", "minecraft:torch"];
  const blocks = new Uint16Array(width * height * length);
  // Solid but for a room one block deep, at z = 2, with a torch in it.
  for (let y = 0; y < height; y++) for (let z = 0; z < length; z++) for (let x = 0; x < width; x++) {
    const inRoom = z === 2 && x > 0 && x < width - 1 && (y === 1 || y === 2);
    blocks[idxXyz(x, y, z, width, length)] = inRoom ? (x === 1 && y === 1 ? 2 : 0) : 1;
  }
  const isSolid = (state: string) => state.endsWith("stone");
  const side = houseSide({ width, height, length, blocks, palette }, isSolid);
  assert.deepEqual([side.width, side.height], [5, 4]);
  const row = (y: number) => [...side.cells.slice((height - 1 - y) * width, (height - y) * width)];
  assert.deepEqual(row(0), [CUT, CUT, CUT, CUT, CUT]);
  assert.deepEqual(row(1), [CUT, BEYOND, BEYOND, BEYOND, CUT]);
  // The same house the other way round.
  const turned = new Uint16Array(blocks.length);
  for (let y = 0; y < height; y++) for (let z = 0; z < length; z++) for (let x = 0; x < width; x++) turned[idxXyz(z, y, x, length, width)] = blocks[idxXyz(x, y, z, width, length)];
  assert.deepEqual(houseSide({ width: length, height, length: width, blocks: turned, palette }, isSolid), side);
});
