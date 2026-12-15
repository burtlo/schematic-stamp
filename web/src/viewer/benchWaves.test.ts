import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BenchRun, type BenchCircuit } from "./benchRun";
import { eventsOf, kindOf, pointAt, signalsOf } from "./benchWaves";
import type { CircuitFile } from "./benchDebug";

/** A night light run: night at 89 lights the lamps (dust reaches them a tick later), a wrong check fails at 150. */
const report: BenchCircuit = {
  id: "night",
  passed: false,
  ticks: 160,
  failures: [{ tick: 150, test: "wrong", message: "expect {\"L1\":0}: L1 should be 0 but is 1" }],
  outputs: { L1: ["1:0", "92:1"] },
  trace: {
    "1,0,0": ["1:redstone_lamp[lit=false]", "92:redstone_lamp[lit=true]"],
    "0,1,0": ["1:daylight_detector[inverted=true,power=0]", "91:daylight_detector[inverted=true,power=11]"],
    "1,1,0": ["1:redstone_wire[power=0]", "91:redstone_wire[power=11]"],
    "2,1,0": ["1:redstone_wire[power=0]", "91:redstone_wire[power=10]"],
    "1,2,0": ["1:repeater[delay=1,powered=false]", "95:repeater[delay=1,powered=true]"],
  },
  log: [
    { tick: 1, test: "", step: "start at noon" },
    { tick: 60, test: "test 1", step: "start test 1" },
    { tick: 60, test: "test 1", step: "set {D=0}" },
    { tick: 89, test: "test 1", step: "row 0:0" },
    { tick: 89, test: "test 1", step: "set {D=15}" },
    { tick: 118, test: "test 1", step: "row f:1" },
    { tick: 120, test: "wrong", step: "start wrong" },
    { tick: 150, test: "wrong", step: "expect {\"L1\":0}" },
  ],
};
const circuit: CircuitFile = {
  ports: [
    { name: "D", kind: "input", x: 0, y: 1, z: 0, block: "daylight_detector" },
    { name: "L1", kind: "output", x: 1, y: 0, z: 0, block: "redstone_lamp" },
  ],
  tests: [],
  debug: { watch: [{ name: "dust#2", x: 2, y: 1, z: 0 }] },
};
const run = new BenchRun(report);

describe("signals", () => {
  it("picks a track for each kind of block", () => {
    assert.equal(kindOf(["redstone_wire[power=0]", "redstone_wire[power=11]"]).kind, "power");
    assert.equal(kindOf(["redstone_lamp[lit=false]"]).kind, "bool");
    assert.deepEqual(kindOf(["composter[level=0]", "composter[level=3]"]), { kind: "number", prop: "level" });
  });

  it("groups inputs, outputs, watches and the selected block", () => {
    const signals = signalsOf(run, circuit, { x: 1, y: 2, z: 0 }, () => "repeater#1");
    assert.deepEqual(signals.map((s) => [s.group, s.name, s.kind]), [
      ["Inputs", "D", "power"],
      ["Outputs", "L1", "bool"],
      ["Watches", "dust#2", "power"],
      ["Selected", "repeater#1", "bool"],
    ]);
  });

  it("shows propagation: the detector and dust at 91, the lamp at 92, the repeater at 95", () => {
    const signals = signalsOf(run, circuit, { x: 1, y: 2, z: 0 }, () => "repeater#1");
    const firstOn = (name: string) => signals.find((s) => s.name === name)!.points.find((p) => p.value > 0)!.tick;
    assert.deepEqual(["D", "dust#2", "L1", "repeater#1"].map(firstOn), [91, 91, 92, 95]);
    assert.equal(pointAt(signals.find((s) => s.name === "dust#2")!, 100)!.value, 10);
  });

  it("does not repeat a point whose value did not change", () => {
    const signals = signalsOf(run, circuit, null, () => undefined);
    assert.equal(signals.find((s) => s.name === "L1")!.points.length, 2);
  });
});

describe("events", () => {
  it("puts test starts, inputs and checks on the timeline, failed ones at their tick", () => {
    const events = eventsOf(run).map((e) => [e.tick, e.kind, e.ok]);
    assert.deepEqual(events, [
      [60, "test", undefined],
      [60, "input", undefined],
      [89, "check", true],
      [89, "input", undefined],
      [118, "check", true],
      [120, "test", undefined],
      [150, "check", false],
    ]);
  });
});
