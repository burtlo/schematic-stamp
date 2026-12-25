import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SchematicVolume } from "../schem/parseSchem";
import { swapCatalog, swapCells, swapMaterials, swappedRows, swapSources, swapVolume } from "./blockSwap";
import { mixable, newTexture, palettesFor, PATTERNS, shares, textureCells, withPalette, type Pattern, type Texture } from "./texture";

const [W, H, L] = [20, 12, 20];
const cells = Array.from({ length: W * H * L }, (_, i) => i);
const texture: Texture = { ...newTexture(), base: 6, mix: [{ id: "a", weight: 3 }, { id: "b", weight: 1 }] };
const patterns = Object.keys(PATTERNS) as Pattern[];
const count = (out: Uint8Array, which: number) => out.filter((n) => n === which).length;
/** How often a cell matches the one beside it. */
const alike = (out: Uint8Array, step: number) => out.filter((n, i) => out[i + step] === n).length / out.length;

const names = ["stone", "andesite", "cobblestone", "tuff", "oak_planks"];
const catalog = swapCatalog({
  solids: names.map((id) => [`minecraft:${id}`, id, 1]),
  blocks: [
    ...names.map((id): [string, string, string, string] => [`minecraft:${id}`, `minecraft:${id}`, id, "solid"]),
    ...["stone_stairs", "cobblestone_stairs", "andesite_stairs"].map((id): [string, string, string, string] => [`minecraft:${id}`, `minecraft:${id}`, id, "stairs"]),
  ],
  families: { solid: { props: {}, usual: {} }, stairs: { props: { facing: ["north", "east"] }, usual: { facing: "north" } } },
  looks: ["solid", "stairs"],
});

describe("textures", () => {
  for (const pattern of patterns) {
    it(`${pattern}: the same every time, another with another seed, in about the shares asked for`, () => {
      const out = textureCells(cells, W, L, { ...texture, pattern });
      assert.deepEqual(out, textureCells(cells, W, L, { ...texture, pattern }));
      assert.notDeepEqual(out, textureCells(cells, W, L, { ...texture, pattern, seed: 2 }));
      [0.6, 0.3, 0.1].forEach((share, which) => assert.ok(Math.abs(count(out, which) / cells.length - share) < 0.01, `${which}: ${count(out, which)}`));
    });
  }

  it("spreads wider with size, and breaks up with grit", () => {
    const at = (change: Partial<Texture>) => alike(textureCells(cells, W, L, { ...texture, grit: 0, ...change }), 1);
    assert.ok(at({ size: 10 }) > at({ size: 2 }) + 0.1);
    assert.ok(at({ size: 10, grit: 1 }) < at({ size: 10 }) - 0.1);
    assert.ok(at({ pattern: "speckle" }) < 0.55);
  });

  it("lies in layers, and puts the last block lowest in From below", () => {
    const layers = textureCells(cells, W, L, { ...texture, pattern: "layers", grit: 0 });
    assert.ok(alike(layers, 1) > alike(layers, W * L) + 0.1);
    const rise = textureCells(cells, W, L, { ...texture, pattern: "rise", size: 1, grit: 0 });
    assert.ok(rise.slice(0, W * L).every((n) => n === 2 || n === 1));
    assert.equal(count(rise.slice(-W * L), 0), W * L);
  });

  it("leaves everything alone with nothing to mix", () => {
    assert.equal(count(textureCells(cells, W, L, { ...texture, mix: [] }), 0), cells.length);
    assert.equal(count(textureCells(cells, W, L, { ...texture, base: 0, mix: [{ id: "a", weight: 0 }] }), 0), cells.length);
    assert.equal(count(textureCells(cells, W, L, { ...texture, base: 0 }), 0), 0);
    assert.equal(textureCells([], W, L, texture).length, 0);
  });

  it("shows shares in percent", () => assert.deepEqual(shares(texture), [60, 30, 10]));

  it("mixes in only blocks of the same shape, and offers the block's own palettes first", () => {
    assert.deepEqual(mixable(catalog, "minecraft:stone_stairs").map((block) => block.name), ["stone_stairs", "cobblestone_stairs", "andesite_stairs"]);
    assert.deepEqual(palettesFor(catalog, "minecraft:stone")[0], { id: "rough-stone", name: "Rough stone", blocks: ["minecraft:andesite", "minecraft:cobblestone", "minecraft:tuff"] });
    assert.deepEqual(palettesFor(catalog, "minecraft:stone_stairs")[0].blocks, ["minecraft:andesite_stairs", "minecraft:cobblestone_stairs"]);
  });
});

describe("a textured build", () => {
  const S = "minecraft:stone";
  const volume: SchematicVolume = { width: W, height: H, length: L, palette: [S, "minecraft:stone_stairs[facing=east]"], blocks: Uint16Array.from(cells, (i) => (i < 100 ? 1 : 0)) } as SchematicVolume;
  const sources = swapSources(volume, (id) => catalog.blocks.get(id)?.solid === true);
  const rough = { [S]: withPalette(newTexture(), palettesFor(catalog, S)[0]) };
  const tally = (built: SchematicVolume) => {
    const out: Record<string, number> = {};
    for (const index of built.blocks) out[built.palette[index]] = (out[built.palette[index]] ?? 0) + 1;
    return out;
  };

  it("changes only that block, and its list counts what is shown", () => {
    const built = tally(swapVolume(volume, swapCells(volume, sources, {}, catalog, rough), catalog));
    assert.equal(built["minecraft:stone_stairs[facing=east]"], 100);
    assert.equal(Object.keys(built).length, 5);
    const rows = swapMaterials([{ id: S, name: "Stone", count: cells.length - 100 }], swappedRows(volume, sources, {}, catalog, rough));
    for (const row of rows) assert.equal(row.count, built[row.id], row.id);
  });

  it("goes over a swap: what stays is the block swapped to", () => {
    const built = tally(swapVolume(volume, swapCells(volume, sources, { [S]: { to: "minecraft:oak_planks" } }, catalog, rough), catalog));
    assert.equal(built[S], undefined);
    assert.ok(built["minecraft:oak_planks"] > 1000 && built["minecraft:tuff"] > 100);
  });

  it("keeps the way stairs face", () => {
    const stairs = { "minecraft:stone_stairs": withPalette(newTexture(), palettesFor(catalog, "minecraft:stone_stairs")[0]) };
    const states = swapCells(volume, sources, {}, catalog, stairs).map((swap) => swap.to).sort();
    assert.deepEqual(states, ["minecraft:andesite_stairs[facing=east]", "minecraft:cobblestone_stairs[facing=east]"]);
  });
});
