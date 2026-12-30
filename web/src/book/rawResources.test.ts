import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { rawResources, type Recipes } from "./rawResources";

const recipes: Recipes = {
  woods: {
    oak: { "#planks": "oak_planks", "#slab": "oak_slab", "#log": "oak_log" },
    birch: { "#planks": "birch_planks", "#slab": "birch_slab", "#log": "birch_log" },
  },
  made: {
    oak_planks: [4, "craft", { oak_log: 1 }],
    birch_planks: [4, "craft", { birch_log: 1 }],
    oak_stairs: [4, "craft", { oak_planks: 6 }],
    birch_stairs: [4, "craft", { birch_planks: 6 }],
    stick: [4, "craft", { "#planks": 2 }],
    oak_fence: [3, "craft", { oak_planks: 4, stick: 2 }],
    ladder: [3, "craft", { stick: 7 }],
    stone: [1, "smelt", { cobblestone: 1 }],
    stone_slab: [2, "cut", { stone: 1 }],
  },
};
const raw = (...blocks: [string, number][]) => rawResources(blocks.map(([id, count]) => ({ id: `minecraft:${id}`, count })), recipes);
const counts = (result: ReturnType<typeof raw>) => Object.fromEntries(result.rows.map((row) => [row.id.replace("minecraft:", ""), row.count]));

describe("raw resources", () => {
  it("goes from stairs to logs, in whole crafts", () => {
    assert.deepEqual(counts(raw(["oak_stairs", 4])), { oak_log: 2 });
    assert.deepEqual(counts(raw(["oak_stairs", 5])), { oak_log: 3 });
  });

  it("shares what is left over between blocks", () => {
    // Alone these take 2 logs each; together their 10 planks and 2 for sticks come from 3.
    assert.deepEqual(counts(raw(["oak_stairs", 4])), { oak_log: 2 });
    assert.deepEqual(counts(raw(["oak_fence", 3])), { oak_log: 2 });
    assert.deepEqual(counts(raw(["oak_stairs", 4], ["oak_fence", 3])), { oak_log: 3 });
  });

  it("uses the build's own wood where any will do, else oak", () => {
    assert.deepEqual(counts(raw(["ladder", 3])), { oak_log: 1 });
    assert.deepEqual(counts(raw(["ladder", 3], ["birch_stairs", 40])), { birch_log: 16 });
  });

  it("adds what is placed as it is to what is made of it, and says what it goes into", () => {
    const { rows } = raw(["oak_log", 10], ["oak_stairs", 4], ["dirt", 7]);
    assert.deepEqual(rows.find((row) => row.id === "minecraft:oak_log"), { id: "minecraft:oak_log", count: 12, into: ["minecraft:oak_stairs"] });
    assert.deepEqual(rows.find((row) => row.id === "minecraft:dirt"), { id: "minecraft:dirt", count: 7, into: [] });
  });

  it("counts the coal and says when stone is cut", () => {
    const result = raw(["stone_slab", 40]);
    assert.deepEqual([counts(result), result.fuel, result.cut], [{ cobblestone: 20 }, 3, true]);
    assert.deepEqual([raw(["oak_stairs", 4]).fuel, raw(["oak_stairs", 4]).cut], [0, false]);
  });
});
