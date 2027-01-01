import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SchematicVolume } from "../schem/parseSchem";
import { swapCatalog, swapCells, swapMaterials, swappedRows, swapSources, swapVolume } from "./blockSwap";
import { COMBINATIONS, findPalette, GRADIENTS, isFlat, MAX_MIX, mixable, newTexture, otherShapes, palettesFor, PALETTES, PATTERNS, putPalette, readDeleted, readPalettes, shares, textureCells, toPalette, withPalette, writeDeleted, writePalettes, type Pattern, type SavedPalette, type Texture } from "./texture";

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
    ["minecraft:lodestone", "minecraft:lodestone", "lodestone", "lodestone"],
    ["minecraft:lever", "minecraft:lever", "lever", "lever"],
    ...["oak_door", "spruce_door"].map((id): [string, string, string, string] => [`minecraft:${id}`, `minecraft:${id}`, id, "door"]),
    ...["stone_stairs", "cobblestone_stairs", "andesite_stairs"].map((id): [string, string, string, string] => [`minecraft:${id}`, `minecraft:${id}`, id, "stairs"]),
  ],
  families: { solid: { props: {}, usual: {} }, lodestone: { props: {}, usual: {} }, lever: { props: {}, usual: {} }, door: { props: { half: ["lower", "upper"] }, usual: { half: "lower" } }, stairs: { props: { facing: ["north", "east"] }, usual: { facing: "north" } } },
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

  it("runs Side to side along the longer way, in order in a single row", () => {
    const mix = [1, 2, 3].map((n) => ({ id: `m${n}`, weight: 2 }));
    const look: Texture = { ...texture, base: 2, mix, pattern: "along", grit: 0 };
    const row = Array.from({ length: 8 }, (_, i) => i);
    const steps = [0, 0, 1, 1, 2, 2, 3, 3];
    for (const seed of [1, 2, 3]) {
      assert.deepEqual([...textureCells(row, 8, 1, { ...look, seed })], steps, "west to east");
      assert.deepEqual([...textureCells(row, 1, 8, { ...look, seed })], steps, "north to south");
    }
    assert.deepEqual([isFlat(row, 8, 1), isFlat(row, 1, 8), isFlat(row, 1, 1), isFlat(cells, W, L), isFlat([], 1, 1)], [true, true, false, false, false]);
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

  it("gives every block something: lodestone mixes with other full blocks, and the rest take other shapes", () => {
    assert.ok(palettesFor(catalog, "minecraft:lodestone").some((offer) => offer.id === "rough-stone"));
    assert.ok(mixable(catalog, "minecraft:stone").some((block) => block.id === "minecraft:lodestone"));
    assert.ok(otherShapes(catalog, "minecraft:lever").some((block) => block.id === "minecraft:stone"));
    assert.deepEqual(mixable(catalog, "minecraft:oak_door").map((block) => block.name), ["oak_door", "spruce_door"]);
    assert.deepEqual(otherShapes(catalog, "minecraft:oak_door"), []);
    assert.ok(!otherShapes(catalog, "minecraft:lever").some((block) => block.twoCells));
  });
});

describe("palettes of your own", () => {
  const mine: SavedPalette = { name: "Mine", blocks: [{ id: "minecraft:stone", weight: 6 }, { id: "minecraft:cobblestone", weight: 2 }] };

  it("come first, in the amounts saved; a block outside the palette is replaced by it", () => {
    const [onStone] = palettesFor(catalog, "minecraft:stone", [mine]);
    assert.equal(onStone.name, "Mine");
    assert.deepEqual(withPalette(newTexture(), onStone), { ...newTexture(), base: 6, mix: [{ id: "minecraft:cobblestone", weight: 2 }] });
    const onLodestone = withPalette(newTexture(), palettesFor(catalog, "minecraft:lodestone", [mine])[0]);
    assert.equal(onLodestone.base, 0);
    assert.deepEqual(onLodestone.mix, mine.blocks);
  });

  it("turn into the block's shape, and back", () => {
    assert.deepEqual(palettesFor(catalog, "minecraft:andesite_stairs", [mine])[0].blocks, ["minecraft:stone_stairs", "minecraft:cobblestone_stairs"]);
    const stairs = { name: "Stairs", blocks: [{ id: "minecraft:stone_stairs", weight: 1 }] };
    assert.deepEqual(palettesFor(catalog, "minecraft:lodestone", [stairs])[0].blocks, ["minecraft:stone"]);
    assert.deepEqual(palettesFor(catalog, "minecraft:lever", [mine])[0].blocks, ["minecraft:stone", "minecraft:cobblestone"], "as saved when there is no such shape");
    assert.equal(palettesFor(catalog, "minecraft:oak_door", [mine]).some((offer) => offer.saved), false);
  });

  it("are saved without what does not show, one to a name", () => {
    const made = toPalette("Mine", "minecraft:lodestone", { ...newTexture(), base: 0, mix: mine.blocks });
    assert.deepEqual(made, mine);
    const list = putPalette(putPalette([], mine), { name: "Other", blocks: mine.blocks });
    assert.deepEqual(list.map((palette) => palette.name), ["Other", "Mine"]);
    assert.deepEqual(putPalette(list, { ...mine, name: "mine" }).map((palette) => palette.name), ["Other", "mine"]);
    assert.equal(findPalette(list, "OTHER")?.name, "Other");
    let kept = "";
    writePalettes(list, { setItem: (_, value) => void (kept = value) });
    assert.deepEqual(readPalettes({ getItem: () => kept }), list);
    assert.deepEqual(readPalettes({ getItem: () => "[1,{\"name\":\"x\"}]" }), []);
    assert.deepEqual(readPalettes({ getItem: () => "{" }), []);
  });
});

