import assert from "node:assert/strict";
import { test } from "node:test";
import { commonTags, searchText } from "./tags";

const stamp = (id: string, category: string, tags: string[], shape?: string) => ({ id, name: id, category, tags, shape });
const barrels = [stamp("a1", "barrels", ["barrel", "round"], "a"), stamp("a2", "barrels", ["barrel", "round"], "a"), stamp("b", "barrels", ["barrel", "round", "tap"]), stamp("c", "barrels", ["barrel"])];
const all = [...barrels, stamp("d", "others", ["tap", "garden"]), stamp("e", "others", ["tap"])];

test("common tags: palettes of a build count once, and a tag that every build here has is left out", () => {
  assert.deepEqual(commonTags(barrels, all, "", 9), [{ tag: "round", count: 2 }]);
});

test("common tags: typed for, any tag is found, counted everywhere when it is next to alone here", () => {
  assert.deepEqual(commonTags(barrels, all, "TAP", 9), [{ tag: "tap", count: 3 }]);
  assert.deepEqual(commonTags(barrels, all, "gard", 9), [{ tag: "garden", count: 1 }]);
});

test("common tags: a tag counts what searching for it finds, names too", () => {
  const named = [...all, stamp("round table", "others", [])];
  assert.deepEqual(commonTags(named, named, "round", 9), [{ tag: "round", count: 3 }]);
  assert.equal(commonTags(all, all, "", 1).length, 1);
});

test("search text: a stamp's other words find it, and are no tags of its own", () => {
  const sofa = { ...stamp("sofa", "details", ["sofa"]), words: ["couch", "interior piece"] };
  assert.ok(searchText(sofa).includes("couch"));
  assert.deepEqual(commonTags([...all, sofa], [...all, sofa], "couch", 9), []);
});
