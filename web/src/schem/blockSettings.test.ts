import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { blockDetails, contentsLines, settingsSummary, sharedDetails, stateSettings } from "./blockSettings";
import { idxXyz, parseSchematicBytes } from "./parseSchem";
import { stampInfo } from "../book/stampBook";

describe("blockSettings", () => {
  it("lists only non-default hand settings", () => {
    assert.deepEqual(stateSettings("minecraft:repeater[delay=1,facing=north,locked=false,powered=false]"), []);
    assert.deepEqual(stateSettings("minecraft:repeater[delay=4,facing=north,locked=false,powered=false]"), [
      "Delay 4 ticks (right-click 3 times after placing)",
    ]);
    assert.deepEqual(stateSettings("minecraft:comparator[facing=south,mode=compare,powered=true]"), []);
    assert.match(stateSettings("minecraft:comparator[facing=south,mode=subtract,powered=false]")[0], /Subtract/);
    assert.deepEqual(stateSettings("minecraft:warped_trapdoor[facing=north,half=bottom,open=true,waterlogged=true]"), [
      "Open",
      "Waterlogged (pour a water bucket into it)",
    ]);
    assert.deepEqual(stateSettings("minecraft:smooth_stone"), []);
  });

  it("puts a block's settings into words, the ones made by hand first", () => {
    const words = (rows: ReturnType<typeof blockDetails>) => rows.map(({ label, value, how }) => `${label}: ${value}${how === undefined ? "" : ` [${how}]`}`);
    assert.deepEqual(words(blockDetails("minecraft:repeater[delay=4,facing=north,locked=false,powered=false]")), [
      "Delay: 4 ticks [right-click 3 times after placing]", "Facing: North", "Locked: No", "Powered: No",
    ]);
    assert.deepEqual(words(blockDetails("minecraft:jungle_fence_gate[facing=north,in_wall=false,open=true,powered=false]")), ["Open: Yes []", "Facing: North", "Powered: No"]);
    assert.deepEqual(words(blockDetails("minecraft:oak_fence[east=true,north=false,south=false,waterlogged=false,west=true]")), ["Waterlogged: No"]);
    assert.deepEqual(words(blockDetails("minecraft:oak_slab[type=top,waterlogged=false]")), ["Half: Top", "Waterlogged: No"]);
    assert.deepEqual(words(blockDetails("minecraft:oak_log[axis=y]")), ["Runs: Up"]);
    assert.deepEqual(blockDetails("minecraft:stone"), []);
    const gates = ["north", "east"].map((facing) => `minecraft:oak_fence_gate[facing=${facing},open=true]`);
    assert.deepEqual(words(sharedDetails(gates)), ["Open: Yes []", "Facing: Varies"]);
  });

  it("counts settings across a volume", () => {
    const palette = ["minecraft:air", "minecraft:repeater[delay=4,facing=north]", "minecraft:repeater[delay=1,facing=north]"];
    const rows = settingsSummary(Uint16Array.from([0, 1, 1, 2]), palette);
    assert.deepEqual(rows, [
      { label: "Repeater: Delay 4 ticks (right-click 3 times after placing)", count: 2, itemId: "minecraft:repeater", cells: [1, 2] },
    ]);
  });

  it("counts a door once, and keeps both its halves", () => {
    const palette = ["lower", "upper"].map((half) => `minecraft:oak_door[facing=north,half=${half},open=true]`);
    const [row] = settingsSummary(Uint16Array.from([0, 1]), palette);
    assert.deepEqual([row.count, row.cells], [1, [0, 1]]);
  });

  it("describes contents with slots counted from 1", () => {
    assert.deepEqual(contentsLines({ items: [{ slot: 1, id: "paper", count: 19 }, { slot: 2, id: "paper", count: 1 }] }), [
      "Holds 19 Paper in slot 2, 1 Paper in slot 3",
    ]);
    assert.deepEqual(contentsLines({ book: "writable_book", pages: 15, page: 9 }), [
      "Book and quill on it: 15 pages, turned to page 10",
    ]);
  });

  const silverCall = new URL("../../../library/redstone/redstone-silver-call/schematic.schem", import.meta.url);
  it("reads hopper contents and the clock repeater from the silver call brewer", { skip: !existsSync(silverCall) && "needs the imported brewer" }, () => {
    const vol = parseSchematicBytes(readFileSync(silverCall));
    const paper = vol.contents?.get(idxXyz(2, 4, 8, vol.width, vol.length));
    assert.equal(contentsLines(paper)[0], "Holds 19 Paper in slot 2, 1 Paper in slot 3, 1 Paper in slot 4, 1 Paper in slot 5");
    const repeater = vol.palette[vol.blocks[idxXyz(3, 4, 4, vol.width, vol.length)]];
    assert.match(stateSettings(repeater)[0], /^Delay 4 ticks/);
    const rows = settingsSummary(vol.blocks, vol.palette, undefined, vol.contents).map((row) => `${row.count} ${row.label}`);
    assert.ok(rows.includes("1 Lectern: Book and quill on it: 15 pages, turned to page 10"), rows.join("\n"));
    assert.ok(rows.some((row) => row.startsWith("1 Hopper: Holds 19 Paper in slot 2")), rows.join("\n"));
  });

  it("turns stamp.json notes and ports into block notes", () => {
    const info = stampInfo({
      setup: ["Fill it"],
      blockNotes: [{ x: 1, y: 2, z: 3, note: "Must be 4 ticks." }],
      circuit: { ports: [{ name: "K", x: 0, y: 0, z: 0, description: "button" }] },
    });
    assert.deepEqual(info.setup, ["Fill it"]);
    assert.deepEqual(info.blockNotes?.map((n) => n.note), ["Must be 4 ticks.", "Port K: button"]);
  });
});
