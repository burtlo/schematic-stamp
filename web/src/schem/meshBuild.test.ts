import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildSchematicMesh, liftedVerts, type McAssets } from "./meshBuild";

const cube: McAssets = {
  empty: ["minecraft:air"],
  atlas: "atlas.png",
  states: {
    "minecraft:oak_planks": {
      opaque: true,
      quads: [
        {
          verts: [
            [1, 0, 1],
            [1, 0, 0],
            [1, 1, 0],
            [1, 1, 1],
          ],
          uvs: [
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 1],
          ],
          shade: 0.6,
          tint: [1, 1, 1],
          cull: "east",
        },
        {
          verts: [
            [0, 0, 0],
            [0, 0, 1],
            [0, 1, 1],
            [0, 1, 0],
          ],
          uvs: [
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 1],
          ],
          shade: 0.6,
          tint: [1, 1, 1],
          cull: "west",
        },
      ],
    },
  },
};

describe("buildSchematicMesh", () => {
  it("emits visible faces and culls against opaque neighbors", () => {
    const width = 2;
    const height = 1;
    const length = 1;
    const blocks = Uint16Array.from([1, 1]);
    const palette = ["minecraft:air", "minecraft:oak_planks"];
    const mesh = buildSchematicMesh(width, height, length, blocks, palette, cube);
    // Two opaque blocks share the north/south interior faces, so only the outer pair remains: 2 quads * 6 verts.
    assert.equal(mesh.positions.length / 3, 12);
    assert.equal(mesh.center[0], 1);
  });

  it("draws water after solid blocks and hides the faces two water blocks share", () => {
    const eastWest = cube.states["minecraft:oak_planks"].quads;
    const assets: McAssets = {
      ...cube,
      states: {
        ...cube.states,
        "minecraft:water[level=0]": { opaque: false, quads: eastWest },
        "minecraft:oak_trapdoor[open=true]": { opaque: false, quads: eastWest },
      },
    };
    const palette = ["minecraft:air", "minecraft:water[level=0]", "minecraft:oak_trapdoor[open=true]"];
    const water = buildSchematicMesh(2, 1, 1, Uint16Array.from([1, 1]), palette, assets);
    assert.equal(water.opaqueVertices, 0);
    // Two water blocks side by side: only the outer east and west faces remain.
    assert.equal(water.positions.length / 3, 12);

    const beside = buildSchematicMesh(2, 1, 1, Uint16Array.from([1, 2]), palette, assets);
    // Water next to a trapdoor keeps both touching faces: neither is a full solid block or the same clear block.
    assert.equal(beside.opaqueVertices, 12);
    assert.equal(beside.positions.length / 3, 24);
  });

  it("skips empty blocks", () => {
    const mesh = buildSchematicMesh(1, 1, 1, Uint16Array.from([0]), ["minecraft:air"], cube);
    assert.equal(mesh.positions.length, 0);
  });

  it("skips hidden slices and treats them as empty for culling", () => {
    const width = 1;
    const height = 2;
    const length = 1;
    const blocks = Uint16Array.from([1, 1]);
    const palette = ["minecraft:air", "minecraft:oak_planks"];
    const hidden = (_x: number, y: number, _z: number) => y === 0;
    const mesh = buildSchematicMesh(width, height, length, blocks, palette, cube, hidden);
    assert.equal(mesh.positions.length / 3, 12);
    for (let i = 0; i < mesh.positions.length; i += 3) {
      assert.ok(mesh.positions[i + 1] >= 1);
    }
  });
});

describe("faces a hair from the next block", () => {
  const flat = (y: number, up: boolean) => {
    const corners = [[0, y, 0], [0, y, 1], [1, y, 1], [1, y, 0]];
    return up ? corners : corners.reverse();
  };
  const heights = (verts: number[][]) => [...new Set(liftedVerts(verts).map((v) => v[1]))];

  it("lifts a face off the surface it lies on, so the two don't flicker", () => {
    // The strips at the foot and top of iron bars.
    assert.deepEqual(heights(flat(0.00006, true)), [0.004]);
    assert.deepEqual(heights(flat(0.99994, false)), [0.996]);
  });

  it("leaves outside faces, and faces with room behind them, alone", () => {
    for (const [y, up] of [[0, false], [1, true], [0.00006, false], [0.99994, true], [0.0625, true]] as const) {
      assert.deepEqual(heights(flat(y, up)), [y]);
    }
  });
});

describe("ambient occlusion", () => {
  it("darkens a corner by its solid neighbours, fully when both edges are solid", async () => {
    const { aoLevel } = await import("./meshBuild");
    assert.equal(aoLevel(false, false, false), 3);
    assert.equal(aoLevel(false, false, true), 2);
    assert.equal(aoLevel(true, false, true), 1);
    assert.equal(aoLevel(true, true, false), 0);
  });
});
