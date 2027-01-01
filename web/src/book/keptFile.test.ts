import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { KeptFile } from "../../kept.server";

describe("the file of favorites and collections", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "kept-")), "library", "collections.json");
  const kept = new KeptFile(file);
  it("starts empty, and keeps the one before", () => {
    assert.deepEqual(kept.read(), { favorites: [], collections: [] });
    assert.equal(kept.change({ changes: [{ do: "make", id: "benches", name: "Benches", stamps: ["a"] }] }).changed, true);
    assert.equal(kept.change({ changes: [{ do: "put", tab: "c:benches", stamp: "a", on: true }] }).changed, false);
    kept.change({ changes: [{ do: "put", tab: "favorites", stamp: "a", on: true }] });
    assert.deepEqual(new KeptFile(file).read(), { favorites: ["a"], collections: [{ id: "benches", name: "Benches", ids: ["a"] }] });
    assert.deepEqual(JSON.parse(fs.readFileSync(`${file}.bak`, "utf8")).favorites, []);
  });
  it("refuses what is not a change, and never writes over a file it cannot read", () => {
    assert.throws(() => kept.change({ changes: [{ do: "put", tab: "favorites", stamp: "../a", on: true }] }));
    assert.throws(() => kept.change({}));
    fs.writeFileSync(file, "half a file");
    assert.throws(() => kept.change({ changes: [{ do: "put", tab: "favorites", stamp: "b", on: true }] }));
    assert.equal(fs.readFileSync(file, "utf8"), "half a file");
  });
});
