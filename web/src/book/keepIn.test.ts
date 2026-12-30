import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { keptText } from "./keepIn";

describe("where a stamp is kept", () => {
  it("is said in a few words", () => {
    assert.equal(keptText([]), "");
    assert.equal(keptText(["Favorites"]), "In Favorites");
    assert.equal(keptText(["Favorites", "Clocks", "Castle build"]), "In Favorites, Clocks and Castle build");
  });
});
