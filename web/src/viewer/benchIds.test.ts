import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Port } from "./benchDebug";
import { blockIds, idLabel, inspectable, kindOf } from "./benchIds";
import { nameLabel, stateWords } from "./benchWords";

/** The night light: a detector on top, three lamps underneath with dust on them; only two lamps are ports. */
const blocks: Record<string, string> = {
  "0,0,0": "minecraft:stone",
  "1,0,0": "minecraft:redstone_lamp[lit=false]",
  "2,0,0": "minecraft:redstone_lamp[lit=false]",
  "3,0,0": "minecraft:redstone_lamp[lit=false]",
  "0,1,0": "minecraft:daylight_detector[inverted=true,power=0]",
  "1,1,0": "minecraft:redstone_wire[power=0]",
  "2,1,0": "minecraft:redstone_wire[power=0]",
  "3,1,0": "minecraft:redstone_wire[power=0]",
};
const ports: Port[] = [
  { name: "L1", kind: "output", x: 1, y: 0, z: 0, block: "redstone_lamp" },
  { name: "L3", kind: "output", x: 3, y: 0, z: 0, block: "redstone_lamp" },
  { name: "D", kind: "input", x: 0, y: 1, z: 0, block: "daylight_detector" },
];
const ids = blockIds({ width: 4, height: 2, length: 1 }, (x, y, z) => blocks[`${x},${y},${z}`], ports);

describe("block ids", () => {
  it("numbers every lamp, including the one that is not a port", () => {
    const lamps = ids.filter((b) => b.kind === "lamp");
    assert.deepEqual(lamps.map((b) => [b.id, b.label, b.x, b.port?.name]), [
      ["lamp#1", "Lamp #1", 1, "L1"],
      ["lamp#2", "Lamp #2", 2, undefined],
      ["lamp#3", "Lamp #3", 3, "L3"],
    ]);
  });

  it("leaves plain stone out and numbers dust and the detector", () => {
    assert.deepEqual(ids.map((b) => b.id), ["lamp#1", "lamp#2", "lamp#3", "detector#1", "dust#1", "dust#2", "dust#3"]);
  });

  it("keeps the same ids whatever the blocks' state is", () => {
    const lit = blockIds({ width: 4, height: 2, length: 1 }, (x, y, z) => blocks[`${x},${y},${z}`]?.replace("lit=false", "lit=true").replace("power=0", "power=11"), ports);
    assert.deepEqual(lit.map((b) => b.id), ids.map((b) => b.id));
  });

  it("labels ids and leaves port names alone", () => {
    assert.equal(idLabel("dust#3"), "Dust #3");
    assert.equal(idLabel("L1"), null);
    const circuit = { ports, tests: [] };
    assert.equal(nameLabel(circuit, "L1"), "Lamp L1");
    assert.equal(nameLabel(circuit, "lamp#2"), "Lamp #2");
    assert.equal(nameLabel(circuit, "torch 3,1,1"), "torch 3,1,1");
  });

  it("knows which blocks are worth inspecting", () => {
    assert.equal(kindOf("minecraft:redstone_wall_torch[facing=east]"), "torch");
    assert.equal(kindOf("minecraft:oak_button[powered=false]"), "button");
    assert.ok(inspectable("minecraft:repeater[delay=1]"));
    assert.ok(!inspectable("minecraft:smooth_stone"));
  });

  it("words a lamp's state the way it words a lamp port", async () => {
    const { valueWords } = await import("./benchWords");
    assert.equal(stateWords("minecraft:redstone_lamp[lit=true]"), valueWords(ports[0], 1));
    assert.equal(stateWords("minecraft:sticky_piston[extended=true,facing=up]"), "pushed out");
  });

  it("says a state in words", () => {
    assert.equal(stateWords("minecraft:redstone_lamp[lit=true]"), "on");
    assert.equal(stateWords("minecraft:redstone_lamp[lit=false]"), "off");
    assert.equal(stateWords("minecraft:redstone_wire[east=side,power=11]"), "power 11");
    assert.equal(stateWords("minecraft:daylight_detector[inverted=true,power=0]"), "off, inverted");
    assert.equal(stateWords("minecraft:repeater[delay=2,facing=east,locked=true,powered=false]"), "off, delay 2, locked");
  });
});

describe("failures on block ids", () => {
  it("names the block in words", async () => {
    const { failWords } = await import("./benchWords");
    assert.equal(failWords('expect {"lamp#2":0}: lamp#2 should be 0 but is 1', { ports, tests: [] }), "Check failed: Lamp #2 should be off but is on");
  });
});

describe("bench log lines on block ids", () => {
  it("words a JSON expect the way the bench logs it", async () => {
    const { logWords } = await import("./benchWords");
    assert.equal(logWords('expect {"lamp#2":1}', { ports, tests: [] }), "Check: Lamp #2 is on");
    assert.equal(logWords('expect {"L1":0,"L3":0}', { ports, tests: [] }), "Check: Lamp L1 is off, Lamp L3 is off");
  });
});
