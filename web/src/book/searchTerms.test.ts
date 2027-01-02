import assert from "node:assert/strict";
import { test } from "node:test";
import { nameRank, readSearch, writeSearch, type Known } from "./searchTerms";

const names = { tag: ["castle", "tree", "tree house", "storybook house"], has: ["barrel", "oak log"] };
const known: Known = (kind, text) => {
  const low = text.toLowerCase();
  return names[kind].includes(low) ? "whole" : names[kind].some((name) => name.includes(low)) ? "part" : "none";
};
const read = (typed: string) => readSearch(typed, known);

test("search terms: plain words are left alone, also with a colon or a word that only ends in tag", () => {
  assert.deepEqual(read(" big  tower"), { words: "big tower", terms: [], open: null });
  assert.deepEqual(read("12:30 vintag:x"), { words: "12:30 vintag:x", terms: [], open: null });
});

test("search terms: a term is open while it is typed, and names keep their spaces", () => {
  assert.deepEqual(read("tag:"), { words: "", terms: [{ kind: "tag", text: "" }], open: { kind: "tag", text: "" } });
  assert.deepEqual(read("tall Tag: storybook h").open, { kind: "tag", text: "storybook h" });
  assert.equal(read("tall tag:storybook h").words, "tall");
  assert.deepEqual(read("tag:tree h").open, { kind: "tag", text: "tree h" });
  assert.deepEqual(read("tag:nothing like it").open, { kind: "tag", text: "nothing like it" });
});

test("search terms: words after a whole name are words again, and terms add up", () => {
  assert.deepEqual(read("old tag:castle tower"), { words: "old tower", terms: [{ kind: "tag", text: "castle" }], open: null });
  assert.deepEqual(read('tag:"tree" house'), { words: "house", terms: [{ kind: "tag", text: "tree" }], open: null });
  const both = read("tag:castle has:oak log");
  assert.deepEqual(both.terms, [{ kind: "tag", text: "castle" }, { kind: "has", text: "oak log" }]);
  assert.deepEqual(both.open, { kind: "has", text: "oak log" });
});

test("search terms: written back they read the same", () => {
  const { words, terms } = read("old tag:storybook house has:barrel");
  assert.equal(writeSearch(words, terms), 'old tag:"storybook house" has:barrel');
  assert.deepEqual(read(writeSearch(words, terms)).terms, terms);
  assert.equal(writeSearch("old", []), "old");
});

test("search terms: the name itself comes before one that starts with it, then one with a word that does", () => {
  assert.deepEqual(["staircase", "modern castle", "castle gate", "Castle"].sort((a, b) => nameRank(a, "castle") - nameRank(b, "castle")), ["Castle", "castle gate", "modern castle", "staircase"]);
});
