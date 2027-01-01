import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { applyChange, isChange, syncKept, type Kept, type KeptChange } from "./kept";

const start: Kept = { favorites: ["a"], collections: [{ id: "benches", name: "Benches", ids: ["a"] }] };
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

describe("favorites and collections the server keeps", () => {
  it("applies one change at a time", () => {
    assert.deepEqual(applyChange(start, { do: "put", tab: "favorites", stamp: "b", on: true }).favorites, ["a", "b"]);
    assert.deepEqual(applyChange(start, { do: "put", tab: "favorites", stamp: "a", on: false }).favorites, []);
    assert.deepEqual(applyChange(start, { do: "put", tab: "c:benches", stamp: "b", on: true }).collections[0].ids, ["a", "b"]);
    assert.deepEqual(applyChange(start, { do: "make", id: "castle", name: "Castle", stamps: ["c"] }).collections[1], { id: "castle", name: "Castle", ids: ["c"] });
    assert.equal(applyChange(start, { do: "rename", id: "benches", name: "Seats" }).collections[0].name, "Seats");
    assert.deepEqual(applyChange(start, { do: "delete", id: "benches" }).collections, []);
  });

  it("joins what a browser had without taking anything out", () => {
    const joined = applyChange(start, { do: "merge", favorites: ["a", "b"], collections: [{ id: "x", name: "benches", ids: ["b"] }, { id: "benches", name: "Lamps", ids: ["c"] }] });
    assert.deepEqual(joined.favorites, ["a", "b"]);
    assert.deepEqual(joined.collections.map(({ name, ids }) => [name, ids]), [["Benches", ["a", "b"]], ["Lamps", ["c"]]]);
    assert.equal(new Set(joined.collections.map(({ id }) => id)).size, 2);
  });

  it("refuses what is not a change", () => {
    for (const bad of [null, {}, { do: "put", tab: "favorites", stamp: "../x", on: true }, { do: "put", tab: "barrels", stamp: "a", on: true }, { do: "make", id: "x", name: " ", stamps: [] }, { do: "merge" }])
      assert.equal(isChange(bad), false, JSON.stringify(bad));
  });

  function setup(server: { kept: Kept; up: boolean }, had: Kept) {
    const store = new Map<string, string>();
    let mine = had;
    const sent: KeptChange[][] = [];
    const sync = syncKept({
      mine: () => mine,
      adopt: (kept) => (mine = kept),
      storage: { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => void store.set(key, value) },
      ask: async (body) => {
        if (!server.up) throw new Error("off");
        if (body) {
          const { changes } = JSON.parse(body);
          sent.push(changes);
          server.kept = changes.reduce(applyChange, server.kept);
        }
        const kept = server.kept;
        return { ok: true, json: async () => kept };
      },
    });
    const change = (one: KeptChange) => { mine = applyChange(mine, one); sync.send(one); };
    return { sync, sent, change, mine: () => mine };
  }

  it("hands over what the browser had once, then only what changes", async () => {
    const server = { kept: start, up: true };
    const one = setup(server, { favorites: ["b"], collections: [] });
    await settle();
    assert.deepEqual(server.kept.favorites, ["a", "b"]);
    assert.deepEqual(one.mine().favorites, ["a", "b"]);
    one.change({ do: "put", tab: "favorites", stamp: "a", on: false });
    await settle();
    assert.deepEqual(server.kept.favorites, ["b"]);
    assert.deepEqual(one.sent.map((list) => list.map((item) => item.do)), [["merge"], ["put"]]);
  });

  it("keeps going alone when the server is away, and catches up after", async () => {
    const server = { kept: start, up: false };
    const one = setup(server, { favorites: ["b"], collections: [] });
    await settle();
    one.change({ do: "make", id: "walls", name: "Walls", stamps: ["w"] });
    await settle();
    assert.deepEqual(one.mine().favorites, ["b"]);
    server.up = true;
    one.sync.refresh();
    await settle();
    assert.deepEqual(server.kept.collections.map(({ name }) => name), ["Benches", "Walls"]);
    assert.deepEqual(one.mine(), server.kept);
  });
});
