import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { blockSize, numberedLayers, sideFor, silhouetteOf } from "./silhouette";

/** 3 wide, 2 high, 2 deep: a floor of two blocks at z 0, and a post at x 2, z 1. */
const volume = { width: 3, height: 2, length: 2, palette: ["air", "stone"], blocks: new Uint16Array([1, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1]) as never };
const seen = (side: Parameters<typeof silhouetteOf>[2]) => {
  const { wide, depth } = silhouetteOf(volume, (state) => state === "air", side);
  return [[...depth.slice(0, wide)], [...depth.slice(wide)]];
};

describe("silhouette", () => {
  it("shows the top first, with how far back the nearest block is", () => {
    assert.deepEqual(seen({ across: "x", flipped: false }), [[-1, -1, 0], [1, 1, 0]]);
  });

  it("is the other way round from behind, where the back is near", () => {
    assert.deepEqual(seen({ across: "x", flipped: true }), [[1, -1, -1], [1, 0, 0]]);
  });

  it("sees Z to the right from low X", () => {
    assert.deepEqual(seen({ across: "z", flipped: false }), [[-1, 2], [0, 2]]);
    assert.deepEqual(seen({ across: "z", flipped: true }), [[0, -1], [0, 1]]);
  });

  it("follows the view: X and Z keep their axis and turn round, Y takes the side in front", () => {
    assert.deepEqual(sideFor("x", { x: 0.3, z: 0.9 }), { across: "x", flipped: false });
    assert.deepEqual(sideFor("z", { x: 0.3, z: -0.9 }), { across: "z", flipped: true });
    assert.deepEqual(sideFor("y", { x: 0.3, z: -0.9 }), { across: "z", flipped: true });
    assert.deepEqual(sideFor("y", { x: -0.9, z: 0.3 }), { across: "x", flipped: true });
  });

  it("holds on to its side until the view is well past the corner", () => {
    const front = { across: "x", flipped: false } as const;
    assert.deepEqual(sideFor("y", { x: 0.7, z: 0.72 }, front), front);
    assert.deepEqual(sideFor("x", { x: -0.05, z: 1 }, front), front);
    assert.deepEqual(sideFor("x", { x: -0.3, z: 0.95 }, front), { across: "x", flipped: true });
  });

  it("keeps blocks square, and squeezes only builds so long or tall that their layers would be too thin to hit", () => {
    assert.deepEqual(blockSize(true, 30, 20, 300), { cell: 5, other: 5 });
    assert.deepEqual(blockSize(true, 25, 300, 300), { cell: 4, other: 1 });
    assert.deepEqual(blockSize(false, 150, 20, 300), { cell: 4, other: 1 });
    assert.deepEqual(blockSize(false, 150, 300, 300), { cell: 1, other: 1 });
    assert.deepEqual(blockSize(true, 2, 1, 300), { cell: 11, other: 11 });
  });

  it("numbers as many layers as fit, and always the last", () => {
    assert.deepEqual(numberedLayers(4, 11, 13), [0, 3]);
    assert.deepEqual(numberedLayers(27, 5.5, 13), [0, 5, 10, 15, 20, 26]);
    assert.deepEqual(numberedLayers(101, 1.5, 13), [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100]);
    assert.deepEqual(numberedLayers(1, 11, 13), [0]);
  });
});
