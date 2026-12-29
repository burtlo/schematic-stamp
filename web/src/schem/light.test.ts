import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { lampTone, WARM } from "./lampColors";
import { GROUND_REACH, groundLight, spreadLight } from "./light";
import type { McAssets } from "./meshBuild";

/** Quarters a bottom slab closes: its whole underside, and the lower half of each side. */
const SLAB = 5583631;
const assets: McAssets = {
  empty: ["minecraft:air"],
  atlas: "",
  states: {
    stone: { opaque: true, quads: [] },
    lantern: { opaque: false, light: [15, 0, 0, 0, 0], quads: [] },
    leaves: { opaque: false, light: [0, 1, 1, 0, 0], quads: [] },
    slab: { opaque: false, light: [0, 0, 0, SLAB, 0], quads: [] },
    glass: { opaque: false, quads: [] },
  },
};
const palette = ["minecraft:air", "stone", "lantern", "leaves", "slab", "glass"];
const [AIR, STONE, LANTERN, LEAVES, SLAB_AT, GLASS] = [0, 1, 2, 3, 4, 5];

function light(width: number, height: number, length: number, at: (x: number, y: number, z: number) => number) {
  const blocks = new Uint16Array(width * height * length);
  for (let y = 0; y < height; y++) for (let z = 0; z < length; z++) for (let x = 0; x < width; x++) blocks[x + z * width + y * width * length] = at(x, y, z);
  return spreadLight(width, height, length, blocks, palette, assets);
}

/** A closed stone room, 5 blocks each way, with a block of choice in the middle of its roof and of its floor. */
const room = (roof: number, middle = AIR) =>
  light(5, 5, 5, (x, y, z) => {
    if (x === 2 && z === 2 && y === 4) return roof;
    if (x === 2 && z === 2 && y === 1) return middle;
    return [x, y, z].some((n) => n === 0 || n === 4) ? STONE : AIR;
  });

describe("block light", () => {
  it("fades by one for every block it travels", () => {
    const grid = light(16, 1, 1, (x) => (x === 0 ? LANTERN : AIR));
    assert.deepEqual([0, 1, 5, 14, 15].map((x) => grid.block[grid.cell(x, 0, 0)]), [15, 14, 10, 1, 0]);
  });

  it("stays inside a closed room", () => {
    const grid = room(STONE, LANTERN);
    assert.equal(grid.block[grid.cell(1, 1, 1)], 13);
    assert.equal(grid.block[grid.cell(-1, 1, 2)], 0);
  });
});

describe("sky light", () => {
  it("does not reach into a closed room, and falls straight down through glass", () => {
    const closed = room(STONE);
    assert.equal(closed.sky[closed.cell(2, 1, 2)], 0);
    const glazed = room(GLASS);
    assert.equal(glazed.sky[glazed.cell(2, 1, 2)], 15);
    assert.equal(glazed.sky[glazed.cell(1, 1, 2)], 14);
  });

  it("is dimmed by leaves and stopped by slabs", () => {
    const leafy = room(LEAVES);
    assert.equal(leafy.sky[leafy.cell(2, 4, 2)], 14);
    assert.equal(leafy.sky[leafy.cell(2, 3, 2)], 13);
    const slabbed = room(SLAB_AT);
    assert.equal(slabbed.sky[slabbed.cell(2, 4, 2)], 15);
    assert.equal(slabbed.sky[slabbed.cell(2, 3, 2)], 0);
  });

  it("shines in where blocks are hidden", () => {
    const blocks = new Uint16Array(27).fill(STONE);
    blocks[13] = AIR;
    const grid = spreadLight(3, 3, 3, blocks, palette, assets, (_x, y) => y === 2);
    assert.equal(grid.sky[grid.cell(1, 1, 1)], 15);
  });
});

describe("light on the ground", () => {
  it("spreads out around the build and goes on under its walls", () => {
    const { data, width, length } = groundLight(light(3, 1, 1, (x) => (x === 1 ? LANTERN : x === 2 ? STONE : AIR)));
    assert.deepEqual([width, length], [3 + 2 * GROUND_REACH, 1 + 2 * GROUND_REACH]);
    const at = (x: number, z: number, k = 0) => data[(x + GROUND_REACH + (z + GROUND_REACH) * width) * 4 + k] / 17;
    assert.deepEqual([at(1, 0), at(0, 0), at(-5, 0), at(1, 6)], [15, 14, 9, 9]);
    assert.equal(at(2, 0), 15);
    assert.equal(at(-GROUND_REACH, 0, 1), 15);
  });
});

describe("colors of lamp light", () => {
  const lamps: McAssets = {
    empty: ["minecraft:air"],
    atlas: "",
    states: { "minecraft:lantern": { opaque: false, light: [15, 0, 0, 0, 0], quads: [] }, "minecraft:soul_lantern[hanging=true]": { opaque: false, light: [10, 0, 0, 0, 0], quads: [] } },
  };
  const row = (...blocks: number[]) => spreadLight(blocks.length, 1, 1, new Uint16Array(blocks), ["minecraft:air", "minecraft:lantern", "minecraft:soul_lantern[hanging=true]"], lamps);
  const toneAt = (grid: ReturnType<typeof row>, x: number) => [0, 1, 2].map((k) => grid.tones![grid.cell(x, 0, 0) * 3 + k]);

  it("knows blocks by name, with any namespace, and calls the rest warm", () => {
    assert.equal(lampTone("minecraft:glowstone"), WARM);
    assert.equal(lampTone("minecraft:candle"), WARM);
    assert.ok(lampTone("minecraft:soul_torch")[2] > lampTone("minecraft:soul_torch")[0]);
    assert.notEqual(lampTone("other:blue_candle"), lampTone("minecraft:red_candle_cake"));
    assert.equal(lampTone("minecraft:red_candle"), lampTone("minecraft:red_candle_cake"));
  });

  it("needs no colors per cell while all lamps are alike", () => {
    const grid = row(2, 0, 2);
    assert.equal(grid.tones, null);
    assert.equal(grid.tone, lampTone("minecraft:soul_lantern"));
    assert.equal(row(0, 0).tone, WARM);
  });

  it("goes from one lamp's color to the other's between them", () => {
    const grid = row(1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2);
    const blue = [0, 5, 10].map((x) => toneAt(grid, x)[2]);
    assert.ok(blue[0] < blue[1] && blue[1] < blue[2], blue.join());
    // Brightness is the plain game's, whatever the colors.
    assert.equal(grid.block[grid.cell(0, 0, 0)], 15);
    assert.equal(grid.block[grid.cell(5, 0, 0)], 10);
  });
});
