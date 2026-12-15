import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { McAssets } from "../schem/meshBuild";
import { BenchRun, resolveState, type BenchCircuit } from "./benchRun";

const baked = (states: string[]): McAssets =>
  ({ empty: ["minecraft:air"], atlas: "", states: Object.fromEntries(states.map((s) => [s, { opaque: false, quads: [] }])) }) as unknown as McAssets;

const circuit: BenchCircuit = {
  id: "lamp",
  passed: false,
  ticks: 100,
  failures: [{ tick: 90, test: "lights", message: "Q should be 1" }],
  outputs: { Q: ["1:0", "40:1", "60:0"] },
  watch: { lever: ["1:0 lever[powered=false]", "30:1 lever[powered=true]"] },
  snapshots: [{ tick: 40, test: "lights", reason: "lamp on: {\"Q\":1}" }],
  trace: {
    "0,0,0": ["1:lever[face=floor,powered=false]", "30:lever[face=floor,powered=true]"],
    "1,0,0": ["1:redstone_lamp[lit=false]", "40:redstone_lamp[lit=true]", "60:redstone_lamp[lit=false]"],
    "1,1,0": ["50:stone", "70:air"],
  },
  log: [
    { tick: 61, test: "", step: "let the circuit settle" },
    { tick: 61, test: "lights", step: "start lights" },
    { tick: 90, test: "lights", step: "expect" },
  ],
};

const volume = { width: 2, height: 2, length: 1, blocks: new Uint16Array([1, 2, 0, 0]), palette: ["minecraft:air", "minecraft:lever[face=floor,powered=false]", "minecraft:redstone_lamp[lit=false]"] };
const assets = baked(["minecraft:lever[face=floor,powered=false]", "minecraft:lever[face=floor,powered=true]", "minecraft:redstone_lamp[lit=false]", "minecraft:redstone_lamp[lit=true]", "minecraft:stone"]);

describe("BenchRun", () => {
  const run = new BenchRun(circuit);
  const state = (tick: number, x: number, y: number) => {
    const { blocks, palette } = run.volumeAt(volume, tick, assets);
    return palette[blocks[x + y * 2]];
  };

  it("shows each block as the game had it at a tick", () => {
    assert.equal(state(10, 1, 0), "minecraft:redstone_lamp[lit=false]");
    assert.equal(state(45, 1, 0), "minecraft:redstone_lamp[lit=true]");
    assert.equal(state(45, 0, 0), "minecraft:lever[face=floor,powered=true]");
    assert.equal(state(60, 1, 0), "minecraft:redstone_lamp[lit=false]");
  });

  it("places and removes blocks the run added", () => {
    assert.equal(state(10, 1, 1), "minecraft:air");
    assert.equal(state(55, 1, 1), "minecraft:stone");
    assert.equal(state(80, 1, 1), "minecraft:air");
  });

  it("leaves the saved volume alone", () => {
    run.volumeAt(volume, 45, assets);
    assert.deepEqual([...volume.blocks], [1, 2, 0, 0]);
  });

  it("reads outputs and watches at a tick", () => {
    assert.deepEqual(run.linesAt(45), [{ name: "Q", value: "1" }, { name: "lever", value: "1 lever[powered=true]" }]);
    assert.equal(run.stepAt(70), "lights · start lights");
    assert.equal(run.stepAt(10), "settling");
  });

  it("marks test starts, breakpoints and failures in tick order", () => {
    assert.deepEqual(run.marks.map((m) => [m.tick, m.kind]), [[40, "output"], [40, "break"], [60, "output"], [61, "test"], [90, "fail"]]);
    assert.equal(run.nextMark(40, 1), 60);
    assert.equal(run.nextMark(61, -1), 60);
    assert.equal(run.nextMark(90, 1), undefined);
  });
});

describe("resolveState", () => {
  const dust = baked(["minecraft:redstone_wire[east=side,power=0,west=side]", "minecraft:redstone_wire[east=none,power=15,west=none]"]);
  const byBase = new Map([["minecraft:redstone_wire", Object.keys(dust.states)]]);

  it("keeps a baked state", () => {
    assert.equal(resolveState("minecraft:redstone_wire[east=side,power=0,west=side]", dust, byBase), "minecraft:redstone_wire[east=side,power=0,west=side]");
  });

  it("falls back to the same block with the most matching properties", () => {
    assert.equal(resolveState("minecraft:redstone_wire[east=side,power=7,west=side]", dust, byBase), "minecraft:redstone_wire[east=side,power=0,west=side]");
  });
});
