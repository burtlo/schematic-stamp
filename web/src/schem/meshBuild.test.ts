import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { spreadLight } from "./light";
import { EMBER, PETAL, SWAY } from "./finish";
import { GLASS, WATER, buildSchematicMesh, liftedVerts, quadLight, type McAssets } from "./meshBuild";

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
  it("lights what stands among the blocks, with every list as long as the corners drawn", () => {
    const stand = { x: 0.5, y: 0, z: 0.5, state: "minecraft:oak_planks" };
    const mesh = buildSchematicMesh(1, 1, 1, Uint16Array.from([0]), ["minecraft:air"], cube, undefined, [stand]);
    const corners = mesh.positions.length / 3;
    assert.equal(corners, 12);
    assert.deepEqual([mesh.lights.length, mesh.surfaces.length, mesh.tones.length], [corners * 2, corners * 2, corners * 4]);
    assert.ok(mesh.lights.every((level, i) => i % 2 === 0 || level === 15));
  });

  it("lights an armour stand from its eyes, so that a head over a block is not as dark as the hole its feet are in", () => {
    const stand = "minecraft:armor_stand[rotation=0,head=carved_pumpkin]";
    const quads = [{ ...cube.states["minecraft:oak_planks"].quads[0], cull: undefined }];
    const assets = { ...cube, states: { ...cube.states, [stand]: { ...cube.states["minecraft:oak_planks"], opaque: false, quads } } } as typeof cube;
    // A hole in a floor three blocks wide, with a block over it: the stand's feet are in the hole, its head is above the block.
    const wide = 3;
    const blocks = new Uint16Array(wide * wide * 4).fill(0);
    blocks.fill(1, 0, wide * wide * 2);
    blocks[4 + wide * wide] = 0;
    blocks[4 + wide * wide * 2] = 1;
    const build = (stands: { x: number; y: number; z: number; state: string }[]) => buildSchematicMesh(wide, 4, wide, blocks, ["minecraft:air", "minecraft:oak_planks"], assets, undefined, stands);
    const without = build([]).lights.length;
    const lights = [...build([{ x: 1.5, y: 1.4375, z: 1.5, state: stand }]).lights].slice(without);
    assert.ok(lights.length > 0);
    assert.ok(lights.every((level, i) => i % 2 === 0 || level === 15), `sky light of the head: ${lights}`);
  });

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

  it("closes a door half where the other half is hidden", () => {
    const end = (cull: string, verts: number[][]) => ({ verts, uvs: [[0, 0], [1, 0], [1, 1], [0, 1]], shade: 1, tint: [1, 1, 1], cull });
    const lower = "minecraft:oak_door[half=lower]";
    const upper = "minecraft:oak_door[half=upper]";
    const assets: McAssets = {
      ...cube,
      states: {
        [lower]: { opaque: false, quads: [end("down", [[1, 0, 1], [0.8, 0, 1], [0.8, 0, 0], [1, 0, 0]])] },
        [upper]: { opaque: false, quads: [end("up", [[1, 1, 0], [0.8, 1, 0], [0.8, 1, 1], [1, 1, 1]])] },
      },
    };
    const build = (hidden?: (x: number, y: number, z: number) => boolean) => buildSchematicMesh(1, 2, 1, Uint16Array.from([0, 1]), [lower, upper], assets, hidden);
    /** Height of each face, and which way it looks. */
    const faces = ({ positions: p }: ReturnType<typeof build>) => Array.from({ length: p.length / 18 }, (_, i) => {
      const [ax, y, az, bx, , bz, cx, , cz] = p.slice(i * 18, i * 18 + 9);
      return [Math.round(y), Math.sign((bz - az) * (cx - ax) - (bx - ax) * (cz - az))];
    });
    assert.deepEqual(faces(build()), [[0, -1], [2, 1]]);
    assert.deepEqual(faces(build((_x, y) => y === 1)), [[0, -1], [1, 1]]);
    assert.deepEqual(faces(build((_x, y) => y === 0)), [[2, 1], [1, -1]]);
  });

  it("closes half a bed where the other half is hidden, unless the model does", () => {
    const wall = (cull: string, z: number, x1 = 1, low = 0.2, high = 0.6) => {
      const verts = [[0, low, z], [x1, low, z], [x1, high, z], [0, high, z]];
      return { verts: cull === "south" ? verts : verts.reverse(), uvs: [[0, 0], [1, 0], [1, 1], [0, 1]], shade: 0.8, tint: [1, 1, 1], cull };
    };
    const foot = "minecraft:red_bed[facing=north,part=foot]";
    const head = "minecraft:red_bed[facing=north,part=head]";
    const build = (headQuads: McAssets["states"][string]["quads"], hiddenZ: number) => {
      // A leg comes first: the end of the mattress is what closes the bed.
      const states = { [foot]: { opaque: false, quads: [wall("south", 1, 0.2, 0, 0.2), wall("south", 1)] }, [head]: { opaque: false, quads: headQuads } };
      return buildSchematicMesh(1, 1, 2, Uint16Array.from([0, 1]), [head, foot], { ...cube, states }, (_x, _y, z) => z === hiddenZ);
    };
    /** Where each face is along the bed, how wide it is, and which way it looks. */
    const faces = ({ positions: p }: ReturnType<typeof build>) => Array.from({ length: p.length / 18 }, (_, i) => {
      const [ax, ay, z, bx, by, , cx, cy] = p.slice(i * 18, i * 18 + 9);
      const xs = [...p.slice(i * 18, i * 18 + 18)].filter((_n, k) => k % 3 === 0);
      return [Math.round(z), Number((Math.max(...xs) - Math.min(...xs)).toFixed(1)), Math.sign((bx - ax) * (cy - ay) - (by - ay) * (cx - ax))];
    });
    assert.deepEqual(faces(build([wall("north", 0)], 0)), [[2, 0.2, 1], [2, 1, 1], [1, 1, -1]]);
    assert.deepEqual(faces(build([wall("north", 0)], 1)), [[0, 1, -1], [1, 1, 1]]);
    assert.deepEqual(faces(build([wall("north", 0), wall("south", 1)], 1)), [[0, 1, -1], [1, 1, 1]]);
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

describe("light on faces", () => {
  const assets: McAssets = { ...cube, states: { ...cube.states, "minecraft:lamp": { opaque: true, light: [15, 15, 1, 0, 0], quads: cube.states["minecraft:oak_planks"].quads } } };
  const palette = ["minecraft:air", "minecraft:oak_planks", "minecraft:lamp"];
  const east = cube.states["minecraft:oak_planks"].quads[0];
  const face = (width: number, height: number, length: number, blocks: number[], at: [number, number, number], quad = east) =>
    quadLight(quad, ...at, spreadLight(width, height, length, Uint16Array.from(blocks), palette, assets));

  it("darkens corners against the ground and leaves the top ones clear", () => {
    const lit = face(1, 1, 1, [1], [0, 0, 0]);
    assert.deepEqual(east.verts.map((v, i) => [v[1], Math.round(lit[i].shade * 10) / 10]), [[0, 0.6], [0, 0.6], [1, 1], [1, 1]]);
    assert.ok(lit.every((corner) => corner.sky === 15 && corner.block === 0));
  });

  it("darkens a corner fully when solid blocks stand on both sides of it", () => {
    // One block, with a wall to the south of the cell in front of its east face, on the ground.
    const lit = face(2, 1, 2, [1, 0, 1, 1], [0, 0, 0]);
    const corner = east.verts.findIndex((v) => v[1] === 0 && v[2] === 1);
    assert.ok(Math.abs(lit[corner].shade - 0.4) < 1e-9);
  });

  it("lights the face nearest a lamp most, and shows no corner shade on the lamp", () => {
    const near = face(3, 1, 1, [1, 0, 2], [0, 0, 0]);
    const far = face(4, 1, 1, [1, 0, 0, 2], [0, 0, 0]);
    assert.ok(near[2].block > far[2].block && far[2].block > 0);
    assert.ok(face(1, 1, 1, [2], [0, 0, 0]).every((corner) => corner.shade === 1 && corner.block === 14));
  });

  it("keeps plants free of corner shade and lets a glowing face show its own light", () => {
    const lit = face(1, 1, 1, [1], [0, 0, 0], { ...east, flat: 1, glow: 9 });
    assert.ok(lit.every((corner) => corner.shade === 1 && corner.block === 9));
  });
});

describe("surfaces for the pretty view", () => {
  it("marks lamps by their light, and water and glass by what they are", () => {
    const quads = cube.states["minecraft:oak_planks"].quads.slice(0, 1);
    const states = {
      "minecraft:lamp": { opaque: true, light: [12, 15, 1, 0, 0] as [number, number, number, number, number], quads },
      "minecraft:water": { opaque: false, quads },
      "minecraft:glass": { opaque: false, quads },
    };
    const mesh = buildSchematicMesh(1, 1, 5, new Uint16Array([0, 1, 2, 1, 3]), ["minecraft:lamp", "minecraft:air", "minecraft:water", "minecraft:glass"], { ...cube, states });
    const corners = Array.from({ length: mesh.surfaces.length / 2 }, (_, i) => [mesh.surfaces[i * 2], mesh.surfaces[i * 2 + 1]].join());
    assert.equal(mesh.surfaces.length / 2, mesh.positions.length / 3);
    assert.deepEqual([...new Set(corners)], ["12,0", `0,${WATER}`, `0,${GLASS}`]);
  });

  it("gives metal its gloss, and makes ore and flowers glow without lighting anything", () => {
    const quads = cube.states["minecraft:oak_planks"].quads.slice(0, 1);
    const names = ["minecraft:gold_block", "minecraft:oak_leaves", "minecraft:redstone_block", "minecraft:deepslate_diamond_ore", "minecraft:poppy", "minecraft:potted_poppy"];
    const states = Object.fromEntries(names.map((name) => [name, { opaque: false, quads }]));
    const mesh = buildSchematicMesh(names.length, 1, 1, Uint16Array.from(names, (_, i) => i), names, { ...cube, states });
    const corners = names.map((_, i) => [mesh.surfaces[i * 12], mesh.surfaces[i * 12 + 1], mesh.tones[i * 24 + 3]]);
    assert.deepEqual(corners, [[0, 0, 230], [0, SWAY, 0], [9, EMBER, 179], [8, EMBER, 0], [5, PETAL, 13], [0, 0, 13]]);
    assert.ok(mesh.grid.block.every((level) => level === 0));
  });
});

describe("what the wind moves", () => {
  it("is all of the leaves and of the upper half of a plant, but only the top of one that stands on the ground", () => {
    const quads = cube.states["minecraft:oak_planks"].quads.filter((quad) => quad.verts.some((v) => v[1] > 0.5) && quad.verts.some((v) => v[1] < 0.5)).slice(0, 1);
    const moving = (state: string) => {
      const mesh = buildSchematicMesh(1, 1, 1, new Uint16Array([0]), [state], { ...cube, states: { [state]: { opaque: false, quads } } });
      const sways = (high: boolean) => Array.from({ length: 6 }, (_, i) => i).filter((i) => mesh.positions[i * 3 + 1] > 0.5 === high).every((i) => mesh.surfaces[i * 2 + 1] >= SWAY);
      return [sways(true), sways(false)];
    };
    assert.deepEqual(moving("minecraft:oak_leaves[persistent=true]"), [true, true]);
    assert.deepEqual(moving("minecraft:tall_grass[half=upper]"), [true, true]);
    assert.deepEqual(moving("minecraft:tall_grass[half=lower]"), [true, false]);
    assert.deepEqual(moving("minecraft:poppy"), [true, false]);
    assert.deepEqual(moving("minecraft:stone"), [false, false]);
  });
});

describe("the size of a build", () => {
  it("says how far its farthest corner is from its middle", () => {
    const mesh = buildSchematicMesh(3, 1, 1, new Uint16Array([0, 1, 0]), ["minecraft:oak_planks", "minecraft:air"], cube);
    let farthest = 0;
    for (let i = 0; i < mesh.positions.length; i += 3) {
      farthest = Math.max(farthest, Math.hypot(mesh.positions[i] - mesh.center[0], mesh.positions[i + 1] - mesh.center[1], mesh.positions[i + 2] - mesh.center[2]));
    }
    assert.ok(farthest > 0);
    assert.ok(Math.abs(mesh.radius - farthest) < 1e-9);
  });

  it("is nothing for a build of air", () => {
    assert.equal(buildSchematicMesh(1, 1, 1, new Uint16Array([0]), ["minecraft:air"], cube).radius, 0);
  });
});
