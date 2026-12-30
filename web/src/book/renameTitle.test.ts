import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { nameProblem, tidyName } from "./renameTitle";

describe("a stamp's new name", () => {
  it("is kept on one line without spaces around it", () => {
    assert.equal(tidyName("  Baker's \n house\u00a0"), "Baker's house");
  });
  it("has to be there, and not be too long", () => {
    assert.equal(nameProblem("Bakery"), null);
    assert.equal(nameProblem("x".repeat(120)), null);
    assert.match(nameProblem("")!, /needs a name/);
    assert.match(nameProblem("x".repeat(121))!, /up to 120 letters; this has 121/);
  });
});
