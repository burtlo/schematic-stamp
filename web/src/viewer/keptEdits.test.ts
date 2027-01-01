import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createKeptEdits, type Edits, editsText, fromRuns, parseEdits, toRuns } from "./keptEdits";
import { newTexture } from "./texture";

const build = { id: "hut", size: "2×2×2", blocks: 6 };
const none = (): Edits => ({ swaps: {}, textures: {}, floors: [], settings: new Map() });
const some = (): Edits => ({
  swaps: { "minecraft:stone": { to: "minecraft:andesite", held: false } },
  textures: { "minecraft:dirt": { ...newTexture(), mix: [{ id: "minecraft:mud", weight: 2 }] } },
  floors: [{ key: "1", name: "Floor 1", cells: Uint8Array.from([0, 0, 1, 1, 1, 0, 1, 1]), swaps: {}, textures: { "minecraft:dirt": null } }],
  settings: new Map([[3, { open: "true" }]]),
});

function shelf() {
  const kept = new Map<string, string>();
  return { kept, getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) };
}

describe("kept edits", () => {
  it("come back as they were", () => {
    assert.deepEqual(parseEdits(editsText(build, some()), build), some());
    for (const cells of [[], [1], [0], [1, 1, 0], [0, 1, 0, 1]]) assert.deepEqual([...fromRuns(toRuns(Uint8Array.from(cells)))], cells);
  });

  it("are left alone once the build is another one, and when they cannot be read", () => {
    const text = editsText(build, some());
    assert.equal(parseEdits(text, { ...build, size: "3×2×2" }), null);
    assert.equal(parseEdits(text, { ...build, blocks: 7 }), null);
    for (const bad of [null, "", "{", "[]", "3"]) assert.equal(parseEdits(bad, build), null);
    const odd = JSON.stringify({ size: build.size, blocks: 6, swaps: { a: 1, b: { to: "b" } }, textures: { a: { pattern: "none" } }, floors: [{}, null], settings: [[-1, {}], "x", [2, { lit: "true", no: 1 }]] });
    assert.deepEqual(parseEdits(odd, build), { ...none(), swaps: { b: { to: "b" } }, settings: new Map([[2, { lit: "true" }]]) });
  });

  it("survive the page being loaded again, until they are undone", () => {
    const storage = shelf();
    const page = createKeptEdits(storage);
    assert.equal(page.read(build), null);
    page.write(build, some());
    assert.equal(page.read(build), null);
    const again = createKeptEdits(storage);
    assert.deepEqual(again.read(build), some());
    again.write(build, none());
    assert.equal(storage.kept.size, 0);
  });

  it("of another tab are not written over by a page that changed nothing", () => {
    const storage = shelf();
    const [here, there] = [createKeptEdits(storage), createKeptEdits(storage)];
    here.read(build);
    there.read(build);
    there.write(build, some());
    here.write(build, none());
    assert.deepEqual(createKeptEdits(storage).read(build), some());
  });

  it("hold for the visit where the browser keeps nothing", () => {
    const no = () => { throw new Error("blocked"); };
    const page = createKeptEdits({ getItem: no, setItem: no, removeItem: no });
    assert.equal(page.read(build), null);
    page.write(build, some());
  });
});