describe("color gradients", () => {
  const blocks = GRADIENTS.find(({ id }) => id === "color-white-to-black")!.blocks;
  const colors = swapCatalog({
    solids: [...blocks, "dirt"].map((id) => [`minecraft:${id}`, id, 1]),
    blocks: [...blocks, "dirt"].map((id): [string, string, string, string] => [`minecraft:${id}`, `minecraft:${id}`, id, "solid"]),
    families: { solid: { props: {}, usual: {} } },
    looks: ["solid"],
  });
  const offer = (shown: string) => palettesFor(colors, `minecraft:${shown}`).find(({ id }) => id === "color-white-to-black")!;

  it("have names and blocks of their own, and fit in one texture", () => {
    const all = [...PALETTES, ...GRADIENTS, ...COMBINATIONS];
    assert.equal(new Set(all.map(({ id }) => id)).size, all.length);
    assert.equal(new Set(all.map(({ name }) => name)).size, all.length);
    for (const { name, blocks: own } of GRADIENTS) assert.ok(new Set(own).size === own.length && own.length <= MAX_MIX && own.length >= 5, name);
    for (const { name, blocks: own } of COMBINATIONS) assert.ok(new Set(own).size === own.length && own.length <= 6 && own.length >= 5, name);
  });

  it("have combinations beside them, mostly the first block with the last as accents", () => {
    const { id, blocks: own } = COMBINATIONS[0];
    const some = swapCatalog({
      solids: [...own, "dirt"].map((block) => [`minecraft:${block}`, block, 1]),
      blocks: [...own, "dirt"].map((block): [string, string, string, string] => [`minecraft:${block}`, `minecraft:${block}`, block, "solid"]),
      families: { solid: { props: {}, usual: {} } },
      looks: ["solid"],
    });
    const on = (shown: string) => palettesFor(some, `minecraft:${shown}`).find((other) => other.id === id)!;
    assert.deepEqual([on("dirt").base, on("dirt").weights, on("dirt").combination], [0, [4, 3, 2, 2, 1], true]);
    assert.deepEqual([on(own[0]).base, on(own[0]).weights], [4, [3, 2, 2, 1]]);
    assert.equal(palettesFor(catalog, "minecraft:stone").some((other) => other.combination), false, "too few of its blocks");
  });

  it("take the block's place in equal parts, and keep their order when it is one of them", () => {
    const ids = blocks.map((id) => `minecraft:${id}`);
    assert.deepEqual([offer("dirt").base, offer("dirt").blocks], [0, ids]);
    assert.deepEqual([offer("stone").base, offer("stone").blocks], [0, ids], "in the middle");
    assert.deepEqual([offer(blocks[0]).base, offer(blocks[0]).blocks], [2, ids.slice(1)], "at the start");
    assert.deepEqual(new Set(shares(withPalette(newTexture(), offer("dirt")))), new Set([0, 13]));
  });

  it("are left out where too few of the blocks come in that shape", () => {
    assert.equal(palettesFor(catalog, "minecraft:stone_stairs").some((other) => other.gradient), false);
  });

  it("stay deleted", () => {
    let kept = "";
    writeDeleted(["color-ocean"], { setItem: (_, value) => void (kept = value) });
    assert.deepEqual(readDeleted({ getItem: () => kept }), ["color-ocean"]);
    assert.deepEqual(readDeleted({ getItem: () => "{" }), []);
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

  it("gives both halves of a door the same block", () => {
    const door = (half: string) => `minecraft:oak_door[half=${half}]`;
    const doors: SchematicVolume = { width: 20, height: 2, length: 20, palette: [door("lower"), door("upper")], blocks: Uint16Array.from({ length: 800 }, (_, i) => (i < 400 ? 0 : 1)) } as SchematicVolume;
    const mix = { "minecraft:oak_door": { ...newTexture(), mix: [{ id: "minecraft:spruce_door", weight: 5 }] } };
    const built = swapVolume(doors, swapCells(doors, swapSources(doors, () => false), {}, catalog, mix), catalog);
    const wood = (cell: number) => built.palette[built.blocks[cell]].split("[")[0];
    assert.ok(new Set(Array.from({ length: 400 }, (_, i) => wood(i))).size === 2);
    for (let i = 0; i < 400; i++) assert.equal(wood(i), wood(i + 400));
  });

  it("keeps the way stairs face", () => {
    const stairs = { "minecraft:stone_stairs": withPalette(newTexture(), palettesFor(catalog, "minecraft:stone_stairs")[0]) };
    const states = swapCells(volume, sources, {}, catalog, stairs).map((swap) => swap.to).sort();
    assert.deepEqual(states, ["minecraft:andesite_stairs[facing=east]", "minecraft:cobblestone_stairs[facing=east]"]);
  });
});
