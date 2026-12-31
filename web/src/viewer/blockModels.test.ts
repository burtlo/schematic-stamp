import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { drawnStates, fileName, matchingState } from "./blockModels";

it("reads the models of carts and stands as well as blocks", () => {
  const cart = "minecraft:minecart[rotation=0,uphill=west]";
  assert.deepEqual(drawnStates({ palette: ["minecraft:stone"], stands: [{ x: 0.5, y: 0, z: 0.5, state: cart }] }), ["minecraft:stone", cart]);
  assert.deepEqual(drawnStates({ palette: ["minecraft:stone"] }), ["minecraft:stone"]);
});

describe("finding a state's model in its block file", () => {
  it("ignores settings that are not drawn, and accepts ones left out", () => {
    const states = ["minecraft:oak_slab[type=bottom]", "minecraft:oak_slab[type=top]"];
    assert.equal(matchingState(states, "minecraft:oak_slab[type=top,waterlogged=true]"), states[1]);
    assert.equal(matchingState(states, "minecraft:oak_slab"), states[0]);
    assert.equal(matchingState(["minecraft:sand"], "minecraft:sand"), "minecraft:sand");
    assert.equal(matchingState([], "minecraft:sand"), undefined);
  });

  it("prefers the very same state over an earlier one that names less", () => {
    const states = ["minecraft:candle[lit=true]", "minecraft:candle[lit=true,waterlogged=true]"];
    assert.equal(matchingState(states, states[1]), states[1]);
  });

  it("keeps other mods' blocks apart from the game's", () => {
    assert.equal(fileName("minecraft:oak_slab"), "oak_slab.json");
    assert.equal(fileName("create:oak_slab"), "create__oak_slab.json");
  });
});
