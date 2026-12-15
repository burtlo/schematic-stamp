import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BenchRun, type BenchCircuit } from "./benchRun";
import { eventsOf, kindOf, pointAt, signalsOf } from "./benchWaves";
import { CONDITIONS, breakpointFor, breakpointHits, conditionOf, propValue, valueAt, watchableProps, type Breakpoint, type CircuitFile } from "./benchDebug";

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

describe("watching a property", () => {
  const withWatches = (watch: NonNullable<CircuitFile["debug"]>["watch"]): CircuitFile => ({ ...circuit, debug: { watch } });

  it("lists the numbers and switches a block has, the most telling first", () => {
    assert.deepEqual(watchableProps("repeater[delay=1,facing=north,locked=false,powered=true]"), ["powered", "locked", "delay"]);
    assert.deepEqual(watchableProps("redstone_wire[east=side,power=11,west=none]"), ["power"]);
    assert.equal(propValue("redstone_lamp[lit=true]", "lit"), 1);
  });

  it("draws a watched dust's power as 0–15 and a repeater's delay as a number", () => {
    const signals = signalsOf(run, withWatches([{ name: "dust#2.power", x: 2, y: 1, z: 0, prop: "power" }, { name: "rep.delay", x: 1, y: 2, z: 0, prop: "delay" }]), null, () => undefined);
    const dust = signals.find((s) => s.name === "dust#2.power")!;
    assert.equal(dust.kind, "power");
    assert.deepEqual(dust.points.map((p) => [p.tick, p.value]), [[1, 0], [91, 10]]);
    assert.equal(signals.find((s) => s.name === "rep.delay")!.kind, "number");
    assert.equal(valueAt(run, withWatches([{ name: "dust#2.power", x: 2, y: 1, z: 0, prop: "power" }]), "dust#2.power", 100), 10);
  });

  it("watches the lamp port's lit state as its own row, and leaves hidden watches off the timeline", () => {
    const signals = signalsOf(run, withWatches([{ name: "L1.lit", x: 1, y: 0, z: 0, prop: "lit" }, { name: "dust#2", x: 2, y: 1, z: 0, hidden: true }]), null, () => undefined);
    assert.deepEqual(signals.filter((s) => s.group === "Watches").map((s) => [s.name, s.kind]), [["L1.lit", "bool"]]);
  });
});

describe("pause conditions", () => {
  const c: CircuitFile = { ...circuit, debug: { watch: [{ name: "dust#2.power", x: 2, y: 1, z: 0, prop: "power" }] } };
  const at = (bp: Breakpoint) => breakpointHits(run, { ...c, debug: { ...c.debug, breakpoints: [bp] } }).map((h) => h.tick);

  it("round-trips each condition through the test file's form", () => {
    for (const kind of CONDITIONS) assert.equal(conditionOf(breakpointFor(kind, "L1", 1, 5)), kind);
  });

  it("pauses when a lamp turns on, when dust power goes above or drops below a level, and while it equals one", () => {
    assert.deepEqual(at(breakpointFor("becomes", "L1", 1)), [92]);
    assert.deepEqual(at(breakpointFor("exceeds", "dust#2.power", 5)), [91]);
    assert.deepEqual(at(breakpointFor("below", "dust#2.power", 5)), [1]);
    assert.equal(at(breakpointFor("equals", "dust#2.power", 10)).length, 160 - 91 + 1);
    assert.deepEqual(at(breakpointFor("changes", "dust#2.power", 0)), [91]);
  });
});

describe("the map's marks", () => {
  it("draws one layer, with ids, power, and watched, pause point and selected marks", async () => {
    const { mapLayers } = await import("./benchMap");
    const at = (x: number, y: number, z: number) => (y === 1 && z === 0 ? (x === 2 ? "redstone_wire[power=10]" : x === 1 ? "redstone_wire[power=11]" : "daylight_detector[power=11]") : y === 0 && x === 1 && z === 0 ? "redstone_lamp[lit=true]" : "air");
    const ids = new Map([["2,1,0", { id: "dust#2", label: "Dust #2" }]]);
    const layers = mapLayers({ width: 3, height: 2, length: 1 }, at, circuit.ports, 30, { ids, selected: "2,1,0", watched: new Set(["2,1,0"]), breaks: new Set(["2,1,0"]), only: [1] });
    assert.deepEqual(layers.map((l) => l.y), [1]);
    const svg = layers[0].svg;
    for (const part of ['class="map-id">#2<', 'class="map-watch"', 'class="map-break"', 'class="map-selected"', ">10<", 'map-badge input">D<']) assert.ok(svg.includes(part), part);
  });
});
