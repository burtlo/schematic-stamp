import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { changesText, hasChanges, layerChoice, saveNote, saveProblem, suggestedName, type StampChanges } from "./saveOffer";

const asBuilt: StampChanges = { stampId: "gate", stampName: "Gate", swappedTo: [], textured: [], settings: { count: 0, words: [] }, furniture: 0, layers: null, layersHoldBlocks: true, kindsHidden: false, testsLost: false };
const swapped = { ...asBuilt, swappedTo: ["Cyan Concrete"] };
const cut = { ...asBuilt, layers: "Y 1–3" };
const mixed = { ...asBuilt, textured: ["Stone"] };
const set = { ...asBuilt, settings: { count: 2, words: ["Oak Fence Gate closed"] } };
const both = { ...swapped, layers: "Y 1–3" };

describe("saving changes as a new stamp", () => {
  it("offers nothing for a stamp shown as built, whatever kinds of block are hidden", () => {
    assert.equal(hasChanges(asBuilt), false);
    assert.equal(hasChanges({ ...asBuilt, kindsHidden: true }), false);
    assert.deepEqual([swapped, mixed, set, cut, both].map(hasChanges), [true, true, true, true, true]);
  });

  it("says what changed", () => {
    assert.equal(changesText(swapped), "1 kind of block swapped");
    assert.equal(changesText({ ...both, swappedTo: ["Quartz", "Quartz"] }), "2 kinds of block swapped · layers Y 1–3 shown");
    assert.equal(changesText(mixed), "Stone textured");
    assert.equal(changesText(cut), "Layers Y 1–3 shown");
    assert.equal(changesText(set), "2 blocks set differently");
    assert.equal(changesText({ ...asBuilt, furniture: 1 }), "1 piece of furniture");
    assert.equal(suggestedName({ ...swapped, furniture: 3 }, false), "Gate (Cyan Concrete, furnished)");
    assert.equal(hasChanges({ ...asBuilt, furniture: 1 }), true);
  });

  it("asks about hidden layers only when both answers make a different stamp", () => {
    assert.deepEqual([swapped, cut, both].map(layerChoice), ["keep", "cut", "ask"]);
    assert.equal(layerChoice({ ...both, layersHoldBlocks: false }), "keep");
  });

  it("names the copy after its blocks once each, and its layers when they are cut", () => {
    assert.equal(suggestedName({ ...both, swappedTo: ["Quartz", "Quartz"] }, true), "Gate (Quartz, layers Y 1–3)");
    assert.equal(suggestedName(both, false), "Gate (Cyan Concrete)");
    assert.equal(suggestedName(set, false), "Gate (Oak Fence Gate closed)");
    assert.equal(suggestedName({ ...set, settings: { count: 3, words: ["a", "b", "c"] } }, false), "Gate (other settings)");
    assert.equal(suggestedName(mixed, false), "Gate (textured Stone)");
  });

  it("says so when every layer is hidden", () => {
    assert.equal(changesText({ ...cut, layers: "Y ", layersHoldBlocks: false }), "No layers shown");
  });

  it("explains empty layers: nothing to save alone, every layer with a swap", () => {
    assert.match(saveProblem({ ...cut, layersHoldBlocks: false }), /nothing to save/);
    assert.equal(saveProblem({ ...both, layersHoldBlocks: false }), "");
    assert.match(saveNote({ ...both, layersHoldBlocks: false }, false), /so every layer is saved/);
  });

  it("says what is left out and what is not", () => {
    assert.equal(saveNote(swapped, false), "");
    assert.match(saveNote(both, true), /only the layers shown/);
    assert.match(saveNote(both, false), /every layer, hidden ones too/);
    assert.match(saveNote({ ...swapped, kindsHidden: true }, false), /still saved/);
    assert.match(saveNote({ ...swapped, testsLost: true }, false), /tests are left out/);
  });
});
