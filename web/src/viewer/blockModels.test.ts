import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { matchingState } from "./blockModels";

describe("finding a state's model in its block file", () => {
  it("ignores settings that are not drawn, and accepts ones left out", () => {
    const states = ["minecraft:oak_slab[type=bottom]", "minecraft:oak_slab[type=top]"];
    assert.equal(matchingState(states, "minecraft:oak_slab[type=top,waterlogged=true]"), states[1]);
    assert.equal(matchingState(states, "minecraft:oak_slab"), states[0]);
    assert.equal(matchingState(["minecraft:sand"], "minecraft:sand"), "minecraft:sand");
    assert.equal(matchingState([], "minecraft:sand"), undefined);
  });
});
