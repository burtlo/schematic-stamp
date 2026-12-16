import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { CircuitFile } from "./benchDebug";
import { dustColor, mapLayers } from "./benchMap";
import { checksSomething, inputChoices, logWords, portLabel, stepWords, testWords, truthRows, valueWords } from "./benchWords";

const night: CircuitFile = {
  ports: [
    { name: "D", kind: "input", x: 0, y: 1, z: 0, block: "daylight_detector" },
    { name: "A", kind: "input", x: 0, y: 0, z: 0, block: "lever" },
    { name: "B", kind: "input", x: 0, y: 0, z: 1, block: "oak_button" },
    { name: "L1", kind: "output", x: 1, y: 0, z: 0, block: "redstone_lamp" },
  ],
  tests: [],
};
const port = (name: string) => night.ports.find((p) => p.name === name)!;

describe("debugger words", () => {
  it("names a port by its block and letter", () => {
    assert.equal(portLabel(port("D")), "Daylight detector D");
    assert.equal(portLabel(port("L1")), "Lamp L1");
  });

  it("offers day and night for a daylight detector, the right way round when inverted", () => {
    assert.deepEqual(inputChoices(port("D")), [{ value: 1, label: "day" }, { value: 0, label: "night" }]);
    assert.deepEqual(inputChoices(port("D"), true), [{ value: 0, label: "day" }, { value: 1, label: "night" }]);
    assert.equal(inputChoices(port("B")), "press");
  });

  it("writes steps as sentences", () => {
    const inverted = (name: string) => name === "D";
    assert.equal(stepWords({ set: { D: 1 } }, night, inverted), "Make it night (Daylight detector D)");
    assert.equal(stepWords({ set: { A: 1 } }, night), "Turn Lever A on");
    assert.equal(stepWords({ run: 20 }, night), "Wait 20 ticks (1 s)");
    assert.equal(stepWords({ expect: { L1: 1 } }, night), "Check: Lamp L1 is on");
    assert.equal(stepWords({ press: "B" }, night), "Press Button B");
  });

  it("reads output values in words", () => {
    assert.equal(valueWords(port("L1"), 0), "off");
    assert.equal(valueWords({ name: "W", kind: "output", x: 0, y: 0, z: 0, block: "redstone_wire" }, 12), "power 12");
  });

  it("knows a test with no check always passes", () => {
    assert.equal(checksSomething([{ set: { D: 8 } }, { run: 20 }]), false);
    assert.equal(checksSomething([{ run: 20 }, { expect: { L1: 1 } }]), true);
  });
});

describe("circuit map", () => {
  it("draws only layers that have blocks, with ports badged", () => {
    const blocks: Record<string, string> = {
      "0,0,0": "minecraft:lever[face=floor,facing=east,powered=true]",
      "1,0,0": "minecraft:redstone_wire[east=side,north=none,power=15,south=none,west=side]",
    };
    const layers = mapLayers({ width: 2, height: 2, length: 1 }, (x, y, z) => blocks[`${x},${y},${z}`], [night.ports[1]]);
    assert.equal(layers.length, 1);
    assert.equal(layers[0].y, 0);
    assert.match(layers[0].svg, /class="map-badge input">A</);
    assert.match(layers[0].svg, new RegExp(dustColor(15).replace(/[()]/g, "\\$&")));
  });
});

describe("bench lines in words", () => {
  it("turns log lines and failures into sentences", async () => {
    const { failWords, logWords } = await import("./benchWords");
    assert.equal(logWords("set {D=15}", night, (n) => n === "D"), "Make it night (Daylight detector D)");
    assert.equal(logWords("wait 30 ticks", night), "Wait 30 ticks (1.50 s)");
    assert.equal(failWords('expect {"L1":0}: L1 should be 0 but is 1', night), "Check failed: Lamp L1 should be off but is on");
  });
});

it("titles a test the file gives no name by what it is", () => {
  const circuit = { ...night, tests: [{ truth: { in: ["D"], out: ["L1"], rows: ["0:0", "1:1"] } }, { steps: [] }] };
  assert.equal(testWords("test 1", circuit), "Test 1: truth table");
  assert.equal(testWords("test 2", circuit), "Test 2");
  assert.equal(testWords("lamps light at night", circuit), "lamps light at night");
  assert.equal(logWords("start test 1", circuit), "Starting Test 1: truth table");
});

it("writes a truth table out in words", () => {
  const rows = truthRows({ in: ["D"], out: ["L1"], rows: ["0:0", "f:1"] }, night, () => true);
  assert.deepEqual(rows, [
    { inputs: "Daylight detector D day", outputs: "Lamp L1 off" },
    { inputs: "Daylight detector D night", outputs: "Lamp L1 on" },
  ]);
});
