import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  carriedLayers,
  createSliceState,
  dragRange,
  hiddenSlices,
  isSliceVisible,
  layerRanges,
  layersHoldBlocks,
  layersToSave,
  nextAxis,
  rememberSlices,
  setSliceVisible,
  sliceCount,
  sliceIndices,
  sliceLabel,
  soloLayers,
  voxelHiddenBySlices,
} from "./slices";

const size = (width: number, height: number, length: number) => ({ width, height, length });

describe("slices", () => {
  it("defaults to Y with every layer on every axis visible", () => {
    const state = createSliceState(size(4, 3, 5));
    assert.equal(state.axis, "y");
    assert.equal(sliceCount(state), 3);
    assert.deepEqual(state.layers, { y: [true, true, true], x: [true, true, true, true], z: [true, true, true, true, true] });
  });

  it("lists layers from 0 up on every axis", () => {
    const state = createSliceState(size(2, 3, 1));
    assert.deepEqual(sliceIndices(state), [0, 1, 2]);
    state.axis = "x";
    assert.deepEqual(sliceIndices(state), [0, 1]);
  });

  it("labels layers with schematic coordinates and cycles as the buttons go, X, Y, Z", () => {
    assert.equal(sliceLabel("y", 4), "Y 4");
    assert.equal(sliceLabel("z", 0), "Z 0");
    assert.deepEqual([nextAxis("x"), nextAxis("y"), nextAxis("z")], ["y", "z", "x"]);
  });

  it("keeps hidden layers for the next stamp, and for taller ones after a short one", () => {
    const empty = { y: [], x: [], z: [] };
    const five = createSliceState(size(2, 5, 2), "y", empty);
    for (const layer of [0, 1, 4]) setSliceVisible(five, layer, false);
    let memory = rememberSlices(empty, five);

    const tall = createSliceState(size(2, 8, 2), "y", memory);
    assert.deepEqual(hiddenSlices(tall), [0, 1, 4, 5, 6, 7], "only 2 and 3 stay shown");
    setSliceVisible(tall, 7, true);
    memory = rememberSlices(memory, tall);

    const short = createSliceState(size(2, 3, 2), "y", memory);
    assert.deepEqual(hiddenSlices(short), [0, 1]);
    memory = rememberSlices(memory, short);
    assert.deepEqual(hiddenSlices(createSliceState(size(2, 8, 2), "y", memory)), [0, 1, 4, 5, 6]);
  });

  it("shows everything in a taller stamp when nothing was hidden", () => {
    const memory = rememberSlices({ y: [], x: [], z: [] }, createSliceState(size(1, 2, 1)));
    assert.deepEqual(hiddenSlices(createSliceState(size(1, 6, 1), "y", memory)), []);
  });

  it("shows one layer alone, also when it is the top one and the next stamp is taller", () => {
    assert.deepEqual(carriedLayers(soloLayers(2, 3), 5), [false, false, true, false, false]);
  });

  it("hides voxels by the active axis only", () => {
    const state = createSliceState(size(2, 2, 2));
    assert.equal(setSliceVisible(state, 1, false), true);
    assert.equal(isSliceVisible(state, 1), false);
    assert.deepEqual(hiddenSlices(state), [1]);
    assert.equal(voxelHiddenBySlices(state, 0, 1, 0), true);
    assert.equal(voxelHiddenBySlices(state, 1, 0, 1), false);
    state.axis = "x";
    assert.equal(voxelHiddenBySlices(state, 0, 1, 0), false);
    setSliceVisible(state, 1, false);
    assert.equal(voxelHiddenBySlices(state, 1, 0, 0), true);
    state.axis = "z";
    setSliceVisible(state, 0, false);
    assert.equal(voxelHiddenBySlices(state, 1, 1, 0), true);
    assert.equal(voxelHiddenBySlices(state, 1, 1, 1), false);
  });

  it("ignores out-of-range toggles", () => {
    const state = createSliceState(size(1, 1, 1));
    assert.equal(setSliceVisible(state, 4, false), false);
    assert.equal(setSliceVisible(state, 0, true), false);
  });
});

describe("saving the layers shown", () => {
  it("sends the shown layers of the active axis, and nothing when none are hidden", () => {
    const state = createSliceState(size(2, 4, 3));
    assert.equal(layersToSave(state), null);
    setSliceVisible(state, 1, false);
    assert.deepEqual(layersToSave(state), { axis: "y", shown: [0, 2, 3] });
    state.axis = "x";
    assert.equal(layersToSave(state), null, "layers hidden on another axis are shown");
  });

  it("names layers in runs", () => {
    assert.equal(layerRanges([0, 1, 2, 5, 7, 8]), "0–2, 5, 7–8");
    assert.equal(layerRanges([]), "");
  });

  it("knows when the layers shown are empty", () => {
    // 2×2×1 with one stone at x 1, y 0.
    const volume = { width: 2, height: 2, length: 1, blocks: new Uint16Array([0, 1, 0, 0]), palette: ["minecraft:air", "minecraft:stone"] };
    const holds = (axis: "x" | "y", hidden: number) => {
      const state = createSliceState(size(2, 2, 1), axis);
      setSliceVisible(state, hidden, false);
      return layersHoldBlocks(state, volume, (block) => block === "minecraft:air");
    };
    assert.deepEqual([holds("y", 0), holds("y", 1), holds("x", 0), holds("x", 1)], [false, true, true, false]);
  });
});

describe("dragRange", () => {
  const allShown = [true, true, true, true, true, true];

  it("sets every layer between the start and the pointer, even ones the pointer skipped", () => {
    assert.deepEqual(dragRange(allShown, 1, 4, false), [true, false, false, false, false, true]);
  });

  it("works the same dragging backwards", () => {
    assert.deepEqual(dragRange(allShown, 4, 1, false), dragRange(allShown, 1, 4, false));
  });

  it("puts layers back as they were when the drag walks back over them", () => {
    const out = dragRange(allShown, 0, 5, false);
    assert.deepEqual(dragRange(allShown, 0, 2, false), [false, false, false, true, true, true]);
    assert.notDeepEqual(out, dragRange(allShown, 0, 2, false));
  });

  it("keeps layers hidden before the drag hidden outside its range", () => {
    const start = [true, true, true, true, false, true];
    assert.deepEqual(dragRange(start, 0, 1, false), [false, false, true, true, false, true]);
    assert.deepEqual(dragRange(start, 3, 5, true), [true, true, true, true, true, true]);
  });

  it("does not change the starting layers it was given", () => {
    const start = [true, true, true];
    dragRange(start, 0, 2, false);
    assert.deepEqual(start, [true, true, true]);
  });
});
