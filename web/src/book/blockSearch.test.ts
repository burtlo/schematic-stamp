import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildBlockIndex, stampsUsingAll, suggestBlocks, type BlockIndexFile } from "./blockSearch";

const file: BlockIndexFile = {
  blocks: [
    ["minecraft:redstone", "Redstone Dust"],
    ["minecraft:copper_bulb", "Copper Bulb"],
    ["minecraft:observer", "Observer"],
    ["minecraft:oxidized_copper", "Oxidized Copper"],
  ],
  uses: [[0, 2], [0, 1], [1, 3], []],
};
const ids = ["clock", "bulb-clock", "roof", "empty"];

describe("block search", () => {
  it("joins blocks.json rows to catalog stamps by position", () => {
    const index = buildBlockIndex(file, ids)!;
    assert.deepEqual([...index.stampsWith.get("minecraft:redstone")!], ["clock", "bulb-clock"]);
    assert.equal(index.names.get("minecraft:copper_bulb"), "Copper Bulb");
  });

  it("refuses an index built from a different library", () => {
    assert.equal(buildBlockIndex(file, ["only-one"]), null);
  });

  it("ranks name starts, then word starts, then anywhere; more stamps first", () => {
    const index = buildBlockIndex(file, ids)!;
    assert.deepEqual(suggestBlocks(index, "copper").map((s) => s.name), ["Copper Bulb", "Oxidized Copper"]);
    assert.deepEqual(suggestBlocks(index, "dust").map((s) => s.name), ["Redstone Dust"]);
    assert.deepEqual(suggestBlocks(index, "copper_bulb").map((s) => s.name), ["Copper Bulb"], "ids match too");
    assert.deepEqual(suggestBlocks(index, "c"), [], "one letter is too few");
  });

  it("counts only stamps in view, and skips blocks already chosen or unused there", () => {
    const index = buildBlockIndex(file, ids)!;
    assert.deepEqual(suggestBlocks(index, "re", 6, new Set(["clock"])), [{ id: "minecraft:redstone", name: "Redstone Dust", count: 1 }]);
    assert.deepEqual(suggestBlocks(index, "copper", 6, new Set(["clock"])), [], "no stamp in view uses copper");
    assert.deepEqual(suggestBlocks(index, "copper", 6, undefined, ["minecraft:copper_bulb"]).map((s) => s.id), ["minecraft:oxidized_copper"]);
  });

  it("counts a build once, however many of its palettes use the block", () => {
    const index = buildBlockIndex(file, ids)!;
    const buildOf = (id: string) => (id.includes("clock") ? "clock" : id);
    assert.equal(suggestBlocks(index, "redstone")[0].count, 2);
    assert.equal(suggestBlocks(index, "redstone", 6, undefined, [], buildOf)[0].count, 1);
    assert.equal(suggestBlocks(index, "redstone", 6, new Set(["bulb-clock", "roof"]), [], buildOf)[0].count, 1);
  });

  it("finds stamps that use every chosen block", () => {
    const index = buildBlockIndex(file, ids)!;
    assert.deepEqual([...stampsUsingAll(index, ["minecraft:redstone", "minecraft:copper_bulb"])], ["bulb-clock"]);
    assert.deepEqual([...stampsUsingAll(index, ["minecraft:redstone", "minecraft:nope"])], []);
    assert.deepEqual([...stampsUsingAll(index, [])], []);
  });
});
