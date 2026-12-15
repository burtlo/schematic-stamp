import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BenchRun, type BenchCircuit } from "./benchRun";
import { breakpointHits, describe as say, expectAt, forBench, holds, joinCondition, splitCondition, stateValue, stepText, type CircuitFile } from "./benchDebug";

const report: BenchCircuit = {
  id: "door",
  passed: true,
  ticks: 120,
  failures: [],
  outputs: { Q: ["1:0", "40:1", "60:0", "90:1", "100:0"] },
  trace: {
    "0,0,0": ["1:lever[face=floor,powered=false]", "30:lever[face=floor,powered=true]", "80:lever[face=floor,powered=false]"],
    "2,0,0": ["1:redstone_wire[power=0]", "35:redstone_wire[power=14]", "85:redstone_wire[power=0]"],
  },
  log: [
    { tick: 61, test: "", step: "let the circuit settle" },
    { tick: 61, test: "opens", step: "start opens" },
    { tick: 85, test: "opens", step: "expect" },
    { tick: 85, test: "closes", step: "start closes" },
  ],
};

const circuit = (debug: CircuitFile["debug"]): CircuitFile => ({
  ports: [
    { name: "A", kind: "input", x: 0, y: 0, z: 0, block: "lever" },
    { name: "Q", kind: "output", x: 1, y: 0, z: 0, block: "redstone_lamp" },
  ],
  tests: [{ name: "opens" }, { name: "closes" }],
  debug,
});

describe("conditions", () => {
  it("compare the way the bench does", () => {
    assert.ok(holds(1, 1) && !holds(0, 1));
    assert.ok(holds(8, ">=8") && !holds(7, ">=8") && holds(3, "!=0") && holds(0, "<1") && holds(5, "5"));
    assert.deepEqual(splitCondition(">= 8"), [">=", 8]);
    assert.equal(joinCondition("=", 3), 3);
    assert.equal(joinCondition(">", 0), ">0");
  });

  it("read block states as the bench reads them", () => {
    assert.equal(stateValue("minecraft:redstone_lamp[lit=true]"), 1);
    assert.equal(stateValue("redstone_wire[east=side,power=7,west=none]"), 1);
    assert.equal(stateValue("redstone_wire[power=0]"), 0);
    assert.equal(stateValue("sticky_piston[extended=true,facing=up]"), 1);
    assert.equal(stateValue("lever[face=floor,powered=false]"), 0);
    assert.equal(stateValue("stone"), 0);
  });
});

describe("breakpointHits", () => {
  const run = new BenchRun(report);
  const ticks = (debug: CircuitFile["debug"]) => breakpointHits(run, circuit(debug)).map((h) => h.tick);

  it("fires when a condition starts to hold, each time", () => {
    assert.deepEqual(ticks({ breakpoints: [{ when: { Q: 1 } }] }), [40, 90]);
  });

  it("fires on every change, at a tick, and on chosen hits only", () => {
    assert.deepEqual(ticks({ breakpoints: [{ changes: "Q" }] }), [40, 60, 90, 100]);
    assert.deepEqual(ticks({ breakpoints: [{ at: 50 }] }), [50]);
    assert.deepEqual(ticks({ breakpoints: [{ changes: "Q", hits: 2 }] }), [60]);
    assert.deepEqual(ticks({ breakpoints: [{ changes: "Q", hits: [2, 3] }] }), [60, 90]);
  });

  it("reads ports and watched cells from the trace when the run did not record them", () => {
    assert.deepEqual(ticks({ breakpoints: [{ when: { A: 1 } }] }), [30]);
    assert.deepEqual(ticks({ watch: [{ name: "dust", x: 2, y: 0, z: 0 }], breakpoints: [{ changes: "dust" }] }), [35, 85]);
  });

  it("can be limited to a test, switched off, or name a port the circuit lacks", () => {
    assert.deepEqual(ticks({ breakpoints: [{ when: { Q: 1 }, test: "closes" }] }), [90]);
    assert.deepEqual(ticks({ breakpoints: [{ when: { Q: 1 }, enabled: false }] }), []);
    assert.deepEqual(ticks({ breakpoints: [{ when: { Z: 1 } }] }), []);
  });

  it("marks logpoints apart from breakpoints", () => {
    const hits = breakpointHits(run, circuit({ breakpoints: [{ when: { Q: 1 }, log: true, name: "lamp" }] }));
    assert.deepEqual(hits.map((h) => [h.label, h.log]), [["lamp", true], ["lamp (hit 2)", true]]);
    run.setBreaks(hits);
    assert.deepEqual(run.marks.filter((m) => m.kind === "log").map((m) => m.tick), [40, 90]);
  });
});

describe("building tests", () => {
  const run = new BenchRun(report);

  it("expects the outputs the run shows at a tick", () => {
    assert.deepEqual(expectAt(run, circuit(undefined), 45), { expect: { Q: 1 } });
    assert.deepEqual(expectAt(run, circuit(undefined), 70), { expect: { Q: 0 } });
  });

  it("describes steps and breakpoints", () => {
    assert.equal(stepText({ set: { A: 1 } }), "set A=1");
    assert.equal(stepText({ run: 20 }), "run 20 ticks");
    assert.equal(say({ when: { Q: ">=8" }, hits: [2, 4], test: "opens" }), "Q >= 8 in “opens” (hits 2–4)");
  });

  it("runs the draft last and leaves out empty debug", () => {
    const c = circuit({ watch: [], breakpoints: [] });
    const out = forBench(c, { name: "", steps: [{ run: 1 }] });
    assert.equal(out.tests.length, 3);
    assert.equal(out.tests[2].name, "new test");
    assert.equal("debug" in out, false);
    assert.equal(c.tests.length, 2, "the edited circuit is left alone");
    assert.equal(forBench(c, { steps: [] }).tests.length, 2);
  });
});
