import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Port, Step } from "./benchDebug";
import {
  duration,
  freeName,
  kindOfStep,
  moveStep,
  newExpect,
  newSet,
  plannedTicks,
  startTicks,
  stepResults,
  truthToSteps,
} from "./benchBuilder";
import { failedStep } from "./benchWaves";

const ports: Port[] = [
  { name: "D", kind: "input", x: 0, y: 0, z: 0, block: "daylight_detector" },
  { name: "B", kind: "input", x: 1, y: 0, z: 0, block: "oak_button" },
  { name: "L1", kind: "output", x: 2, y: 0, z: 0, block: "redstone_lamp" },
];

describe("test builder", () => {
  it("sorts steps into SET, WAIT and EXPECT", () => {
    assert.deepEqual(
      [{ set: { D: 1 } }, { press: "B" }, { run: 20 }, { expect: { L1: 1 } }, { count: { out: "L1" } }, { note: "hi" }].map(kindOfStep),
      ["set", "set", "wait", "expect", "expect", "other"],
    );
  });

  it("adds up the planned waits and when each instruction starts", () => {
    const steps: Step[] = [{ set: { D: 0 } }, { run: 30 }, { expect: { L1: 1 } }, { run: 10 }, { expect: { L1: 0 } }];
    assert.equal(plannedTicks({ steps }), 40);
    assert.deepEqual(startTicks(steps), [0, 0, 30, 30, 40]);
    assert.equal(plannedTicks({ truth: { in: ["D"], out: ["L1"], rows: ["0:1", "1:0"] } }), 60);
    assert.equal(duration(30), "30 ticks (1.5 s)");
    assert.equal(duration(1), "1 tick (0.05 s)");
  });

  it("writes a truth table out as the instructions the bench plays", () => {
    assert.deepEqual(truthToSteps({ in: ["A", "B"], out: ["Q"], rows: ["01:1", "f0:0"], ticks: 10 }), [
      { set: { A: 0, B: 1 } }, { run: 10 }, { expect: { Q: 1 } },
      { set: { A: 15, B: 0 } }, { run: 10 }, { expect: { Q: 0 } },
    ]);
  });

  it("moves a step before another, or to the end", () => {
    const steps: Step[] = [{ note: "a" }, { note: "b" }, { note: "c" }];
    moveStep(steps, 0, 2);
    assert.deepEqual(steps.map((s) => s.note), ["b", "a", "c"]);
    moveStep(steps, 2, 0);
    assert.deepEqual(steps.map((s) => s.note), ["c", "b", "a"]);
    moveStep(steps, 0, 3);
    assert.deepEqual(steps.map((s) => s.note), ["b", "a", "c"]);
    moveStep(steps, 1, 9);
    assert.deepEqual(steps.map((s) => s.note), ["b", "a", "c"]);
  });

  it("names copies and new tests so they do not clash", () => {
    const tests = [{ name: "new test" }, { name: "dark (copy)" }];
    assert.equal(freeName("new test", tests), "new test 2");
    assert.equal(freeName("dark (copy)", tests), "dark (copy) 2");
    assert.equal(freeName("light", tests), "light");
  });

  it("starts new instructions on a sensible input and output", () => {
    assert.deepEqual(newSet(ports), { set: { D: 1 } });
    assert.deepEqual(newSet(ports, "D", () => true), { set: { D: 1 } });
    assert.deepEqual(newSet(ports, "B"), { press: "B" });
    assert.deepEqual(newExpect(ports), { expect: { L1: 1 } });
    assert.deepEqual(newExpect(ports, "dust#2", 9), { expect: { "dust#2": 9 } });
  });

  it("lines the last run's log up with the steps", () => {
    const steps: Step[] = [{ set: { D: 0 } }, { run: 30 }, { expect: { L1: 1 } }];
    const log = [{ tick: 60, step: "set {D=0}" }, { tick: 89, step: "run 30 ticks" }, { tick: 89, step: "expect {\"L1\":1}" }];
    assert.deepEqual(stepResults(steps, log, () => false), [{ tick: 60 }, { tick: 89 }, { tick: 89, ok: true }]);
    assert.deepEqual(stepResults(steps, log, (t) => t === 89)?.[2], { tick: 89, ok: false });
    assert.equal(stepResults(steps, log.slice(1), () => false), null);
  });

  it("tells apart two checks on the same tick by the failure's message", () => {
    const failures = [{ tick: 138, test: "t", message: 'expect {"L2":1}: L2 should be 1 but is 0' }];
    const log = [{ tick: 138, step: 'expect {"L1":0}', test: "t" }, { tick: 138, step: 'expect {"L2":1}', test: "t" }];
    assert.equal(failedStep(failures, log, 138, "t", 'expect {"L1":0}'), false);
    assert.equal(failedStep(failures, log, 138, "t", 'expect {"L2":1}'), true);
    assert.equal(failedStep([{ tick: 138, test: "t", message: "something else broke" }], log, 138, "t", 'expect {"L1":0}'), true);
  });
});
