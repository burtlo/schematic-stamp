import assert from "node:assert/strict";
import { test } from "node:test";
import { addOwn, readOwn, sizeOf } from "./libraryFile";

const store = (start: Record<string, string>) => {
  const kept = new Map(Object.entries(start));
  return { kept, getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) };
};
const P = "stamp-book:palettes";
const F = "stamp-book:floors";

test("only what someone made goes along, not how the book is set up", () => {
  assert.deepEqual(readOwn(store({ [P]: "[]", "stamp-book:theme": "bright", "schematic-stamp-book": "{}" })), { [P]: "[]" });
});

test("palettes and floors of both books are kept, and one side wins where both have one", () => {
  const mine = { [P]: '[{"name":"A","blocks":[1]},{"name":"B","blocks":[1]}]', [F]: '{"x":1,"y":1}' };
  const theirs = { [P]: '[{"name":"B","blocks":[2]},{"name":"C","blocks":[2]}]', [F]: '{"y":2,"z":2}' };
  const added = store(mine);
  addOwn(theirs, false, added);
  assert.deepEqual(JSON.parse(added.kept.get(P)!), [{ name: "C", blocks: [2] }, { name: "A", blocks: [1] }, { name: "B", blocks: [1] }]);
  assert.deepEqual(JSON.parse(added.kept.get(F)!), { y: 1, z: 2, x: 1 });
  const same = store(mine);
  addOwn(theirs, true, same);
  assert.deepEqual(JSON.parse(same.kept.get(P)!), [{ name: "A", blocks: [1] }, { name: "B", blocks: [2] }, { name: "C", blocks: [2] }]);
  assert.deepEqual(JSON.parse(same.kept.get(F)!), { x: 1, y: 2, z: 2 });
});

test("an empty browser takes theirs, and what cannot be read or is unknown is left out", () => {
  const empty = store({});
  addOwn({ [P]: '[{"name":"A"}]', [F]: "{", "stamp-book:theme": '"bright"', "stamp-book:rooms": 4 }, false, empty);
  assert.deepEqual([...empty.kept], [[P, '[{"name":"A"}]']]);
});

test("sizes are said in MB and GB", () => {
  assert.deepEqual([sizeOf(200), sizeOf(251_584_834), sizeOf(1_240_000_000)], ["1 MB", "252 MB", "1.2 GB"]);
});
