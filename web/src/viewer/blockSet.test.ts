import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SchematicVolume } from "../schem/parseSchem";
import { alike, changeable, changeSetting, countBlocks, mergeCells, sameChanges, settingCells, settingWords } from "./blockSet";

/** A column of blocks, the first at the bottom. */
function column(...states: string[]): SchematicVolume {
  const palette = [...new Set(states.map((state) => `minecraft:${state}`))];
  return { width: 1, length: 1, height: states.length, palette, blocks: Uint16Array.from(states, (state) => palette.indexOf(`minecraft:${state}`)) } as SchematicVolume;
}
const offers = (state: string) => changeable(`minecraft:${state}`).map(({ prop, label }) => `${label}:${prop}`);
const none = new Map<number, Record<string, string>>();
const result = (volume: SchematicVolume, changes: ReturnType<typeof changeSetting>) => settingCells(volume, changes).map(({ to, cells }) => `${cells.join()} ${to.replace("minecraft:", "")}`);

describe("changing how blocks are set", () => {
  it("offers what a player sets in place, and only what the schematic gives", () => {
    assert.deepEqual(offers("jungle_fence_gate[facing=north,in_wall=false,open=true,powered=false]"), ["Gate:open"]);
    assert.deepEqual(offers("warped_trapdoor[facing=north,half=top,open=true,powered=false,waterlogged=false]"), ["Trapdoor:open", "Water:waterlogged"]);
    assert.deepEqual(offers("repeater[delay=1,facing=north,locked=false,powered=false]"), ["Delay:delay"]);
    assert.deepEqual(offers("lever[face=wall,facing=north,powered=false]"), ["Switch:powered"]);
    assert.deepEqual(offers("soul_campfire[facing=north,lit=true,waterlogged=false]"), ["Light:lit", "Water:waterlogged"]);
    for (const state of ["iron_door[half=lower,open=false]", "redstone_lamp[lit=true]", "barrel[open=false]", "oak_button[powered=false]", "oak_slab[type=double,waterlogged=false]", "stone"]) {
      assert.deepEqual(offers(state), [], state);
    }
  });

  it("changes one block, and forgets a block set back", () => {
    const gate = column("oak_fence_gate[facing=north,open=false]", "oak_fence_gate[facing=north,open=false]");
    const open = changeSetting(gate, none, [1], "open", "true");
    assert.deepEqual(result(gate, open), ["1 oak_fence_gate[facing=north,open=true]"]);
    assert.equal(changeSetting(gate, open, [1], "open", "false").size, 0);
    assert.equal(none.size, 0);
    assert.deepEqual([sameChanges(open, new Map(open)), sameChanges(open, none), sameChanges(none, open)], [true, false, false]);
  });

  it("moves both halves of a door, from either one, and no door above", () => {
    const half = (at: string) => `oak_door[facing=north,half=${at},hinge=left,open=false,powered=false]`;
    const doors = column(half("lower"), half("upper"), half("lower"), half("upper"));
    for (const cell of [0, 1]) assert.deepEqual([...changeSetting(doors, none, [cell], "open", "true").keys()].sort(), [0, 1]);
    assert.equal(countBlocks(doors, alike(doors, 0)), 2);
  });

  it("finds blocks set the same way whichever way they face", () => {
    const row = column("repeater[delay=2,facing=north]", "repeater[delay=2,facing=east]", "repeater[delay=1,facing=north]", "stone");
    assert.deepEqual(alike(row, 0), [0, 1]);
  });

  it("puts out a flame under water, and dries one that is lit", () => {
    const fire = column("campfire[facing=north,lit=true,waterlogged=false]");
    const wet = changeSetting(fire, none, [0], "waterlogged", "true");
    assert.deepEqual(result(fire, wet), ["0 campfire[facing=north,lit=false,waterlogged=true]"]);
    assert.equal(changeSetting(fire, wet, [0], "lit", "true").size, 0);
  });

  it("goes on top of a swap, and drops out where the new block has no such setting", () => {
    const changes = new Map([[0, { open: "true" }]]);
    assert.deepEqual(result(column("spruce_trapdoor[open=false]"), changes), ["0 spruce_trapdoor[open=true]"]);
    assert.deepEqual(result(column("stone"), changes), []);
    assert.deepEqual(mergeCells([{ to: "a", cells: [0, 1] }, { to: "b", cells: [2] }], [{ to: "c", cells: [1, 2] }]), [{ to: "a", cells: [0] }, { to: "c", cells: [1, 2] }]);
  });

  it("says what changed once for each kind", () => {
    const row = column("repeater[delay=1,facing=north]", "repeater[delay=1,facing=east]", "oak_trapdoor[open=true,waterlogged=false]");
    const slow = changeSetting(row, none, [0, 1], "delay", "3");
    const both = changeSetting(row, changeSetting(row, slow, [2], "open", "false"), [2], "waterlogged", "true");
    assert.deepEqual(settingWords(settingCells(row, both), row, (state) => (state.includes("repeater") ? "Repeater" : "Trapdoor")), ["Repeater delay 3", "Trapdoor closed", "Trapdoor waterlogged"]);
  });

  it("says how many when others of the kind are set another way", () => {
    const name = () => "Trapdoor";
    const row = column("oak_trapdoor[open=true,waterlogged=false]", "oak_trapdoor[open=true,waterlogged=false]", "oak_trapdoor[open=false,waterlogged=false]", "stone");
    const words = (changes: ReturnType<typeof changeSetting>) => settingWords(settingCells(row, changes), row, name);
    const closed = changeSetting(row, none, [0, 1], "open", "false");
    // One was closed already, so by now they all are.
    assert.deepEqual(words(changeSetting(row, closed, [1], "waterlogged", "true")), ["Trapdoor closed", "1× Trapdoor waterlogged"]);
    assert.deepEqual(words(changeSetting(row, none, [0], "open", "false")), ["1× Trapdoor closed"]);
    const doors = column("oak_door[half=lower,open=true]", "oak_door[half=upper,open=true]", "stone", "oak_door[half=lower,open=true]", "oak_door[half=upper,open=true]");
    assert.deepEqual(settingWords(settingCells(doors, changeSetting(doors, none, [0], "open", "false")), doors, () => "Door"), ["1× Door closed"]);
  });
});
