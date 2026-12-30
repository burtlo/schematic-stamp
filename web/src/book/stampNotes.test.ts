import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { stepsHtml, tidyLines, withStep } from "./stampNotes";

describe("a stamp's description and setup notes", () => {
  it("keeps lines, with one empty line at most between them", () => {
    assert.equal(tidyLines("  A  bakery. \r\n\n\n\nFaces\u00a0south.\n"), "A bakery.\n\nFaces south.");
  });
  it("changes, adds or takes out one note", () => {
    assert.deepEqual(withStep(["a", "b"], 1, "c"), ["a", "c"]);
    assert.deepEqual(withStep(["a", "b"], 2, "c"), ["a", "b", "c"]);
    assert.deepEqual(withStep(["a", "b"], 0, ""), ["b"]);
  });
  it("shows notes as text and always offers to add one", () => {
    assert.match(stepsHtml(["<b>"]), /&lt;b&gt;/);
    assert.match(stepsHtml([]), /^<li class="add-step">/);
  });
});
