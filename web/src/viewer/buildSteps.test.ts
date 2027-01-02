import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SchematicVolume } from "../schem/parseSchem";
import { occupiedBox, readSteps, stepChanges, stepExtras, stepItems, stepSettings, stepWork, type BuildStep } from "./buildSteps";

const EMPTY = new Set(["minecraft:air"]);
/** A row of blocks along x; "" is air. */
function row(...names: string[]): SchematicVolume {
  const states = names.map((name) => `minecraft:${name || "air"}`);
  const palette = [...new Set(states)];
  return { width: names.length, height: 1, length: 1, palette, blocks: Uint16Array.from(states.map((s) => palette.indexOf(s))) };
}
const step = (title: string, auto = false): BuildStep => ({ title, schem: "schematic.schem", auto });

describe("readSteps", () => {
  it("keeps titles, notes and what the game does itself", () => {
    const rows = [{ title: "Piston", schem: "steps/01.schem", note: "Face it north" }, { title: "Pushes", schem: "schematic.schem", auto: true }];
    assert.deepEqual(readSteps(rows), rows);
  });
  it("drops the lot when a step is unusable or points outside the stamp", () => {
    assert.deepEqual(readSteps(undefined), []);
    assert.deepEqual(readSteps([{ title: "ok", schem: "schematic.schem" }, { title: "no file" }]), []);
    assert.deepEqual(readSteps([{ title: "out", schem: "../other/schematic.schem" }]), []);
  });
});

describe("stepSettings", () => {
  const said = (before: SchematicVolume | null, after: SchematicVolume) => stepSettings(before, after).map(({ count, label }) => `${count} ${label}`);
  it("lists what is set in this step, not what was set before or what has nothing to set", () => {
    const before = row("oak_trapdoor[open=true]", "oak_trapdoor[open=false]", "", "stone");
    const after = row("oak_trapdoor[open=true]", "oak_trapdoor[open=true]", "lever[powered=true]", "stone");
    assert.deepEqual(said(before, after), ["1 Lever: Switched on", "1 Oak Trapdoor: Open"]);
    assert.deepEqual(said(null, before), ["1 Oak Trapdoor: Open"]);
    assert.deepEqual(said(after, after), []);
  });
  it("counts a door once, and what is put into a chest later", () => {
    const door = row("oak_door[half=lower,open=true]", "oak_door[half=upper,open=true]");
    assert.deepEqual(said(null, door), ["1 Oak Door: Open"]);
    const chest = row("chest");
    assert.deepEqual(said(chest, { ...chest, contents: new Map([[0, { items: [{ slot: 0, id: "minecraft:apple", count: 3 }] }]]) }), ["1 Chest: Holds 3 Apple in slot 1"]);
  });
});

describe("stepChanges", () => {
  it("tells placed, broken and set another way apart, whatever the palettes' order", () => {
    const before = row("stone", "glass", "oak_trapdoor[open=false]", "dirt", "");
    const after = row("", "glass", "oak_trapdoor[open=true]", "sand", "lever");
    assert.deepEqual(stepChanges(before, after, EMPTY), { placed: [3, 4], removed: [0, 3], set: [2] });
  });
  it("counts everything as placed in the first step", () => {
    assert.deepEqual(stepChanges(null, row("stone", "", "glass"), EMPTY).placed, [0, 2]);
  });
});

it("lists the dye that the next pattern of a banner needs", () => {
  const before = row("white_banner[rotation=0,patterns=border:black]");
  const after = row("white_banner[rotation=0,patterns=border:black+circle:red]");
  assert.deepEqual(stepWork(before, after, EMPTY).place.map(({ id, count }) => [id, count]), [["minecraft:red_dye", 1]]);
});

it("stepItems counts what is placed by hand", () => {
  const door = row("oak_door[half=lower]", "oak_door[half=upper]", "piston_head[facing=north]", "white_wall_banner[facing=south]", "white_wall_banner[facing=south]");
  assert.deepEqual(stepItems(door, [0, 1, 2, 3, 4]), [
    { id: "minecraft:white_banner", name: "White Banner", count: 2 },
    { id: "minecraft:oak_door", name: "Oak Door", count: 1 },
  ]);
});

it("stepItems counts snow by the layer", () => {
  assert.deepEqual(stepItems(row("snow[layers=6]"), [0]), [{ id: "minecraft:snow", name: "Snow", count: 6 }]);
});

it("occupiedBox holds the blocks of every step", () => {
  assert.deepEqual(occupiedBox([row("", "stone", "", ""), row("", "", "dirt", "")], EMPTY), { min: [1, 0, 0], max: [3, 1, 1] });
  assert.equal(occupiedBox([row("", "")], EMPTY), null);
});

describe("stepExtras", () => {
  it("asks for the piston and its power once, and not for blocks the game moves", () => {
    const steps = [step("Block"), step("Piston"), step("Power"), step("Push", true), step("Unpower"), step("Pull back", true), step("Clear")];
    const volumes = [
      row("", "stone", "", ""),
      row("", "stone", "piston[extended=false]", ""),
      row("", "stone", "piston[extended=false]", "redstone_block"),
      row("stone", "piston_head", "piston[extended=true]", "redstone_block"),
      row("stone", "piston_head", "piston[extended=true]", ""),
      row("stone", "", "piston[extended=false]", ""),
      row("stone", "", "", ""),
    ];
    assert.deepEqual(stepExtras(steps, volumes, EMPTY).map(({ id, count }) => [id, count]), [["minecraft:piston", 1], ["minecraft:redstone_block", 1]]);
  });
  it("gives no dirt back for soil that is hoed", () => {
    const volumes = [row("dirt"), row("farmland[moisture=0]")];
    assert.deepEqual(stepExtras([step("a"), step("b")], volumes, EMPTY), []);
    assert.deepEqual(stepWork(volumes[0], volumes[1], EMPTY).set.map(({ id }) => id), ["minecraft:farmland"]);
  });
  it("counts scaffolding used again only once, and nothing when it all stays", () => {
    const volumes = [row("dirt", ""), row("", "dirt"), row("", "stone")];
    assert.deepEqual(stepExtras([step("a"), step("b"), step("c")], volumes, EMPTY).map(({ id, count }) => [id, count]), [["minecraft:dirt", 1]]);
    assert.deepEqual(stepExtras([step("a"), step("b")], [row("stone", ""), row("stone", "glass")], EMPTY), []);
  });
});
