import assert from "node:assert/strict";
import { test } from "node:test";
import type { BakedState } from "./meshBuild";
import { turnedPlace, turnModel, turnStand, turnState } from "./turnState";

test("turns every setting that has a direction, and only those", () => {
  const turned: [string, string][] = [
    ["minecraft:stone", "minecraft:stone"],
    ["minecraft:oak_stairs[facing=south,half=top,shape=inner_left]", "minecraft:oak_stairs[facing=west,half=top,shape=inner_left]"],
    ["minecraft:barrel[facing=up,open=false]", "minecraft:barrel[facing=up,open=false]"],
    ["minecraft:oak_log[axis=x]", "minecraft:oak_log[axis=z]"],
    ["minecraft:oak_log[axis=y]", "minecraft:oak_log[axis=y]"],
    ["minecraft:oak_fence[east=true,north=false,south=false,west=false]", "minecraft:oak_fence[east=false,north=false,south=true,west=false]"],
    ["minecraft:oak_sign[rotation=14]", "minecraft:oak_sign[rotation=2]"],
    ["minecraft:rail[shape=south_east]", "minecraft:rail[shape=south_west]"],
    ["minecraft:rail[shape=north_south]", "minecraft:rail[shape=east_west]"],
    ["minecraft:rail[shape=ascending_east]", "minecraft:rail[shape=ascending_south]"],
  ];
  for (const [from, to] of turned) assert.equal(turnState(from, 1), to);
});

test("four turns bring everything back", () => {
  for (const state of ["minecraft:rail[shape=north_west]", "minecraft:lectern[facing=east]", "minecraft:minecart[rotation=3,uphill=west]", "minecraft:glass_pane[east=true,north=true,south=false,west=false]", "minecraft:glow_item_frame[facing=up,turn=3]", "minecraft:skeleton_skull[rotation=5]"]) {
    let now = state;
    for (let i = 0; i < 4; i++) now = turnState(now, 1);
    assert.equal(now, state);
    assert.equal(turnState(state, 4), state);
    assert.equal(turnState(turnState(state, 3), 1), state);
  }
});

test("turns places, stands and drawings the same way", () => {
  // The back left corner of a box three long goes to its back right.
  assert.deepEqual(turnedPlace(0, 0, 3), [2, 0]);
  const stand = turnStand({ x: 0.5, y: 1, z: 0.5, state: "minecraft:armor_stand[rotation=0]" }, 2, 3, 1);
  assert.deepEqual(stand, { x: 2.5, y: 1, z: 0.5, state: "minecraft:armor_stand[rotation=2]" });

  const face = { verts: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]], shade: 0.8, cull: "south" };
  const { quads } = turnModel({ quads: [face] } as unknown as BakedState, 1);
  assert.ok(quads[0].verts.every(([x]) => x === 0));
  assert.equal(quads[0].cull, "west");
  assert.equal(quads[0].shade, 0.6);
});
