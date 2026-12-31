import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { similarBuilds, tellingTags } from "./similar";

const build = (id: string, more: object = {}) => ({ id, category: "houses", name: id, tags: [] as string[], main: [] as string[], blocks: 100, shape: undefined as string | undefined, ...more });

describe("similar builds", () => {
  const cozy = build("cozy", { tags: ["cottage"], main: ["Oak Planks", "Stone"], shape: "cozy" });
  const twin = build("twin", { tags: ["cottage"], main: ["Oak Planks", "Stone"] });
  const near = build("near", { main: ["Oak Planks"], blocks: 120 });
  const birch = build("lodge-1", { main: ["Birch Planks"], shape: "lodge-1" });
  const oak = build("lodge-2", { main: ["Oak Planks"], shape: "lodge-1" });
  const all = [cozy, build("cozy-2", { ...cozy, id: "cozy-2" }), near, twin, birch, oak, build("tower", { category: "towers", blocks: 90000 }), build("far", { blocks: 90000 })];
  it("puts the most alike first, each build once in its nearest palette, and never its own palettes", () => {
    assert.deepEqual(similarBuilds(cozy, all).map(({ id }) => id), ["twin", "lodge-2", "near"]);
    assert.deepEqual(similarBuilds(cozy, all, 1).map(({ id }) => id), ["twin"]);
  });
  it("leaves out tags that only repeat the name or the category", () => {
    assert.deepEqual(tellingTags({ ...build("x"), name: "Silver Brewer", category: "redstone", tags: ["silver brewer", "redstone", "brew", "wireless", "wireless"] }), ["brew", "wireless"]);
  });
});
