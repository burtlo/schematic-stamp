import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { blockRows, createBlockFilter, hiddenStates } from "./visibility";

const palette = ["minecraft:air", "minecraft:repeater[delay=1]", "minecraft:repeater[delay=2]", "minecraft:redstone_wire[power=0]", "minecraft:stone"];

describe("block visibility", () => {
  it("lists each kind of block once by its item, most common first, without air", () => {
    assert.deepEqual(blockRows([0, 0, 1, 2, 2, 3, 0], palette, new Set(["minecraft:air"])), [
      { id: "minecraft:repeater", count: 3 },
      { id: "minecraft:redstone", count: 1 },
    ]);
  });

  it("hides every state of a kind, and shows it again", () => {
    const filter = createBlockFilter();
    assert.equal(filter.active(), false);
    filter.set("minecraft:repeater", false);
    assert.deepEqual(hiddenStates(palette, filter), [false, true, true, false, false]);
    assert.deepEqual(filter.hidden(), ["minecraft:repeater"]);
    filter.set("minecraft:repeater", true);
    assert.equal(filter.active(), false);
  });

  it("shows one kind alone, moves to another, and goes back to what was hidden before", () => {
    const filter = createBlockFilter();
    filter.set("minecraft:stone", false);
    filter.solo("minecraft:repeater");
    assert.deepEqual(hiddenStates(palette, filter), [true, false, false, true, true]);
    assert.equal(filter.shown("minecraft:observer"), false, "kinds only in the next stamp stay hidden too");
    filter.set("minecraft:stone", true);
    assert.deepEqual(filter.only(), ["minecraft:repeater", "minecraft:stone"]);
    filter.solo("minecraft:redstone");
    assert.deepEqual(filter.only(), ["minecraft:redstone"]);
    filter.solo("minecraft:redstone");
    assert.equal(filter.only(), null);
    assert.deepEqual(filter.hidden(), ["minecraft:stone"]);
    filter.showAll();
    assert.equal(filter.active(), false);
  });
});
