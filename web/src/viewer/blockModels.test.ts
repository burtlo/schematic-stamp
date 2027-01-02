import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { McAssets } from "../schem/meshBuild";
import { drawnStates, fileName, forgetModels, loadModels, matchingState } from "./blockModels";

it("reads the models of carts and stands as well as blocks", () => {
  const cart = "minecraft:minecart[rotation=0,uphill=west]";
  assert.deepEqual(drawnStates({ palette: ["minecraft:stone"], stands: [{ x: 0.5, y: 0, z: 0.5, state: cart }] }), ["minecraft:stone", cart]);
  assert.deepEqual(drawnStates({ palette: ["minecraft:stone"] }), ["minecraft:stone"]);
});

describe("finding a state's model in its block file", () => {
  it("ignores settings that are not drawn, and accepts ones left out", () => {
    const states = ["minecraft:oak_slab[type=bottom]", "minecraft:oak_slab[type=top]"];
    assert.equal(matchingState(states, "minecraft:oak_slab[type=top,waterlogged=true]"), states[1]);
    assert.equal(matchingState(states, "minecraft:oak_slab"), states[0]);
    assert.equal(matchingState(["minecraft:sand"], "minecraft:sand"), "minecraft:sand");
    assert.equal(matchingState([], "minecraft:sand"), undefined);
  });

  it("prefers the very same state over an earlier one that names less", () => {
    const states = ["minecraft:candle[lit=true]", "minecraft:candle[lit=true,waterlogged=true]"];
    assert.equal(matchingState(states, states[1]), states[1]);
  });

  it("keeps other mods' blocks apart from the game's", () => {
    assert.equal(fileName("minecraft:oak_slab"), "oak_slab.json");
    assert.equal(fileName("create:oak_slab"), "create__oak_slab.json");
  });
});

describe("reading the models a build needs", () => {
  const quad = { verts: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], uvs: [[0, 0], [1, 0], [1, 1], [0, 1]], shade: 1, tint: [1, 1, 1] };
  const file = (state: string) => ({ quads: [quad], states: { [state]: { opaque: true, quads: [0] } } });
  const stored: Record<string, unknown> = { stone: file("minecraft:stone"), dirt: file("minecraft:dirt"), create__cog: file("create:cog") };
  const empty = (): McAssets => ({ empty: ["minecraft:air"], atlas: "atlas.png", states: {} });
  const build = ["minecraft:stone", "minecraft:dirt", "minecraft:air", "create:cog", "minecraft:unknown"];

  /** A server that answers as the book's does, or one that only hands out files. */
  function serve(answersTogether: boolean): string[] {
    const asked: string[] = [];
    globalThis.fetch = (async (url: string) => {
      asked.push(url);
      const { pathname, searchParams } = new URL(url, "http://book");
      if (pathname === "/mc-assets/models") {
        if (!answersTogether) return new Response("<!doctype html>", { status: 200 });
        return Response.json(Object.fromEntries(searchParams.get("blocks")!.split(",").map((name) => [name, stored[name] ?? null])));
      }
      const one = stored[pathname.replace("/mc-assets/blocks/", "").replace(".json", "")];
      return one ? Response.json(one) : new Response("<!doctype html>", { status: 200 });
    }) as typeof fetch;
    forgetModels();
    return asked;
  }

  it("asks once for all of them, and not again for ones it has", async () => {
    const asked = serve(true);
    const assets = empty();
    await loadModels(assets, build);
    assert.deepEqual(asked, ["/mc-assets/models?blocks=stone,dirt,create__cog,unknown"]);
    assert.deepEqual(Object.keys(assets.states).sort(), ["create:cog", "minecraft:dirt", "minecraft:stone"]);
    await loadModels(empty(), [...build, "minecraft:stone[waterlogged=true]"]);
    assert.equal(asked.length, 1);
  });

  it("reads file by file from a server without that answer, asking it only once", async () => {
    const asked = serve(false);
    const assets = empty();
    await loadModels(assets, build);
    assert.deepEqual(Object.keys(assets.states).sort(), ["create:cog", "minecraft:dirt", "minecraft:stone"]);
    assert.equal(asked.filter((url) => url.startsWith("/mc-assets/models")).length, 1);
    assert.equal(asked.length, 5);
    await loadModels(assets, ["minecraft:dirt", "minecraft:sand"]);
    assert.deepEqual(asked.slice(5), ["/mc-assets/blocks/sand.json"]);
  });

  it("asks again after a request that failed", async () => {
    serve(true);
    globalThis.fetch = (async () => {
      throw new TypeError("offline");
    }) as typeof fetch;
    await assert.rejects(loadModels(empty(), build));
    const asked = serve(true);
    const assets = empty();
    await loadModels(assets, build);
    assert.equal(asked.length, 1);
    assert.ok(assets.states["minecraft:dirt"]);
  });
});
