import assert from "node:assert/strict";
import test from "node:test";
import { paneAfter } from "./phoneLayout";

test("opening a stamp shows it, and one tapped in the list leaves the list in reach", () => {
  assert.equal(paneAfter("view", false), "view");
  assert.equal(paneAfter("stamps", false), "stamps");
});

test("the start page takes the screen once the stamp is closed", () => {
  for (const pane of ["view", "stamps", "build"] as const) assert.equal(paneAfter(pane, true), "view");
});
